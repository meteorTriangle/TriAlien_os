package fsservice

import (
	"context"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"webos/internal/common"
	"webos/internal/eventbus"
	fsv1 "webos/internal/pb/webos/fs/v1"
	"webos/internal/rpc"
	"webos/internal/vfs"
)

var (
	alice = common.Principal{UserID: "alice", Groups: []string{"users"}}
	bob   = common.Principal{UserID: "bob", Groups: []string{"users"}}
	eve   = common.Principal{UserID: "eve"} // 不在 users 群組
)

type env struct {
	cl   fsv1.FileServiceClient
	vfs  *vfs.VFS
	bus  *eventbus.Bus
	root string
}

func setup(t *testing.T) *env {
	t.Helper()
	root := t.TempDir()
	for _, d := range []string{"home", "shared", common.KicadVolume} {
		os.MkdirAll(filepath.Join(root, d), 0o750)
	}
	bus := eventbus.New()
	v, err := vfs.New(common.DefaultVolumes(root), vfs.Options{OnEvent: PublishTo(bus)})
	if err != nil {
		t.Fatal(err)
	}
	sd, _ := os.MkdirTemp("", "fss")
	sock := filepath.Join(sd, "fs.sock")
	ln, err := rpc.Listen(sock)
	if err != nil {
		t.Fatal(err)
	}
	srv := grpc.NewServer(rpc.ServerOptions(slog.New(slog.NewTextHandler(io.Discard, nil)))...)
	fsv1.RegisterFileServiceServer(srv, New(v, bus, slog.New(slog.NewTextHandler(io.Discard, nil))))
	go srv.Serve(ln)
	conn, err := rpc.Dial(sock)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		conn.Close()
		bus.Close()
		srv.Stop()
		v.Close()
		os.RemoveAll(sd)
	})
	return &env{cl: fsv1.NewFileServiceClient(conn), vfs: v, bus: bus, root: root}
}

func as(p common.Principal) context.Context { return rpc.OutgoingContext(context.Background(), p) }

func code(t *testing.T, err error, want codes.Code) {
	t.Helper()
	if status.Code(err) != want {
		t.Fatalf("code = %v (%v), want %v", status.Code(err), err, want)
	}
}

func TestOperations(t *testing.T) {
	e := setup(t)
	ctx := as(alice)
	mk, err := e.cl.Mkdir(ctx, &fsv1.MkdirRequest{Path: "user:/docs"})
	if err != nil || !mk.GetInfo().GetIsDir() || mk.GetInfo().GetPath() != "user:/docs" {
		t.Fatal(mk, err)
	}
	if _, err := e.vfs.Write(context.Background(), alice, "user:/docs/a.txt", strings.NewReader("hello")); err != nil {
		t.Fatal(err)
	}
	st, err := e.cl.Stat(ctx, &fsv1.StatRequest{Path: "user:/docs/a.txt"})
	if err != nil {
		t.Fatal(err)
	}
	fi := FromProto(st.GetInfo())
	if fi.Size != 5 || fi.Name != "a.txt" || fi.ModTime.IsZero() {
		t.Fatalf("%+v", fi)
	}
	if _, err := e.cl.Copy(ctx, &fsv1.CopyRequest{Src: "user:/docs/a.txt", Dst: "user:/docs/b.txt"}); err != nil {
		t.Fatal(err)
	}
	if _, err := e.cl.Move(ctx, &fsv1.MoveRequest{Src: "user:/docs/b.txt", Dst: "shared:/b.txt"}); err != nil {
		t.Fatal(err)
	}
	l, err := e.cl.List(ctx, &fsv1.ListRequest{Path: "user:/docs"})
	if err != nil || len(l.GetEntries()) != 1 {
		t.Fatal(l, err)
	}
	s, err := e.cl.Search(ctx, &fsv1.SearchRequest{Path: "shared:/", Query: "B.TX"})
	if err != nil || len(s.GetEntries()) != 1 || s.GetEntries()[0].GetPath() != "shared:/b.txt" {
		t.Fatal(s, err)
	}
	if _, err := e.cl.Delete(ctx, &fsv1.DeleteRequest{Path: "shared:/b.txt"}); err != nil {
		t.Fatal(err)
	}
	_, err = e.cl.Stat(ctx, &fsv1.StatRequest{Path: "shared:/b.txt"})
	code(t, err, codes.NotFound)
}

