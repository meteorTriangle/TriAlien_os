package term

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"sync"
	"syscall"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"webos/internal/common"
	termv1 "webos/internal/pb/webos/term/v1"
	"webos/internal/rpc"
)

var (
	admin = common.Principal{UserID: "root", Groups: []string{"admin", "users"}}
	alice = common.Principal{UserID: "alice", Groups: []string{"users"}}
)

func setup(t *testing.T, o Options) (termv1.TermServiceClient, *Server) {
	t.Helper()
	if o.Shell == "" {
		o.Shell = "/bin/sh"
	}
	o.Logger = slog.New(slog.NewTextHandler(io.Discard, nil))
	s, err := New(o)
	if err != nil {
		t.Fatal(err)
	}
	sd, _ := os.MkdirTemp("", "term")
	sock := filepath.Join(sd, "term.sock")
	ln, err := rpc.Listen(sock)
	if err != nil {
		t.Fatal(err)
	}
	srv := grpc.NewServer(rpc.ServerOptions(o.Logger)...)
	termv1.RegisterTermServiceServer(srv, s)
	go srv.Serve(ln)
	conn, err := rpc.Dial(sock)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		conn.Close()
		s.Close()
		srv.Stop()
		os.RemoveAll(sd)
	})
	return termv1.NewTermServiceClient(conn), s
}

type sess struct {
	t      *testing.T
	st     termv1.TermService_SessionClient
	cancel context.CancelFunc
	mu     sync.Mutex
	out    bytes.Buffer
	exit   chan *termv1.Exit
	err    chan error
}

func open(t *testing.T, cl termv1.TermServiceClient, p common.Principal, size *termv1.Size) *sess {
	t.Helper()
	ctx, cancel := context.WithCancel(rpc.OutgoingContext(context.Background(), p))
	t.Cleanup(cancel)
	st, err := cl.Session(ctx)
	if err != nil {
		t.Fatal(err)
	}
	s := &sess{t: t, st: st, cancel: cancel, exit: make(chan *termv1.Exit, 1), err: make(chan error, 1)}
	if size != nil {
		// 伺服器可能在讀取前就拒絕（例如 ResourceExhausted）；此時 Send 回 EOF，實際狀態由 Recv 取得。
		if err := st.Send(&termv1.SessionRequest{Msg: &termv1.SessionRequest_Open{Open: size}}); err != nil && err != io.EOF {
			t.Fatal(err)
		}
	}
	go func() {
		for {
			r, err := st.Recv()
			if err != nil {
				s.err <- err
				return
			}
			switch m := r.GetMsg().(type) {
			case *termv1.SessionResponse_Output:
				s.mu.Lock()
				s.out.Write(m.Output)
				s.mu.Unlock()
			case *termv1.SessionResponse_Exit:
				s.exit <- m.Exit
			}
		}
	}()
	return s
}

func (s *sess) input(str string) {
	s.t.Helper()
	if err := s.st.Send(&termv1.SessionRequest{Msg: &termv1.SessionRequest_Input{Input: []byte(str)}}); err != nil {
		s.t.Fatal(err)
	}
}

func (s *sess) waitOutput(re string) []string {
	s.t.Helper()
	rx := regexp.MustCompile(re)
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		s.mu.Lock()
		m := rx.FindStringSubmatch(s.out.String())
		s.mu.Unlock()
		if m != nil {
			return m
		}
		time.Sleep(10 * time.Millisecond)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.t.Fatalf("output %q never matched %q", s.out.String(), re)
	return nil
}

func (s *sess) waitExit() *termv1.Exit {
	s.t.Helper()
	select {
	case e := <-s.exit:
		return e
	case err := <-s.err:
		s.t.Fatalf("stream ended without exit: %v", err)
	case <-time.After(10 * time.Second):
		s.t.Fatal("no exit message")
	}
	return nil
}

func (s *sess) waitErr() error {
	s.t.Helper()
	select {
	case err := <-s.err:
		return err
	case <-time.After(10 * time.Second):
		s.t.Fatal("stream did not end")
	}
	return nil
}

func TestEchoResizeExit(t *testing.T) {
	cl, _ := setup(t, Options{})
	s := open(t, cl, admin, &termv1.Size{Cols: 80, Rows: 24})
	s.input("stty size\n")
	s.waitOutput(`24 80`)
	s.input("echo hi-$((1+2))\n")
	s.waitOutput(`hi-3`)
	if err := s.st.Send(&termv1.SessionRequest{Msg: &termv1.SessionRequest_Resize{Resize: &termv1.Size{Cols: 132, Rows: 43}}}); err != nil {
		t.Fatal(err)
	}
	// 無效的 resize 被忽略
	s.st.Send(&termv1.SessionRequest{Msg: &termv1.SessionRequest_Resize{Resize: &termv1.Size{Cols: 0, Rows: 99999}}})
	s.input("stty size\n")
	s.waitOutput(`43 132`)
	s.input("exit 3\n")
	if e := s.waitExit(); e.GetCode() != 3 || e.GetReason() != ReasonExited {
		t.Fatalf("exit = %v", e)
	}
	if err := s.waitErr(); err != io.EOF {
		t.Fatalf("stream end: %v", err)
	}
}

