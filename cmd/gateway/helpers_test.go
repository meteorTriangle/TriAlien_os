package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"google.golang.org/grpc"

	"webos/internal/auth"
	"webos/internal/common"
	"webos/internal/eventbus"
	"webos/internal/fsservice"
	"webos/internal/jobs"
	fsv1 "webos/internal/pb/webos/fs/v1"
	jobv1 "webos/internal/pb/webos/job/v1"
	sysv1 "webos/internal/pb/webos/sys/v1"
	termv1 "webos/internal/pb/webos/term/v1"
	"webos/internal/registry"
	"webos/internal/rpc"
	"webos/internal/sysinfo"
	"webos/internal/term"
	"webos/internal/vfs"
)

func discardLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

// testConfig 回傳以暫存目錄為 data_dir 的完整設定。
func testConfig(t *testing.T) common.Config {
	t.Helper()
	dir := t.TempDir()
	cfg, err := common.LoadConfigWithEnv("", func(k string) (string, bool) {
		switch k {
		case common.EnvDataDir:
			return dir, true
		case common.EnvWebDir:
			return "", true
		}
		return "", false
	})
	if err != nil {
		t.Fatal(err)
	}
	sd, err := os.MkdirTemp("", "gw") // Unix socket 路徑長度有限，用短路徑
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(sd) })
	cfg.SocketDir = sd
	if err := cfg.EnsureVolumeRoots(); err != nil {
		t.Fatal(err)
	}
	return cfg
}

// startFSService 在行程內啟動 fs-service（獨立的 VFS 實例，與正式環境相同），回傳停止函式。
func startFSService(t *testing.T, cfg common.Config) func() {
	t.Helper()
	bus := eventbus.New()
	v, err := vfs.New(cfg.Volumes, vfs.Options{OnEvent: fsservice.PublishTo(bus)})
	if err != nil {
		t.Fatal(err)
	}
	ln, err := rpc.Listen(cfg.SocketPath("fs"))
	if err != nil {
		t.Fatal(err)
	}
	srv := grpc.NewServer(rpc.ServerOptions(discardLogger())...)
	fsv1.RegisterFileServiceServer(srv, fsservice.New(v, bus, discardLogger()))
	go srv.Serve(ln)
	var once sync.Once
	stop := func() {
		once.Do(func() {
			bus.Close()
			srv.Stop()
			v.Close()
		})
	}
	t.Cleanup(stop)
	return stop
}

