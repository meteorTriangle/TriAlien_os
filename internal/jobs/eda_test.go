package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"sync"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"

	edav1 "webos/internal/pb/webos/eda/v1"
	smv1 "webos/internal/pb/webos/servicemanager/v1"
	"webos/internal/rpc"
)

type fakeMgr struct {
	smv1.ServiceManagerServiceClient
	mu         sync.Mutex
	events     []string
	acquireErr error
	hbErr      error
	heartbeats int
}

func (f *fakeMgr) log(s string) {
	f.mu.Lock()
	f.events = append(f.events, s)
	f.mu.Unlock()
}

func (f *fakeMgr) Acquire(_ context.Context, in *smv1.AcquireRequest, _ ...grpc.CallOption) (*smv1.AcquireResponse, error) {
	f.log("acquire:" + in.GetService() + ":" + in.GetLeaseId() + ":" + in.GetOwner())
	if f.acquireErr != nil {
		return nil, f.acquireErr
	}
	return &smv1.AcquireResponse{Info: &smv1.ServiceInfo{Id: in.GetService(), Socket: "/run/eda.sock", State: "ready"}}, nil
}

func (f *fakeMgr) Heartbeat(_ context.Context, in *smv1.HeartbeatRequest, _ ...grpc.CallOption) (*smv1.HeartbeatResponse, error) {
	f.mu.Lock()
	f.heartbeats++
	f.mu.Unlock()
	if f.hbErr != nil {
		return nil, f.hbErr
	}
	return &smv1.HeartbeatResponse{}, nil
}

func (f *fakeMgr) Release(_ context.Context, in *smv1.ReleaseRequest, _ ...grpc.CallOption) (*smv1.ReleaseResponse, error) {
	f.log("release:" + in.GetLeaseId())
	return &smv1.ReleaseResponse{}, nil
}

func (f *fakeMgr) beats() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.heartbeats
}

func (f *fakeMgr) eventList() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.events...)
}

type fakeEda struct {
	edav1.EdaServiceClient
	mgr     *fakeMgr
	msgs    []*edav1.ExportResponse
	err     error
	hold    chan struct{} // 非 nil 時，送出訊息後阻塞到被關閉或 ctx 取消
	gotReq  *edav1.ExportRequest
	gotMD   metadata.MD
	started chan struct{}
}

func (f *fakeEda) Export(ctx context.Context, in *edav1.ExportRequest, _ ...grpc.CallOption) (grpc.ServerStreamingClient[edav1.ExportResponse], error) {
	f.mgr.log("export")
	f.gotReq = in
	f.gotMD, _ = metadata.FromOutgoingContext(ctx)
	if f.started != nil {
		close(f.started)
	}
	return &fakeStream{f: f, ctx: ctx}, nil
}

type fakeStream struct {
	grpc.ClientStream
	f   *fakeEda
	ctx context.Context
	i   int
}

func (s *fakeStream) Recv() (*edav1.ExportResponse, error) {
	if s.i < len(s.f.msgs) {
		m := s.f.msgs[s.i]
		s.i++
		return m, nil
	}
	if s.f.hold != nil {
		select {
		case <-s.f.hold:
		case <-s.ctx.Done():
			return nil, status.FromContextError(s.ctx.Err()).Err()
		}
	}
	if s.f.err != nil {
		return nil, s.f.err
	}
	return nil, io.EOF
}

func edaJob(params string) Job {
	return Job{ID: "j1", Owner: "alice", Type: EdaExportType, Params: json.RawMessage(params)}
}

func newHandler(m *fakeMgr, e *fakeEda) *EdaExport {
	return &EdaExport{
		Mgr: m, HeartbeatEvery: 10 * time.Millisecond,
		Dial: func(socket string) (edav1.EdaServiceClient, error) {
			if socket != "/run/eda.sock" {
				return nil, errors.New("socket must come from service-manager")
			}
			return e, nil
		},
	}
}

func TestEdaExportHoldsLeaseAndReportsProgress(t *testing.T) {
	m := &fakeMgr{}
	e := &fakeEda{mgr: m, msgs: []*edav1.ExportResponse{
		{Progress: 0.1, Message: "staging"},
		{Progress: 1, Message: "done", Done: true, Violations: 3, Outputs: []*edav1.OutputFile{{Path: "user:/p/a.pdf", Size: 12}}},
	}}
	var progress []float64
	res, err := newHandler(m, e).Handle(context.Background(),
		edaJob(`{"input":"user:/p/a.kicad_pcb","kind":"all","output_dir":"user:/out","groups":["users","admin"]}`),
		func(f float64, _ string) { progress = append(progress, f) })
	if err != nil {
		t.Fatal(err)
	}
	ev := m.eventList()
	want := []string{"acquire:eda-service:job:j1:alice", "export", "release:job:j1"}
	if len(ev) != 3 || ev[0] != want[0] || ev[1] != want[1] || ev[2] != want[2] {
		t.Fatalf("lease must wrap the export: %v", ev)
	}
	if e.gotReq.GetInput() != "user:/p/a.kicad_pcb" || e.gotReq.GetKind() != "all" || e.gotReq.GetOutputDir() != "user:/out" {
		t.Fatalf("%v", e.gotReq)
	}
	if got := e.gotMD.Get(rpc.MDUserID); len(got) != 1 || got[0] != "alice" {
		t.Fatalf("job owner must be propagated as caller identity: %v", e.gotMD)
	}
	if got := e.gotMD.Get(rpc.MDGroups); len(got) != 1 || got[0] != "users,admin" {
		t.Fatalf("groups: %v", e.gotMD)
	}
	if len(progress) < 3 || progress[0] != 0 || progress[len(progress)-1] != 1 {
		t.Fatalf("progress %v", progress)
	}
	raw, _ := json.Marshal(res)
	if string(raw) != `{"outputs":[{"path":"user:/p/a.pdf","size":12}],"violations":3}` {
		t.Fatalf("result %s", raw)
	}
}

