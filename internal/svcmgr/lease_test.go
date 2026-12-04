package svcmgr

import (
	"context"
	"net"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/status"

	smv1 "webos/internal/pb/webos/servicemanager/v1"
)

type recMgr struct {
	smv1.ServiceManagerServiceClient
	mu       sync.Mutex
	events   []string
	failLeft int // 前幾次 Acquire 失敗
}

func (r *recMgr) add(s string) { r.mu.Lock(); r.events = append(r.events, s); r.mu.Unlock() }
func (r *recMgr) list() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]string(nil), r.events...)
}

func (r *recMgr) Acquire(_ context.Context, in *smv1.AcquireRequest, _ ...grpc.CallOption) (*smv1.AcquireResponse, error) {
	r.mu.Lock()
	fail := r.failLeft > 0
	if fail {
		r.failLeft--
	}
	r.mu.Unlock()
	if fail {
		r.add("acquire-fail")
		return nil, status.Error(codes.Unavailable, "manager down")
	}
	r.add("acquire:" + in.GetLeaseId())
	return &smv1.AcquireResponse{Info: &smv1.ServiceInfo{Id: in.GetService()}}, nil
}

func (r *recMgr) Heartbeat(context.Context, *smv1.HeartbeatRequest, ...grpc.CallOption) (*smv1.HeartbeatResponse, error) {
	return &smv1.HeartbeatResponse{}, nil
}

func (r *recMgr) Release(_ context.Context, in *smv1.ReleaseRequest, _ ...grpc.CallOption) (*smv1.ReleaseResponse, error) {
	r.add("release:" + in.GetLeaseId())
	return &smv1.ReleaseResponse{}, nil
}

func TestUsageReporterHoldsOneLeaseWhileInUse(t *testing.T) {
	m := &recMgr{}
	u := NewUsageReporter(m, "term-service", nil)
	defer u.Close()
	end1 := u.Begin()
	end2 := u.Begin()
	eventually(t, "acquire", func() bool { return len(m.list()) == 1 })
	end1()
	end1() // 重複呼叫只算一次
	time.Sleep(50 * time.Millisecond)
	if got := m.list(); len(got) != 1 || got[0] != "acquire:self:term-service" {
		t.Fatalf("still one user: %v", got)
	}
	end2()
	eventually(t, "release", func() bool { return len(m.list()) == 2 })
	if got := m.list(); got[1] != "release:self:term-service" || u.Active() != 0 {
		t.Fatalf("%v active=%d", got, u.Active())
	}
}

func TestUsageReporterRetriesWhenManagerUnavailable(t *testing.T) {
	m := &recMgr{failLeft: 1}
	u := NewUsageReporter(m, "sys-service", nil)
	u.retry = 20 * time.Millisecond
	defer u.Close()
	end := u.Begin()
	eventually(t, "acquire after retry", func() bool {
		l := m.list()
		return len(l) == 2 && l[0] == "acquire-fail" && l[1] == "acquire:self:sys-service"
	})
	end()
	eventually(t, "release", func() bool { return len(m.list()) == 3 })
}

func TestUsageReporterCloseReleases(t *testing.T) {
	m := &recMgr{}
	u := NewUsageReporter(m, "term-service", nil)
	u.Begin()
	eventually(t, "acquire", func() bool { return len(m.list()) == 1 })
	u.Close()
	if got := m.list(); len(got) != 2 || got[1] != "release:self:term-service" {
		t.Fatalf("%v", got)
	}
}

type nopStream struct{ grpc.ServerStream }

func TestUsageStreamInterceptorCountsStreamsButNotHealth(t *testing.T) {
	u := &UsageReporter{wake: make(chan struct{}, 1), done: make(chan struct{})} // 不啟動 loop：只看計數
	ic := u.StreamInterceptor()
	var during int
	_ = ic(nil, nopStream{}, &grpc.StreamServerInfo{FullMethod: "/webos.term.v1.TermService/Session"}, func(any, grpc.ServerStream) error {
		during = u.Active()
		return nil
	})
	if during != 1 || u.Active() != 0 {
		t.Fatalf("during=%d after=%d", during, u.Active())
	}
	_ = ic(nil, nopStream{}, &grpc.StreamServerInfo{FullMethod: "/grpc.health.v1.Health/Watch"}, func(any, grpc.ServerStream) error {
		during = u.Active()
		return nil
	})
	if during != 0 {
		t.Fatal("health checks must not count as usage")
	}
}

