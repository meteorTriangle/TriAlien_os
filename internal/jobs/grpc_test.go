package jobs

import (
	"context"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"webos/internal/common"
	jobv1 "webos/internal/pb/webos/job/v1"
	"webos/internal/rpc"
)

var (
	alice = common.Principal{UserID: "alice", Groups: []string{"users"}}
	bob   = common.Principal{UserID: "bob", Groups: []string{"users"}}
	root  = common.Principal{UserID: "root", Groups: []string{"admin"}}
)

func as(p common.Principal) context.Context { return rpc.OutgoingContext(context.Background(), p) }

func code(t *testing.T, err error, want codes.Code) {
	t.Helper()
	if status.Code(err) != want {
		t.Fatalf("code = %v (%v), want %v", status.Code(err), err, want)
	}
}

func setupGRPC(t *testing.T) (jobv1.JobServiceClient, *Manager, *blocker) {
	t.Helper()
	m := newMgr(t, 1)
	b := newBlocker()
	m.Register("block", b.handler)
	m.Register(DemoSleepType, DemoSleep)
	m.Start(context.Background())
	sd, _ := os.MkdirTemp("", "job")
	sock := filepath.Join(sd, "job.sock")
	ln, err := rpc.Listen(sock)
	if err != nil {
		t.Fatal(err)
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv := grpc.NewServer(rpc.ServerOptions(logger)...)
	jobv1.RegisterJobServiceServer(srv, NewGRPCServer(m, logger))
	go srv.Serve(ln)
	conn, err := rpc.Dial(sock)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		conn.Close()
		srv.Stop()
		os.RemoveAll(sd)
	})
	return jobv1.NewJobServiceClient(conn), m, b
}

func TestGRPCPermissions(t *testing.T) {
	cl, _, b := setupGRPC(t)
	defer close(b.release)
	ra, err := cl.Submit(as(alice), &jobv1.SubmitRequest{Type: "block"})
	if err != nil {
		t.Fatal(err)
	}
	id := ra.GetJob().GetId()
	if ra.GetJob().GetOwner() != "alice" {
		t.Fatalf("owner = %s", ra.GetJob().GetOwner())
	}
	rb, _ := cl.Submit(as(bob), &jobv1.SubmitRequest{Type: "block"})

	// bob 不能看到或取消 alice 的任務（回 NotFound，不洩漏存在）
	_, err = cl.Get(as(bob), &jobv1.GetRequest{Id: id})
	code(t, err, codes.NotFound)
	_, err = cl.Cancel(as(bob), &jobv1.CancelRequest{Id: id})
	code(t, err, codes.NotFound)
	if _, err := cl.Get(as(alice), &jobv1.GetRequest{Id: id}); err != nil {
		t.Fatal(err)
	}
	if _, err := cl.Get(as(root), &jobv1.GetRequest{Id: id}); err != nil {
		t.Fatal(err)
	}

	la, _ := cl.List(as(alice), &jobv1.ListRequest{})
	if len(la.GetJobs()) != 1 || la.GetJobs()[0].GetId() != id {
		t.Fatalf("alice list = %v", la.GetJobs())
	}
	lr, _ := cl.List(as(root), &jobv1.ListRequest{Limit: 10})
	if len(lr.GetJobs()) != 2 {
		t.Fatalf("admin list = %d", len(lr.GetJobs()))
	}
	// admin 可取消他人任務（bob 的任務仍在排隊）
	rc, err := cl.Cancel(as(root), &jobv1.CancelRequest{Id: rb.GetJob().GetId()})
	if err != nil || rc.GetJob().GetState() != string(StateCanceled) {
		t.Fatalf("admin cancel = %v, %v", rc, err)
	}
	_, err = cl.Cancel(as(root), &jobv1.CancelRequest{Id: rb.GetJob().GetId()})
	code(t, err, codes.FailedPrecondition)
}

func TestGRPCErrors(t *testing.T) {
	cl, m, _ := setupGRPC(t)
	_, err := cl.Submit(context.Background(), &jobv1.SubmitRequest{Type: "block"})
	code(t, err, codes.Unauthenticated)
	_, err = cl.Submit(as(alice), &jobv1.SubmitRequest{Type: "nope"})
	code(t, err, codes.InvalidArgument)
	_, err = cl.Submit(as(alice), &jobv1.SubmitRequest{Type: "block", Params: "{bad"})
	code(t, err, codes.InvalidArgument)
	_, err = cl.Get(as(alice), &jobv1.GetRequest{Id: "missing"})
	code(t, err, codes.NotFound)
	_, err = cl.List(context.Background(), &jobv1.ListRequest{})
	code(t, err, codes.Unauthenticated)
	m.Close()
	_, err = cl.Submit(as(alice), &jobv1.SubmitRequest{Type: "block"})
	code(t, err, codes.Unavailable)
}

func TestGRPCWatchFiltersByOwner(t *testing.T) {
	cl, _, b := setupGRPC(t)
	close(b.release)
	watch := func(p common.Principal) (<-chan *jobv1.Job, context.CancelFunc) {
		ctx, cancel := context.WithCancel(as(p))
		st, err := cl.Watch(ctx, &jobv1.WatchRequest{})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := st.Header(); err != nil {
			t.Fatal(err)
		}
		ch := make(chan *jobv1.Job, 64)
		go func() {
			defer close(ch)
			for {
				r, err := st.Recv()
				if err != nil {
					return
				}
				ch <- r.GetJob()
			}
		}()
		return ch, cancel
	}
	aCh, aStop := watch(alice)
	defer aStop()
	bCh, bStop := watch(bob)
	defer bStop()
	rCh, rStop := watch(root)
	defer rStop()

	ra, _ := cl.Submit(as(alice), &jobv1.SubmitRequest{Type: DemoSleepType, Params: `{"seconds":0.3}`})
	id := ra.GetJob().GetId()
	for _, ch := range []<-chan *jobv1.Job{aCh, rCh} {
		var sawProgress bool
		timeout := time.After(10 * time.Second)
	loop:
		for {
			select {
			case j := <-ch:
				if j.GetId() != id {
					t.Fatalf("foreign job %s", j.GetId())
				}
				if j.GetState() == string(StateRunning) && j.GetProgress() > 0 {
					sawProgress = true
				}
				if j.GetState() == string(StateSucceeded) {
					if FromProto(j).Result == nil {
						t.Fatal("no result")
					}
					break loop
				}
			case <-timeout:
				t.Fatal("no completion update")
			}
		}
		if !sawProgress {
			t.Fatal("no progress update")
		}
	}
	select {
	case j := <-bCh:
		t.Fatalf("bob saw alice's job %v", j)
	case <-time.After(100 * time.Millisecond):
	}
	_, err := cl.Watch(context.Background(), &jobv1.WatchRequest{})
	if err == nil {
		// 錯誤可能延到第一次 Recv
		st, _ := cl.Watch(context.Background(), &jobv1.WatchRequest{})
		_, err = st.Recv()
	}
	code(t, err, codes.Unauthenticated)
}

func TestProtoRoundTrip(t *testing.T) {
	now := time.Unix(1700000000, 5).UTC()
	j := Job{ID: "x", Owner: "a", Type: "t", Params: []byte(`{"a":1}`), State: StateFailed, Progress: 0.5,
		Message: "m", Error: "e", CreatedAt: now, UpdatedAt: now}
	g := FromProto(ToProto(j))
	if g.ID != j.ID || string(g.Params) != string(j.Params) || g.State != j.State || g.Result != nil || !g.CreatedAt.Equal(now) {
		t.Fatalf("round trip = %+v", g)
	}
}