func TestEdaExportHeartbeatsWhileRunningAndReleasesAfter(t *testing.T) {
	m := &fakeMgr{}
	hold := make(chan struct{})
	e := &fakeEda{mgr: m, hold: hold, msgs: []*edav1.ExportResponse{{Progress: 1, Done: true, Violations: -1}}}
	done := make(chan error, 1)
	go func() {
		_, err := newHandler(m, e).Handle(context.Background(), edaJob(`{"input":"user:/a.kicad_sch","kind":"pdf"}`), func(float64, string) {})
		done <- err
	}()
	deadline := time.Now().Add(2 * time.Second)
	for m.beats() < 3 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if m.beats() < 3 {
		t.Fatalf("lease must be refreshed while the job runs (beats=%d)", m.beats())
	}
	for _, ev := range m.eventList() {
		if ev == "release:job:j1" {
			t.Fatal("lease released while the job is still running")
		}
	}
	close(hold)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	ev := m.eventList()
	if ev[len(ev)-1] != "release:job:j1" {
		t.Fatalf("events %v", ev)
	}
}

func TestEdaExportReacquiresLostLease(t *testing.T) {
	m := &fakeMgr{hbErr: status.Error(codes.NotFound, "lease not found")}
	hold := make(chan struct{})
	e := &fakeEda{mgr: m, hold: hold, msgs: []*edav1.ExportResponse{{Progress: 1, Done: true}}}
	done := make(chan error, 1)
	go func() {
		_, err := newHandler(m, e).Handle(context.Background(), edaJob(`{"input":"user:/a.kicad_sch","kind":"pdf"}`), func(float64, string) {})
		done <- err
	}()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		n := 0
		for _, ev := range m.eventList() {
			if ev == "acquire:eda-service:job:j1:alice" {
				n++
			}
		}
		if n >= 2 {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	close(hold)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, ev := range m.eventList() {
		if ev == "acquire:eda-service:job:j1:alice" {
			n++
		}
	}
	if n < 2 {
		t.Fatal("a lost lease must be re-acquired")
	}
}

func TestEdaExportReleasesOnFailureAndShowsMessage(t *testing.T) {
	m := &fakeMgr{}
	e := &fakeEda{mgr: m, err: status.Error(codes.FailedPrecondition, "export pdf failed: bad file")}
	_, err := newHandler(m, e).Handle(context.Background(), edaJob(`{"input":"user:/a.kicad_sch","kind":"pdf"}`), func(float64, string) {})
	if err == nil || err.Error() != "export pdf failed: bad file" {
		t.Fatalf("got %v", err)
	}
	ev := m.eventList()
	if ev[len(ev)-1] != "release:job:j1" {
		t.Fatalf("lease must be released after failure: %v", ev)
	}
}

func TestEdaExportCancelReleasesLease(t *testing.T) {
	m := &fakeMgr{}
	e := &fakeEda{mgr: m, hold: make(chan struct{}), started: make(chan struct{})}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := newHandler(m, e).Handle(ctx, edaJob(`{"input":"user:/a.kicad_sch","kind":"pdf"}`), func(float64, string) {})
		done <- err
	}()
	<-e.started
	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("want context.Canceled, got %v", err)
	}
	ev := m.eventList()
	if ev[len(ev)-1] != "release:job:j1" {
		t.Fatalf("lease must be released after cancel: %v", ev)
	}
}

func TestEdaExportMemoryExhaustedIsFriendly(t *testing.T) {
	m := &fakeMgr{acquireErr: status.Error(codes.ResourceExhausted, "budget")}
	e := &fakeEda{mgr: m}
	_, err := newHandler(m, e).Handle(context.Background(), edaJob(`{"input":"user:/a.kicad_sch","kind":"pdf"}`), func(float64, string) {})
	if err == nil || err.Error() != "記憶體不足，請關閉其他 App" {
		t.Fatalf("got %v", err)
	}
	for _, ev := range m.eventList() {
		if ev == "export" {
			t.Fatal("export must not start without the service")
		}
	}
}

func TestEdaExportValidatesParams(t *testing.T) {
	m := &fakeMgr{}
	e := &fakeEda{mgr: m}
	for _, params := range []string{`{}`, `not json`, `{"input":"user:/a.kicad_sch"}`, `{"kind":"pdf"}`} {
		if _, err := newHandler(m, e).Handle(context.Background(), edaJob(params), func(float64, string) {}); err == nil {
			t.Errorf("params %q accepted", params)
		}
	}
	bad := edaJob(`{"input":"user:/a.kicad_sch","kind":"pdf"}`)
	bad.Owner = "../evil"
	if _, err := newHandler(m, e).Handle(context.Background(), bad, func(float64, string) {}); err == nil {
		t.Error("invalid owner accepted")
	}
	if len(m.eventList()) != 0 {
		t.Fatalf("no service interaction expected for invalid jobs: %v", m.eventList())
	}
}

func TestEdaExportWithoutResultFails(t *testing.T) {
	m := &fakeMgr{}
	e := &fakeEda{mgr: m, msgs: []*edav1.ExportResponse{{Progress: 0.5, Message: "halfway"}}}
	if _, err := newHandler(m, e).Handle(context.Background(), edaJob(`{"input":"user:/a.kicad_sch","kind":"pdf"}`), func(float64, string) {}); err == nil {
		t.Fatal("a stream that ends before done=true must fail")
	}
}
