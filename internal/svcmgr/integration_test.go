package svcmgr

import (
	"context"
	"fmt"
	"net"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/health"
	"google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/status"

	smv1 "webos/internal/pb/webos/servicemanager/v1"
)

// TestMain 讓測試執行檔兼任「假 gRPC 服務」：設定 SVCMGR_FAKE_SOCKET 時只跑假服務，
// 這樣整合測試可以用真正的行程驅動啟動、kill -9、閒置停止它。
func TestMain(m *testing.M) {
	if sock := os.Getenv("SVCMGR_FAKE_SOCKET"); sock != "" {
		runFake(sock)
		return
	}
	os.Exit(m.Run())
}

func runFake(sock string) {
	if p := os.Getenv("SVCMGR_FAKE_ENVDUMP"); p != "" {
		_ = os.WriteFile(p, []byte(strings.Join(os.Environ(), "\n")), 0o600)
	}
	if os.Getenv("SVCMGR_FAKE_EXIT") != "" {
		fmt.Fprintln(os.Stderr, "fake service: refusing to start")
		os.Exit(3)
	}
	if d, err := time.ParseDuration(os.Getenv("SVCMGR_FAKE_DELAY")); err == nil {
		time.Sleep(d)
	}
	if mb, err := strconv.Atoi(os.Getenv("SVCMGR_FAKE_ALLOC_MB")); err == nil && mb > 0 {
		// ready 之後逐步配置並寫入記憶體（測試 cgroup 記憶體上限）
		go func() {
			time.Sleep(300 * time.Millisecond)
			var hold [][]byte
			for i := 0; i < mb; i++ {
				b := make([]byte, 1<<20)
				for j := range b {
					b[j] = byte(j)
				}
				hold = append(hold, b)
				time.Sleep(2 * time.Millisecond)
			}
			fmt.Fprintln(os.Stderr, "allocated", len(hold), "MB")
		}()
	}
	_ = os.Remove(sock) // kill -9 後殘留的 socket（正式服務由 rpc.Listen 處理）
	ln, err := net.Listen("unix", sock)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	srv := grpc.NewServer()
	hs := health.NewServer()
	grpc_health_v1.RegisterHealthServer(srv, hs)
	fmt.Fprintln(os.Stderr, "fake service ready")
	if os.Getenv("SVCMGR_FAKE_IGNORE_TERM") != "" {
		signal.Ignore(syscall.SIGTERM)
	} else {
		go func() {
			c := make(chan os.Signal, 1)
			signal.Notify(c, syscall.SIGTERM)
			<-c
			srv.Stop()
		}()
	}
	_ = srv.Serve(ln)
}

type realEnv struct {
	dir  string
	exe  string
	envr Env
}

func newRealEnv(t *testing.T) realEnv {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	dir, err := os.MkdirTemp("", "svc")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	return realEnv{dir: dir, exe: exe, envr: Env{BinDir: filepath.Dir(exe), SocketDir: dir, DataDir: dir}}
}

func (r realEnv) manifest(t *testing.T, id string, extra string, env map[string]string) *Manifest {
	t.Helper()
	sock := filepath.Join(r.dir, id+".sock")
	var sb strings.Builder
	fmt.Fprintf(&sb, "id: %s\nruntime: process\nexec: ${BIN_DIR}/%s\nsocket: ${SOCKET_DIR}/%s.sock\nstart_mode: on_demand\nidle_timeout: 400ms\nstart_timeout: 5s\nmemory_mb: 20\nrestart: { policy: on_failure, max_retries: 3, backoff: \"20ms..100ms\" }\n",
		id, filepath.Base(r.exe), id)
	sb.WriteString(extra)
	sb.WriteString("env:\n")
	fmt.Fprintf(&sb, "  SVCMGR_FAKE_SOCKET: %q\n", sock)
	for k, v := range env {
		fmt.Fprintf(&sb, "  %s: %q\n", k, v)
	}
	m, err := ParseManifest([]byte(sb.String()), "", r.envr)
	if err != nil {
		t.Fatalf("manifest %s: %v\n%s", id, err, sb.String())
	}
	return m
}

