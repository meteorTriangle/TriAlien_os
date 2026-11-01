package rpc

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"

	"webos/internal/common"
	registryv1 "webos/internal/pb/webos/registry/v1"
	"webos/internal/registry"
	"webos/internal/vfs"
)

// sockDir 回傳短路徑的暫存目錄（Unix socket 路徑上限約 108 位元組）。
func sockDir(t *testing.T) string {
	t.Helper()
	d, err := os.MkdirTemp("", "rpc")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(d) })
	return d
}

func discard() *slog.Logger { return slog.New(slog.NewTextHandler(io.Discard, nil)) }

func TestListenPermissions(t *testing.T) {
	dir := filepath.Join(sockDir(t), "run")
	path := filepath.Join(dir, "a.sock")
	ln, err := Listen(path)
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	for p, want := range map[string]os.FileMode{dir: 0o700, path: 0o600} {
		fi, err := os.Stat(p)
		if err != nil {
			t.Fatal(err)
		}
		if fi.Mode().Perm() != want {
			t.Errorf("%s mode %v, want %v", p, fi.Mode().Perm(), want)
		}
	}
}

func TestListenTightensDirPerms(t *testing.T) {
	dir := sockDir(t)
	if err := os.Chmod(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	ln, err := Listen(filepath.Join(dir, "a.sock"))
	if err != nil {
		t.Fatal(err)
	}
	ln.Close()
	fi, _ := os.Stat(dir)
	if fi.Mode().Perm() != 0o700 {
		t.Fatalf("dir mode %v", fi.Mode().Perm())
	}
}

func TestListenRemovesStaleSocket(t *testing.T) {
	path := filepath.Join(sockDir(t), "a.sock")
	ln, err := net.Listen("unix", path)
	if err != nil {
		t.Fatal(err)
	}
	ln.(*net.UnixListener).SetUnlinkOnClose(false)
	ln.Close() // 留下殘留 socket 檔
	if _, err := os.Lstat(path); err != nil {
		t.Fatal("stale socket not present", err)
	}
	ln2, err := Listen(path)
	if err != nil {
		t.Fatal(err)
	}
	ln2.Close()
}

func TestListenRefusesInUseAndNonSocket(t *testing.T) {
	dir := sockDir(t)
	path := filepath.Join(dir, "a.sock")
	ln, err := Listen(path)
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	if _, err := Listen(path); err == nil || !strings.Contains(err.Error(), "in use") {
		t.Fatalf("err = %v", err)
	}
	reg := filepath.Join(dir, "file.sock")
	if err := os.WriteFile(reg, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Listen(reg); err == nil {
		t.Fatal("replaced a regular file")
	}
	if b, _ := os.ReadFile(reg); string(b) != "x" {
		t.Fatal("regular file modified")
	}
	// socket 目錄是檔案或符號連結時拒絕。
	if _, err := Listen(filepath.Join(reg, "x.sock")); err == nil {
		t.Fatal("accepted file as dir")
	}
	link := filepath.Join(dir, "link")
	if err := os.Symlink(t.TempDir(), link); err != nil {
		t.Fatal(err)
	}
	if _, err := Listen(filepath.Join(link, "x.sock")); err == nil {
		t.Fatal("accepted symlinked dir")
	}
}

func TestIdentity(t *testing.T) {
	in := func(kv ...string) context.Context {
		return metadata.NewIncomingContext(context.Background(), metadata.Pairs(kv...))
	}
	ctx, err := identity(in(MDUserID, "alice", MDGroups, "users,admin", MDRequestID, "0123456789abcdef0123456789abcdef"))
	if err != nil {
		t.Fatal(err)
	}
	p, ok := PrincipalFromContext(ctx)
	if !ok || p.UserID != "alice" || !p.IsAdmin() || len(p.Groups) != 2 {
		t.Fatalf("%+v", p)
	}
	if id, ok := common.RequestIDFromContext(ctx); !ok || id != "0123456789abcdef0123456789abcdef" {
		t.Fatal("request id", id)
	}

	ctx, err = identity(in(MDUserID, "bob"))
	if err != nil {
		t.Fatal(err)
	}
	if p, _ := PrincipalFromContext(ctx); p.UserID != "bob" || len(p.Groups) != 0 {
		t.Fatalf("%+v", p)
	}

	ctx, err = identity(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := RequirePrincipal(ctx); status.Code(err) != codes.Unauthenticated {
		t.Fatal("anonymous accepted")
	}

	bad := []context.Context{
		in(MDUserID, "../x"),
		in(MDUserID, ""),
		in(MDUserID, "a", MDUserID, "b"),
		in(MDUserID, "a", MDGroups, "users,../admin"),
		in(MDUserID, "a", MDGroups, "users,"),
		in(MDUserID, "a", MDGroups, "users", MDGroups, "admin"),
		in(MDUserID, "a", MDGroups, strings.Repeat("g,", maxGroups)+"g"),
	}
	for i, c := range bad {
		if _, err := identity(c); status.Code(err) != codes.Unauthenticated {
			t.Errorf("case %d: err=%v", i, err)
		}
	}
	// 無效 request id 被忽略。
	ctx, _ = identity(in(MDUserID, "a", MDRequestID, "bad\nid"))
	if _, ok := common.RequestIDFromContext(ctx); ok {
		t.Fatal("invalid request id accepted")
	}
}

func TestOutgoingContext(t *testing.T) {
	ctx := common.WithRequestID(context.Background(), "0123456789abcdef0123456789abcdef")
	ctx = OutgoingContext(ctx, common.Principal{UserID: "alice", Groups: []string{"users", "admin"}})
	md, _ := metadata.FromOutgoingContext(ctx)
	if md.Get(MDUserID)[0] != "alice" || md.Get(MDGroups)[0] != "users,admin" || md.Get(MDRequestID)[0] != "0123456789abcdef0123456789abcdef" {
		t.Fatal(md)
	}
	md2, _ := metadata.FromOutgoingContext(OutgoingContext(context.Background(), common.Principal{UserID: "x"}))
	if len(md2.Get(MDRequestID)) != 0 {
		t.Fatal(md2)
	}
}

func TestToStatusAndHTTPStatus(t *testing.T) {
	pe := func(e error) error {
		return fmt.Errorf("wrap: %w", &vfs.PathError{Op: "stat", Path: "user:/a", Err: e})
	}
	cases := []struct {
		err  error
		code codes.Code
		http int
	}{
		{pe(vfs.ErrInvalidPath), codes.InvalidArgument, 400},
		{pe(vfs.ErrInvalidArgument), codes.InvalidArgument, 400},
		{pe(vfs.ErrUnsupported), codes.InvalidArgument, 400},
		{pe(vfs.ErrUnknownVolume), codes.NotFound, 404},
		{pe(vfs.ErrNotFound), codes.NotFound, 404},
		{pe(vfs.ErrPermission), codes.PermissionDenied, 403},
		{pe(vfs.ErrEscape), codes.PermissionDenied, 403},
		{pe(vfs.ErrExist), codes.AlreadyExists, 409},
		{pe(vfs.ErrIsDir), codes.FailedPrecondition, 409},
		{pe(vfs.ErrNotDir), codes.FailedPrecondition, 409},
		{pe(vfs.ErrIO), codes.Internal, 500},
		{vfs.ErrNotFound, codes.NotFound, 404},
		{context.Canceled, codes.Canceled, 499},
		{context.DeadlineExceeded, codes.DeadlineExceeded, 504},
		{errors.New("open /secret/path: boom"), codes.Internal, 500},
		{status.Error(codes.Unavailable, "x"), codes.Unavailable, 503},
		{status.Error(codes.Unauthenticated, "x"), codes.Unauthenticated, 401},
		{status.Error(codes.ResourceExhausted, "x"), codes.ResourceExhausted, 429},
		{status.Error(codes.OutOfRange, "x"), codes.OutOfRange, 400},
	}
	for _, c := range cases {
		st := ToStatus(c.err)
		if status.Code(st) != c.code {
			t.Errorf("%v: code %v want %v", c.err, status.Code(st), c.code)
		}
		if strings.Contains(st.Error(), "/secret") {
			t.Errorf("leaked: %v", st)
		}
		if h, _, _ := HTTPStatus(st); h != c.http {
			t.Errorf("%v: http %d want %d", c.err, h, c.http)
		}
	}
	if ToStatus(nil) != nil {
		t.Fatal("nil")
	}
	if _, msg, _ := HTTPStatus(ToStatus(pe(vfs.ErrNotFound))); msg != `stat "user:/a": not found` {
		t.Fatal(msg)
	}
	if _, msg, internal := HTTPStatus(ToStatus(pe(vfs.ErrIO))); msg != "internal error" || !internal {
		t.Fatal(msg)
	}
	if h, _, _ := HTTPStatus(status.Error(codes.Aborted, "")); h != http.StatusConflict {
		t.Fatal(h)
	}
}

// startRegistry 在 Unix socket 上啟動註冊服務。
func startRegistry(t *testing.T, path string, reg *registry.Registry) *grpc.Server {
	t.Helper()
	ln, err := Listen(path)
	if err != nil {
		t.Fatal(err)
	}
	srv := grpc.NewServer(ServerOptions(discard())...)
	registryv1.RegisterRegistryServiceServer(srv, registry.NewGRPCServer(reg))
	go srv.Serve(ln)
	return srv
}

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatal("condition not met")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestKeepRegisteredLifecycle(t *testing.T) {
	path := filepath.Join(sockDir(t), "gw.sock")
	conn, err := Dial(path)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	req := &registryv1.RegisterRequest{Name: "demo", Version: "1.0", Extensions: []string{".txt"},
		Actions: []*registryv1.Action{{Id: "open", Title: "Open"}}}
	// 服務先於 Gateway 啟動：會重試直到成功。
	go func() { KeepRegistered(ctx, conn, req, discard()); close(done) }()
	time.Sleep(100 * time.Millisecond)

	reg := registry.New(registry.Options{TTL: 300 * time.Millisecond})
	srv := startRegistry(t, path, reg)
	waitFor(t, func() bool { _, ok := reg.Get("demo"); return ok })
	e, _ := reg.Get("demo")
	if e.Actions[0].ID != "open" || e.Extensions[0] != ".txt" {
		t.Fatalf("%+v", e)
	}

	// 心跳讓它超過 TTL 仍存活。
	time.Sleep(time.Second)
	if _, ok := reg.Get("demo"); !ok {
		t.Fatal("expired despite heartbeats")
	}

	// Gateway 重啟（新的空註冊表）：服務會重新註冊。
	srv.Stop()
	reg2 := registry.New(registry.Options{TTL: 300 * time.Millisecond})
	srv2 := startRegistry(t, path, reg2)
	defer srv2.Stop()
	waitFor(t, func() bool { _, ok := reg2.Get("demo"); return ok })

	// 結束時取消註冊。
	cancel()
	<-done
	if _, ok := reg2.Get("demo"); ok {
		t.Fatal("not unregistered on shutdown")
	}
}

func TestKeepRegisteredRejectedDescriptorStops(t *testing.T) {
	path := filepath.Join(sockDir(t), "gw.sock")
	srv := startRegistry(t, path, registry.New(registry.Options{}))
	defer srv.Stop()
	conn, _ := Dial(path)
	defer conn.Close()
	done := make(chan struct{})
	go func() {
		KeepRegistered(context.Background(), conn, &registryv1.RegisterRequest{Name: "../bad", Version: "1"}, discard())
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("did not stop on invalid descriptor")
	}
}

func TestServerInterceptorsEndToEnd(t *testing.T) {
	// 透過註冊服務驗證攔截器：無效身分在進入處理器前即被拒絕。
	path := filepath.Join(sockDir(t), "gw.sock")
	srv := startRegistry(t, path, registry.New(registry.Options{}))
	defer srv.Stop()
	conn, _ := Dial(path)
	defer conn.Close()
	cl := registryv1.NewRegistryServiceClient(conn)
	ctx := metadata.AppendToOutgoingContext(context.Background(), MDUserID, "../evil")
	if _, err := cl.Register(ctx, &registryv1.RegisterRequest{Name: "x", Version: "1"}); status.Code(err) != codes.Unauthenticated {
		t.Fatal(err)
	}
	ctx = OutgoingContext(context.Background(), common.Principal{UserID: "svc"})
	if _, err := cl.Register(ctx, &registryv1.RegisterRequest{Name: "x", Version: "1"}); err != nil {
		t.Fatal(err)
	}
	if _, err := cl.Heartbeat(ctx, &registryv1.HeartbeatRequest{Name: "x", InstanceId: "nope"}); status.Code(err) != codes.NotFound {
		t.Fatal(err)
	}
	if _, err := cl.Unregister(ctx, &registryv1.UnregisterRequest{Name: "x", InstanceId: "nope"}); status.Code(err) != codes.NotFound {
		t.Fatal(err)
	}
}