func TestErrorsMapped(t *testing.T) {
	e := setup(t)
	_, err := e.cl.Stat(as(alice), &fsv1.StatRequest{Path: "user:/../../etc/passwd"})
	code(t, err, codes.InvalidArgument)
	_, err = e.cl.List(as(eve), &fsv1.ListRequest{Path: "shared:/"})
	code(t, err, codes.PermissionDenied)
	_, err = e.cl.Mkdir(as(alice), &fsv1.MkdirRequest{Path: "user:/"})
	if err == nil {
		t.Fatal("mkdir root succeeded")
	}
	_, _ = e.cl.Mkdir(as(alice), &fsv1.MkdirRequest{Path: "user:/d"})
	_, err = e.cl.Mkdir(as(alice), &fsv1.MkdirRequest{Path: "user:/d"})
	code(t, err, codes.AlreadyExists)
	_, err = e.cl.Search(as(alice), &fsv1.SearchRequest{Path: "user:/", Query: " "})
	code(t, err, codes.InvalidArgument)
	_, err = e.cl.Move(as(alice), &fsv1.MoveRequest{Src: "user:/nope", Dst: "user:/x"})
	code(t, err, codes.NotFound)
	_, err = e.cl.Copy(as(alice), &fsv1.CopyRequest{Src: "user:/nope", Dst: "user:/x"})
	code(t, err, codes.NotFound)
	_, err = e.cl.Delete(as(alice), &fsv1.DeleteRequest{Path: "nope:/x"})
	code(t, err, codes.NotFound)

	// 符號連結逃逸：錯誤不含實體路徑。
	if err := os.Symlink("/etc", filepath.Join(e.root, "shared", "etc")); err != nil {
		t.Fatal(err)
	}
	_, err = e.cl.List(as(alice), &fsv1.ListRequest{Path: "shared:/etc"})
	code(t, err, codes.PermissionDenied)
	if strings.Contains(err.Error(), e.root) {
		t.Fatal("leaked physical path:", err)
	}
}

func TestRequiresIdentity(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	_, err := e.cl.Stat(ctx, &fsv1.StatRequest{Path: "user:/"})
	code(t, err, codes.Unauthenticated)
	_, err = e.cl.List(ctx, &fsv1.ListRequest{Path: "user:/"})
	code(t, err, codes.Unauthenticated)
	_, err = e.cl.Mkdir(ctx, &fsv1.MkdirRequest{Path: "user:/x"})
	code(t, err, codes.Unauthenticated)
	_, err = e.cl.Move(ctx, &fsv1.MoveRequest{})
	code(t, err, codes.Unauthenticated)
	_, err = e.cl.Copy(ctx, &fsv1.CopyRequest{})
	code(t, err, codes.Unauthenticated)
	_, err = e.cl.Delete(ctx, &fsv1.DeleteRequest{})
	code(t, err, codes.Unauthenticated)
	_, err = e.cl.Search(ctx, &fsv1.SearchRequest{})
	code(t, err, codes.Unauthenticated)
	w, err := e.cl.Watch(ctx, &fsv1.WatchRequest{})
	if err == nil {
		_, err = w.Recv()
	}
	code(t, err, codes.Unauthenticated)
	_, err = e.cl.Stat(as(common.Principal{UserID: "a/b"}), &fsv1.StatRequest{Path: "user:/"})
	code(t, err, codes.Unauthenticated)
}

func watch(t *testing.T, e *env, p common.Principal) (<-chan *fsv1.WatchResponse, context.CancelFunc) {
	t.Helper()
	ctx, cancel := context.WithCancel(as(p))
	w, err := e.cl.Watch(ctx, &fsv1.WatchRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.Header(); err != nil { // 訂閱已建立
		t.Fatal(err)
	}
	ch := make(chan *fsv1.WatchResponse, 16)
	go func() {
		defer close(ch)
		for {
			m, err := w.Recv()
			if err != nil {
				return
			}
			ch <- m
		}
	}()
	return ch, cancel
}

func TestWatchFiltersByVisibility(t *testing.T) {
	e := setup(t)
	aliceCh, cancelA := watch(t, e, alice)
	defer cancelA()
	bobCh, cancelB := watch(t, e, bob)
	defer cancelB()

	// bob 的私人目錄事件：alice 看不到。
	if _, err := e.cl.Mkdir(as(bob), &fsv1.MkdirRequest{Path: "user:/private"}); err != nil {
		t.Fatal(err)
	}
	// shared 事件：兩人都看得到。
	if _, err := e.cl.Mkdir(as(alice), &fsv1.MkdirRequest{Path: "shared:/pub"}); err != nil {
		t.Fatal(err)
	}
	if m := next(t, aliceCh); m.GetPath() != "shared:/pub" || m.GetType() != "create" || m.GetUserId() != "alice" {
		t.Fatalf("alice got %+v", m)
	}
	if m := next(t, bobCh); m.GetPath() != "user:/private" {
		t.Fatalf("bob got %+v", m)
	}
	if m := next(t, bobCh); m.GetPath() != "shared:/pub" {
		t.Fatalf("bob got %+v", m)
	}
	if _, err := e.cl.Move(as(alice), &fsv1.MoveRequest{Src: "shared:/pub", Dst: "shared:/pub2"}); err != nil {
		t.Fatal(err)
	}
	if m := next(t, aliceCh); m.GetType() != "move" || m.GetOldPath() != "shared:/pub" {
		t.Fatalf("%+v", m)
	}
}

func TestWatchEndsWhenBusCloses(t *testing.T) {
	e := setup(t)
	ch, cancel := watch(t, e, alice)
	defer cancel()
	e.bus.Close()
	select {
	case _, ok := <-ch:
		if ok {
			t.Fatal("unexpected message")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("stream not closed")
	}
}

func next(t *testing.T, ch <-chan *fsv1.WatchResponse) *fsv1.WatchResponse {
	t.Helper()
	select {
	case m, ok := <-ch:
		if !ok {
			t.Fatal("stream closed")
		}
		return m
	case <-time.After(5 * time.Second):
		t.Fatal("timeout")
	}
	return nil
}