// R5 驗收：服務有使用中的連線時超過 idle_timeout 也不會被停止；全部結束並經過 idle_timeout 後行程消失。
// 使用真正的 Manager、真正的行程與 gRPC（Unix socket），回報器走與 term-service／sys-service 相同的路徑。
func TestRealUsageReporterKeepsServiceUntilAllSessionsClose(t *testing.T) {
	r := newRealEnv(t)
	m := r.manager(t, 0, r.manifest(t, "term-service", "health: grpc\n", nil))
	startRun(t, m)

	sock := filepath.Join(r.dir, "svcmgr.sock")
	ln, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	srv := grpc.NewServer()
	smv1.RegisterServiceManagerServiceServer(srv, NewServer(m, nil))
	go srv.Serve(ln)
	t.Cleanup(srv.Stop)
	conn, err := grpc.NewClient("unix://"+sock, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })

	in, err := m.Ensure(ctxT(t), "term-service")
	if err != nil {
		t.Fatal(err)
	}
	u := NewUsageReporter(smv1.NewServiceManagerServiceClient(conn), "term-service", nil)
	t.Cleanup(u.Close)
	end1, end2 := u.Begin(), u.Begin() // 兩個 pty session
	eventually(t, "lease", func() bool { i, _ := m.Get("term-service"); return i.Leases == 1 })

	time.Sleep(800 * time.Millisecond) // 兩倍 idle_timeout（400ms）
	if !alive(in.PID) {
		t.Fatal("service with open sessions must not be stopped when idle")
	}
	end1()
	time.Sleep(800 * time.Millisecond)
	if !alive(in.PID) {
		t.Fatal("service with one open session must not be stopped")
	}
	end2()
	waitGone(t, in.PID)
	waitState(t, m, "term-service", StateStopped)
}

// R3：Gateway 經 ServiceClient.Lazy 呼叫；服務停止時呼叫會先 Ensure 把它啟動，socket 來自 manager 回報。
func TestRealLazyConnStartsStoppedService(t *testing.T) {
	r := newRealEnv(t)
	m := r.manager(t, 0, r.manifest(t, "fs-service", "health: grpc\n", nil))
	startRun(t, m)
	sock := filepath.Join(r.dir, "svcmgr.sock")
	ln, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	srv := grpc.NewServer()
	smv1.RegisterServiceManagerServiceServer(srv, NewServer(m, nil))
	go srv.Serve(ln)
	t.Cleanup(srv.Stop)
	conn, err := grpc.NewClient("unix://"+sock, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	sc := NewServiceClient(smv1.NewServiceManagerServiceClient(conn))
	t.Cleanup(sc.Close)

	hc := grpc_health_v1.NewHealthClient(sc.Lazy("fs-service"))
	if st := stateOf(t, m, "fs-service"); st != StateStopped {
		t.Fatalf("creating the client must not start the service (state %s)", st)
	}
	resp, err := hc.Check(ctxT(t), &grpc_health_v1.HealthCheckRequest{})
	if err != nil || resp.GetStatus() != grpc_health_v1.HealthCheckResponse_SERVING {
		t.Fatal(resp, err)
	}
	if st := stateOf(t, m, "fs-service"); st != StateReady && st != StateIdle {
		t.Fatalf("state %s", st)
	}
	// 閒置停止後，下一次呼叫（超過 ensureFresh）再把它啟動。
	waitState(t, m, "fs-service", StateStopped)
	time.Sleep(ensureFresh)
	if _, err := hc.Check(ctxT(t), &grpc_health_v1.HealthCheckRequest{}); err != nil {
		t.Fatal(err)
	}
	// 未知服務：錯誤轉成可顯示的訊息
	if _, err := grpc_health_v1.NewHealthClient(sc.Lazy("nope")).Check(ctxT(t), &grpc_health_v1.HealthCheckRequest{}); status.Code(err) != codes.NotFound {
		t.Fatalf("unknown service: %v", err)
	}
}