func (r realEnv) manager(t *testing.T, budget int, ms ...*Manifest) *Manager {
	t.Helper()
	m, err := New(ms, Options{MemoryBudgetMB: budget, StopGrace: 300 * time.Millisecond, PollInterval: 20 * time.Millisecond,
		SampleInterval: 50 * time.Millisecond, ReapInterval: 20 * time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(m.Close)
	return m
}

func alive(pid int) bool { return pid > 0 && syscall.Kill(pid, 0) == nil }

func waitGone(t *testing.T, pid int) {
	t.Helper()
	eventually(t, fmt.Sprintf("process %d to disappear", pid), func() bool { return !alive(pid) })
}

func TestRealProcessStartsRunsStatsAndStopsWhenIdle(t *testing.T) {
	r := newRealEnv(t)
	m := r.manager(t, 0, r.manifest(t, "eda", "health: grpc\n", nil))
	in, err := m.Ensure(ctxT(t), "eda")
	if err != nil {
		t.Fatal(err)
	}
	if !alive(in.PID) {
		t.Fatal("process should be running")
	}
	t.Logf("start time: %d ms", in.LastStartMS)
	startRun(t, m)
	eventually(t, "RSS sample", func() bool { i, _ := m.Get("eda"); return i.MemoryMBUsed > 0 })
	lines, _ := m.Logs("eda", 10)
	if len(lines) == 0 || !strings.Contains(strings.Join(lines, "\n"), "fake service ready") {
		t.Fatalf("logs: %v", lines)
	}
	// 沒有任何 lease → 閒置逾時 → 行程消失、無殘留。
	waitGone(t, in.PID)
	waitState(t, m, "eda", StateStopped)
}

func TestRealProcessKill9IsDetectedAndRestarted(t *testing.T) {
	r := newRealEnv(t)
	m := r.manager(t, 0, r.manifest(t, "core", "health: grpc\n", nil))
	if _, err := m.SetPolicy("core", StartAlways, 0); err != nil {
		t.Fatal(err)
	}
	startRun(t, m)
	waitState(t, m, "core", StateReady)
	first, _ := m.Get("core")
	if err := syscall.Kill(first.PID, syscall.SIGKILL); err != nil {
		t.Fatal(err)
	}
	eventually(t, "restart after kill -9", func() bool {
		in, _ := m.Get("core")
		return in.State == StateReady && in.PID != first.PID && alive(in.PID)
	})
	if in, _ := m.Get("core"); in.Restarts < 1 {
		t.Fatalf("restart not counted: %+v", in)
	}
}

func TestRealDependencyLinkage(t *testing.T) {
	r := newRealEnv(t)
	base := r.manifest(t, "base", "health: grpc\n", nil)
	app := r.manifest(t, "app", "health: grpc\ndepends_on: [base]\n", nil)
	m := r.manager(t, 0, base, app)
	if _, err := m.Acquire(ctxT(t), "app", "l", "u", time.Minute); err != nil {
		t.Fatal(err)
	}
	bi, _ := m.Get("base")
	ai, _ := m.Get("app")
	if !alive(bi.PID) || !alive(ai.PID) {
		t.Fatal("both services should run")
	}
	time.Sleep(600 * time.Millisecond) // 超過 idle_timeout（400ms）：有 lease 與依賴者，兩者都要存活
	if !alive(bi.PID) || !alive(ai.PID) {
		t.Fatal("leased service and its dependency must survive the idle timeout")
	}
	if _, err := m.Stop(ctxT(t), "base"); err != nil {
		t.Fatal(err)
	}
	waitGone(t, ai.PID)
	waitGone(t, bi.PID)
}

func TestRealStartFailureReportsUnavailable(t *testing.T) {
	r := newRealEnv(t)
	m := r.manager(t, 0, r.manifest(t, "bad", "health: grpc\n", map[string]string{"SVCMGR_FAKE_EXIT": "1"}))
	_, err := m.Ensure(ctxT(t), "bad")
	if status.Code(err) != codes.Unavailable {
		t.Fatalf("want Unavailable, got %v", err)
	}
	in, _ := m.Get("bad")
	if in.State != StateFailed || !strings.Contains(in.LastError, "exit") {
		t.Fatalf("%+v", in)
	}
	lines, _ := m.Logs("bad", 5)
	if !strings.Contains(strings.Join(lines, ""), "refusing to start") {
		t.Fatalf("crash output must be kept in logs: %v", lines)
	}
}

func TestRealStopKillsProcessIgnoringSIGTERM(t *testing.T) {
	r := newRealEnv(t)
	m := r.manager(t, 0, r.manifest(t, "stubborn", "health: grpc\n", map[string]string{"SVCMGR_FAKE_IGNORE_TERM": "1"}))
	in, err := m.Start(ctxT(t), "stubborn")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := m.Stop(ctxT(t), "stubborn"); err != nil {
		t.Fatal(err)
	}
	waitGone(t, in.PID)
}

func TestRealStartTimeout(t *testing.T) {
	r := newRealEnv(t)
	mf := r.manifest(t, "slow", "health: grpc\n", map[string]string{"SVCMGR_FAKE_DELAY": "10s"})
	mf.StartTimeout = Duration(300 * time.Millisecond)
	m := r.manager(t, 0, mf)
	_, err := m.Ensure(ctxT(t), "slow")
	if status.Code(err) != codes.DeadlineExceeded {
		t.Fatalf("want DeadlineExceeded, got %v", err)
	}
	in, _ := m.Get("slow")
	eventually(t, "timed-out process killed", func() bool { return !alive(in.PID) })
}

func TestProcessEnvironmentIsFiltered(t *testing.T) {
	t.Setenv("SECRET_TOKEN", "hunter2")
	t.Setenv("WEBOS_DATA_DIR", "/data")
	r := newRealEnv(t)
	dump := filepath.Join(r.dir, "env.txt")
	m := r.manager(t, 0, r.manifest(t, "envcheck", "health: socket\n", map[string]string{"SVCMGR_FAKE_ENVDUMP": dump}))
	if _, err := m.Ensure(ctxT(t), "envcheck"); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(dump)
	if err != nil {
		t.Fatal(err)
	}
	env := string(b)
	if strings.Contains(env, "SECRET_TOKEN") {
		t.Fatal("unrelated parent environment must not leak to services")
	}
	if !strings.Contains(env, "WEBOS_DATA_DIR=/data") {
		t.Fatal("WEBOS_* variables must be inherited")
	}
}

func TestGRPCServerOverUnixSocket(t *testing.T) {
	r := newRealEnv(t)
	m := r.manager(t, 100, r.manifest(t, "eda", "health: grpc\n", nil))
	startRun(t, m)

	sock := filepath.Join(r.dir, "svcmgr.sock")
	ln, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	srv := grpc.NewServer()
	smv1.RegisterServiceManagerServiceServer(srv, NewServer(m, nil))
	go srv.Serve(PeerCredListener(ln, DefaultAllowedUIDs()...))
	t.Cleanup(srv.Stop)

	conn, err := grpc.NewClient("unix://"+sock, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	cl := smv1.NewServiceManagerServiceClient(conn)

	wctx, wcancel := context.WithCancel(context.Background())
	defer wcancel()
	w, err := cl.Watch(wctx, &smv1.WatchRequest{})
	if err != nil {
		t.Fatal(err)
	}
	first, err := w.Recv()
	if err != nil || first.GetInfo().GetId() != "eda" || first.GetInfo().GetState() != "stopped" {
		t.Fatalf("snapshot: %v %v", first, err)
	}

	acq, err := cl.Acquire(ctxT(t), &smv1.AcquireRequest{Service: "eda", LeaseId: "web:alice:1", Owner: "alice", TtlSeconds: 30})
	if err != nil {
		t.Fatal(err)
	}
	info := acq.GetInfo()
	if info.GetState() != "ready" || info.GetLeases() != 1 || info.GetSocket() == "" || info.GetMemoryMbEstimate() != 20 {
		t.Fatalf("%v", info)
	}
	sawStarting, sawReady := false, false
	for !sawReady {
		ev, err := w.Recv()
		if err != nil {
			t.Fatal(err)
		}
		switch ev.GetInfo().GetState() {
		case "starting":
			sawStarting = true
		case "ready":
			sawReady = true
		}
	}
	if !sawStarting {
		t.Fatal("Watch must report the starting state")
	}
	if _, err := cl.Heartbeat(ctxT(t), &smv1.HeartbeatRequest{LeaseId: "web:alice:1"}); err != nil {
		t.Fatal(err)
	}
	list, err := cl.List(ctxT(t), &smv1.ListRequest{})
	if err != nil || list.GetMemoryBudgetMb() != 100 || len(list.GetServices()) != 1 || list.GetMemoryInUseMb() < 20 {
		t.Fatalf("%v %v", list, err)
	}
	if _, err := cl.Release(ctxT(t), &smv1.ReleaseRequest{LeaseId: "web:alice:1"}); err != nil {
		t.Fatal(err)
	}
	if _, err := cl.SetPolicy(ctxT(t), &smv1.SetPolicyRequest{Service: "eda", IdleTimeout: "not-a-duration"}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("bad idle_timeout: %v", err)
	}
	if _, err := cl.Acquire(ctxT(t), &smv1.AcquireRequest{Service: "eda", LeaseId: "x", TtlSeconds: -1}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("negative ttl: %v", err)
	}
	if _, err := cl.Ensure(ctxT(t), &smv1.EnsureRequest{Service: "ghost"}); status.Code(err) != codes.NotFound {
		t.Fatalf("unknown service: %v", err)
	}
	logs, err := cl.Logs(ctxT(t), &smv1.LogsRequest{Service: "eda", Lines: 5})
	if err != nil || len(logs.GetLines()) == 0 {
		t.Fatalf("%v %v", logs, err)
	}
}

func TestPeerCredListenerRejectsOtherUsers(t *testing.T) {
	dir, err := os.MkdirTemp("", "peer")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	sock := filepath.Join(dir, "s.sock")
	ln, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	// 只允許一個不可能的 uid：任何連線都必須被拒絕。
	pl := PeerCredListener(ln, os.Getuid()+12345)
	accepted := make(chan struct{}, 1)
	go func() {
		if c, err := pl.Accept(); err == nil {
			c.Close()
			accepted <- struct{}{}
		}
	}()
	c, err := net.Dial("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	c.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, err := c.Read(make([]byte, 1)); err == nil {
		t.Fatal("expected the server to close the connection")
	}
	select {
	case <-accepted:
		t.Fatal("connection from a disallowed uid was accepted")
	default:
	}
	ln.Close()

	// 允許目前 uid 時可以接受。
	ln2, err := net.Listen("unix", filepath.Join(dir, "s2.sock"))
	if err != nil {
		t.Fatal(err)
	}
	defer ln2.Close()
	pl2 := PeerCredListener(ln2, os.Getuid())
	go func() {
		if c, err := pl2.Accept(); err == nil {
			c.Close()
			accepted <- struct{}{}
		}
	}()
	c2, err := net.Dial("unix", filepath.Join(dir, "s2.sock"))
	if err != nil {
		t.Fatal(err)
	}
	defer c2.Close()
	select {
	case <-accepted:
	case <-time.After(2 * time.Second):
		t.Fatal("same-uid connection was not accepted")
	}
}