// newTestGateway 建立含 alice（一般使用者）與 root（admin）的 Gateway。
func newTestGateway(t *testing.T) *gateway {
	t.Helper()
	cfg := testConfig(t)
	svc, err := auth.Open(context.Background(), authDBPath(cfg), cfg.Auth)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { svc.Close() })
	for _, u := range []struct {
		id     string
		groups []string
	}{{"alice", nil}, {"root", []string{"admin", "users"}}} {
		if err := svc.CreateUser(context.Background(), u.id, "password-"+u.id, u.groups); err != nil {
			t.Fatal(err)
		}
	}
	bus := eventbus.New()
	t.Cleanup(bus.Close)
	v, err := vfs.New(cfg.Volumes, vfs.Options{OnEvent: fsservice.PublishTo(bus)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { v.Close() })
	conn, err := rpc.Dial(cfg.SocketPath("fs"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	jconn, err := rpc.Dial(cfg.SocketPath("job"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { jconn.Close() })
	sconn, err := rpc.Dial(cfg.SocketPath("sys"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { sconn.Close() })
	tconn, err := rpc.Dial(cfg.SocketPath("term"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { tconn.Close() })
	return &gateway{cfg: cfg, logger: discardLogger(), auth: svc, vfs: v, bus: bus,
		fs: fsv1.NewFileServiceClient(conn), jobs: jobv1.NewJobServiceClient(jconn),
		sys: sysv1.NewSysServiceClient(sconn), term: termv1.NewTermServiceClient(tconn), reg: registry.New(registry.Options{})}
}

// startSysService 在行程內啟動 sys-service（取樣週期短）。
func startSysService(t *testing.T, cfg common.Config) {
	t.Helper()
	svc := sysinfo.NewService(sysinfo.NewCollector(sysinfo.Options{Disks: []sysinfo.DiskSpec{{Name: "data", Dir: cfg.DataDir}}}), 50*time.Millisecond, nil)
	ctx, cancel := context.WithCancel(context.Background())
	go svc.Run(ctx)
	ln, err := rpc.Listen(cfg.SocketPath("sys"))
	if err != nil {
		t.Fatal(err)
	}
	srv := grpc.NewServer(rpc.ServerOptions(discardLogger())...)
	sysv1.RegisterSysServiceServer(srv, svc)
	go srv.Serve(ln)
	t.Cleanup(func() {
		cancel()
		svc.Close()
		srv.Stop()
	})
}

// startTermService 在行程內啟動 term-service（/bin/sh）。
func startTermService(t *testing.T, cfg common.Config, o term.Options) {
	t.Helper()
	if o.Shell == "" {
		o.Shell = "/bin/sh"
	}
	o.Dir = cfg.DataDir
	svc, err := term.New(o)
	if err != nil {
		t.Fatal(err)
	}
	ln, err := rpc.Listen(cfg.SocketPath("term"))
	if err != nil {
		t.Fatal(err)
	}
	srv := grpc.NewServer(rpc.ServerOptions(discardLogger())...)
	termv1.RegisterTermServiceServer(srv, svc)
	go srv.Serve(ln)
	t.Cleanup(func() {
		svc.Close()
		srv.Stop()
	})
}

// startJobService 在行程內啟動 job-service（已註冊 demo.sleep），回傳停止函式。
func startJobService(t *testing.T, cfg common.Config) func() {
	t.Helper()
	m, err := jobs.Open(context.Background(), filepath.Join(cfg.DataDir, "jobs.db"), jobs.Options{Concurrency: 2})
	if err != nil {
		t.Fatal(err)
	}
	m.Register(jobs.DemoSleepType, jobs.DemoSleep)
	if err := m.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	ln, err := rpc.Listen(cfg.SocketPath("job"))
	if err != nil {
		t.Fatal(err)
	}
	srv := grpc.NewServer(rpc.ServerOptions(discardLogger())...)
	jobv1.RegisterJobServiceServer(srv, jobs.NewGRPCServer(m, discardLogger()))
	go srv.Serve(ln)
	var once sync.Once
	stop := func() {
		once.Do(func() {
			m.Close()
			srv.Stop()
		})
	}
	t.Cleanup(stop)
	return stop
}

// client 是帶 cookie jar 的測試客戶端。
type client struct {
	t    *testing.T
	base string
	c    *http.Client
}

func newClient(t *testing.T, srv *httptest.Server) *client {
	jar, _ := cookiejar.New(nil)
	return &client{t: t, base: srv.URL, c: &http.Client{Jar: jar}}
}

// do 送出請求；非 GET 自動帶上 CSRF 標頭。body 為 nil、[]byte 或可 JSON 編碼的值。
func (c *client) do(method, path string, body any) *http.Response {
	c.t.Helper()
	var r io.Reader
	switch b := body.(type) {
	case nil:
	case []byte:
		r = bytes.NewReader(b)
	case io.Reader:
		r = b
	default:
		j, _ := json.Marshal(b)
		r = bytes.NewReader(j)
	}
	req, err := http.NewRequest(method, c.base+path, r)
	if err != nil {
		c.t.Fatal(err)
	}
	if method != http.MethodGet {
		req.Header.Set(requestedWithHeader, requestedWithValue)
	}
	resp, err := c.c.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	c.t.Cleanup(func() { resp.Body.Close() })
	return resp
}

func (c *client) login(user string) {
	c.t.Helper()
	resp := c.do(http.MethodPost, "/api/auth/login", map[string]string{"username": user, "password": "password-" + user})
	if resp.StatusCode != http.StatusOK {
		c.t.Fatalf("login %s: %d", user, resp.StatusCode)
	}
}

func expectStatus(t *testing.T, resp *http.Response, want int) {
	t.Helper()
	if resp.StatusCode != want {
		b, _ := io.ReadAll(resp.Body)
		t.Fatalf("%s %s: status = %d, want %d; body = %s", resp.Request.Method, resp.Request.URL.Path, resp.StatusCode, want, b)
	}
}

func decode[T any](t *testing.T, resp *http.Response) T {
	t.Helper()
	var v T
	if err := json.NewDecoder(resp.Body).Decode(&v); err != nil {
		t.Fatal(err)
	}
	return v
}