func TestMinimalEnvironment(t *testing.T) {
	t.Setenv("WEBOS_SECRET_TEST", "leak")
	cl, _ := setup(t, Options{Dir: t.TempDir()})
	s := open(t, cl, admin, &termv1.Size{Cols: 80, Rows: 24})
	s.input("echo \"[$WEBOS_SECRET_TEST|$TERM]\"; pwd\n")
	s.waitOutput(`\[\|xterm-256color\]`)
}

func TestAccessControl(t *testing.T) {
	cl, _ := setup(t, Options{})
	s := open(t, cl, alice, &termv1.Size{Cols: 80, Rows: 24})
	if err := s.waitErr(); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("non-admin: %v", err)
	}
	st, _ := cl.Session(context.Background())
	if _, err := st.Recv(); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("anonymous: %v", err)
	}
	// 偽造 admin 群組但 user id 不合法
	s = open(t, cl, common.Principal{UserID: "../root", Groups: []string{"admin"}}, &termv1.Size{Cols: 80, Rows: 24})
	if err := s.waitErr(); status.Code(err) != codes.Unauthenticated && status.Code(err) != codes.PermissionDenied {
		t.Fatalf("bad id: %v", err)
	}
}

func TestInvalidOpen(t *testing.T) {
	cl, _ := setup(t, Options{})
	for _, size := range []*termv1.Size{{Cols: 0, Rows: 24}, {Cols: 80, Rows: 1001}} {
		s := open(t, cl, admin, size)
		if err := s.waitErr(); status.Code(err) != codes.InvalidArgument {
			t.Fatalf("size %v: %v", size, err)
		}
	}
	s := open(t, cl, admin, nil)
	s.input("id\n") // 第一則訊息不是 open
	if err := s.waitErr(); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("no open: %v", err)
	}
}

func TestIdleTimeout(t *testing.T) {
	cl, _ := setup(t, Options{IdleTimeout: 300 * time.Millisecond})
	s := open(t, cl, admin, &termv1.Size{Cols: 80, Rows: 24})
	start := time.Now()
	if e := s.waitExit(); e.GetReason() != ReasonIdle {
		t.Fatalf("exit = %v", e)
	}
	if time.Since(start) > 5*time.Second {
		t.Fatal("idle timeout too slow")
	}
}

func alive(pid int) bool { return syscall.Kill(pid, 0) == nil }

func TestDisconnectKillsProcessGroup(t *testing.T) {
	cl, _ := setup(t, Options{})
	s := open(t, cl, admin, &termv1.Size{Cols: 80, Rows: 24})
	// 背景行程也必須被結束
	s.input("sleep 1000 & echo \"pids:$$:$!\"\n")
	m := s.waitOutput(`pids:(\d+):(\d+)`)
	shell, _ := strconv.Atoi(m[1])
	child, _ := strconv.Atoi(m[2])
	if !alive(shell) || !alive(child) {
		t.Fatal("processes not running")
	}
	s.cancel()
	deadline := time.Now().Add(5 * time.Second)
	for alive(shell) || alive(child) {
		if time.Now().After(deadline) {
			t.Fatalf("shell alive %v, child alive %v", alive(shell), alive(child))
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func TestMaxSessionsAndClose(t *testing.T) {
	cl, srv := setup(t, Options{MaxSessions: 1})
	s1 := open(t, cl, admin, &termv1.Size{Cols: 80, Rows: 24})
	s1.input("echo ready\n")
	s1.waitOutput("ready")
	s2 := open(t, cl, admin, &termv1.Size{Cols: 80, Rows: 24})
	if err := s2.waitErr(); status.Code(err) != codes.ResourceExhausted {
		t.Fatalf("second session: %v", err)
	}
	srv.Close()
	if e := s1.waitExit(); e.GetReason() != ReasonClosed {
		t.Fatalf("exit = %v", e)
	}
}

func TestParseStatSession(t *testing.T) {
	for in, want := range map[string]int{
		"123 (bash) S 1 123 456 34816 0": 456,
		"123 (evil) name) R 1 2 789 0":   789,
		"123 (a b c) S 1 2 3":            3,
	} {
		if got, ok := parseStatSession(in); !ok || got != want {
			t.Errorf("%q = %d, %v", in, got, ok)
		}
	}
	for _, bad := range []string{"", "123 bash S 1 2 3", "1 (x) S 1", "1 (x) S 1 2 x"} {
		if _, ok := parseStatSession(bad); ok {
			t.Errorf("accepted %q", bad)
		}
	}
	if sid, ok := sessionOf(os.Getpid()); !ok || sid <= 0 {
		t.Fatalf("own session = %d, %v", sid, ok)
	}
	if _, ok := sessionOf(-1); ok {
		t.Fatal("invalid pid accepted")
	}
}

func TestNewErrors(t *testing.T) {
	if _, err := New(Options{}); err == nil {
		t.Fatal("empty shell accepted")
	}
	if _, err := New(Options{Shell: "/nonexistent/shell"}); err == nil {
		t.Fatal("missing shell accepted")
	}
}
