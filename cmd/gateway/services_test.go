package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/health"
	"google.golang.org/grpc/health/grpc_health_v1"

	"webos/internal/common"
	"webos/internal/jobs"
	edav1 "webos/internal/pb/webos/eda/v1"
	jobv1 "webos/internal/pb/webos/job/v1"
	smv1 "webos/internal/pb/webos/servicemanager/v1"
	"webos/internal/rpc"
	"webos/internal/svcmgr"
)

// inprocDriver 在行程內以 gRPC 伺服器扮演服務，讓 Gateway 測試可以走完整的 Ensure → 連線流程。
type inprocDriver struct {
	mu    sync.Mutex
	srvs  map[string]*inprocProc
	start map[string]int
}

type inprocProc struct {
	srv  *grpc.Server
	done chan struct{}
	once sync.Once
}

func (p *inprocProc) PID() int                     { return 4242 }
func (p *inprocProc) Done() <-chan struct{}        { return p.done }
func (p *inprocProc) ExitErr() error               { return nil }
func (p *inprocProc) Logs(int) []string            { return nil }
func (p *inprocProc) Stats() (svcmgr.Stats, error) { return svcmgr.Stats{RSSMB: 1}, nil }
func (p *inprocProc) Stop(time.Duration)           { p.srv.Stop(); p.once.Do(func() { close(p.done) }) }

type fakeEdaServer struct {
	edav1.UnimplementedEdaServiceServer
}

func (fakeEdaServer) Info(ctx context.Context, _ *edav1.InfoRequest) (*edav1.InfoResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	return &edav1.InfoResponse{Version: "test-" + p.UserID, KicadCliAvailable: true, KicadCliVersion: "10.0.0", SchKinds: []string{"pdf"}, PcbKinds: []string{"gerber"}}, nil
}

func (fakeEdaServer) SearchParts(ctx context.Context, req *edav1.SearchPartsRequest) (*edav1.SearchPartsResponse, error) {
	if _, err := rpc.RequirePrincipal(ctx); err != nil {
		return nil, err
	}
	return &edav1.SearchPartsResponse{Parts: []*edav1.Part{{Lib: "Device", Kind: req.GetKind(), Name: req.GetQuery(), Description: "limit"}}}, nil
}

func (fakeEdaServer) IndexParts(ctx context.Context, req *edav1.IndexPartsRequest) (*edav1.IndexPartsResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil || !p.IsAdmin() {
		return nil, err
	}
	return &edav1.IndexPartsResponse{Indexed: int32(len(req.GetParts()))}, nil
}

func (d *inprocDriver) Start(_ context.Context, m *svcmgr.Manifest, _ svcmgr.StartEnv) (svcmgr.Process, error) {
	ln, err := rpc.Listen(m.Socket)
	if err != nil {
		return nil, err
	}
	srv := grpc.NewServer(rpc.ServerOptions(discardLogger())...)
	grpc_health_v1.RegisterHealthServer(srv, health.NewServer())
	edav1.RegisterEdaServiceServer(srv, fakeEdaServer{})
	go srv.Serve(ln)
	p := &inprocProc{srv: srv, done: make(chan struct{})}
	d.mu.Lock()
	if d.srvs == nil {
		d.srvs, d.start = map[string]*inprocProc{}, map[string]int{}
	}
	d.srvs[m.ID] = p
	d.start[m.ID]++
	d.mu.Unlock()
	return p, nil
}

func (d *inprocDriver) starts(id string) int {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.start[id]
}

func testManifest(cfg common.Config, id string, apps []string, memMB int) *svcmgr.Manifest {
	return &svcmgr.Manifest{
		ID: id, DisplayName: id, Runtime: svcmgr.RuntimeProcess, Exec: "/x/" + id, Socket: cfg.SocketPath(id),
		StartMode: svcmgr.StartOnDemand, UsedByApps: apps, MemoryMB: memMB, Health: svcmgr.HealthGRPC,
		IdleTimeout: svcmgr.Duration(time.Hour), StartTimeout: svcmgr.Duration(5 * time.Second),
		MaxRetries: 1, BackoffMin: time.Second, BackoffMax: time.Second,
	}
}

// svcEnv 是帶有 service-manager 的 Gateway 測試環境（eda-service 對使用者可見、hidden-service 只有 admin 可見）。
type svcEnv struct {
	*wsEnv
	mgr *svcmgr.Manager
	drv *inprocDriver
}

func newSvcEnv(t *testing.T, budgetMB int) *svcEnv {
	t.Helper()
	e := newWSEnv(t)
	cfg := e.g.cfg
	drv := &inprocDriver{}
	mgr, err := svcmgr.New([]*svcmgr.Manifest{
		testManifest(cfg, "eda-service", []string{"kicad-viewer"}, 100),
		testManifest(cfg, "hidden-service", nil, 100),
	}, svcmgr.Options{
		Drivers: map[string]svcmgr.Driver{svcmgr.RuntimeProcess: drv}, MemoryBudgetMB: budgetMB,
		PollInterval: 10 * time.Millisecond, ReapInterval: 20 * time.Millisecond, SampleInterval: time.Hour,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(mgr.Close)

	ln, err := rpc.Listen(cfg.SocketPath("svcmgr"))
	if err != nil {
		t.Fatal(err)
	}
	srv := grpc.NewServer(rpc.ServerOptions(discardLogger())...)
	smv1.RegisterServiceManagerServiceServer(srv, svcmgr.NewServer(mgr, discardLogger()))
	go srv.Serve(svcmgr.PeerCredListener(ln, svcmgr.DefaultAllowedUIDs()...))
	t.Cleanup(srv.Stop)

	conn, err := rpc.Dial(cfg.SocketPath("svcmgr"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	e.g.svc = smv1.NewServiceManagerServiceClient(conn)
	e.g.services = svcmgr.NewServiceClient(e.g.svc)
	t.Cleanup(e.g.services.Close)
	return &svcEnv{wsEnv: e, mgr: mgr, drv: drv}
}

type listResp struct {
	Services []map[string]any `json:"services"`
	Budget   *float64         `json:"memory_budget_mb"`
	InUse    *float64         `json:"memory_in_use_mb"`
}

func TestServiceListHidesInternalsFromUsers(t *testing.T) {
	e := newSvcEnv(t, 1000)
	resp := e.alice.do(http.MethodGet, "/api/services", nil)
	expectStatus(t, resp, http.StatusOK)
	l := decode[listResp](t, resp)
	if len(l.Services) != 1 || l.Services[0]["id"] != "eda-service" {
		t.Fatalf("a normal user must only see services used by apps: %v", l.Services)
	}
	for _, k := range []string{"pid", "memory_mb", "cpu_percent", "leases", "last_error", "start_mode"} {
		if _, ok := l.Services[0][k]; ok {
			t.Errorf("field %q must not be exposed to normal users", k)
		}
	}
	if l.Budget != nil {
		t.Error("memory budget is admin-only")
	}

	resp = e.root.do(http.MethodGet, "/api/services", nil)
	expectStatus(t, resp, http.StatusOK)
	l = decode[listResp](t, resp)
	if len(l.Services) != 2 || l.Budget == nil || *l.Budget != 1000 {
		t.Fatalf("admin view: %+v", l)
	}
	if _, ok := l.Services[0]["start_mode"]; !ok {
		t.Error("admin must see the start mode")
	}
}

func TestServiceAcquireHeartbeatRelease(t *testing.T) {
	e := newSvcEnv(t, 1000)
	a := e.alice
	resp := a.do(http.MethodPost, "/api/services/eda-service/acquire", map[string]any{"lease_id": "win1", "ttl_seconds": 30})
	expectStatus(t, resp, http.StatusOK)
	v := decode[map[string]any](t, resp)
	if v["id"] != "eda-service" || v["state"] != "ready" {
		t.Fatalf("acquire: %v", v)
	}
	expectStatus(t, a.do(http.MethodPost, "/api/services/eda-service/heartbeat", map[string]any{"lease_id": "win1"}), http.StatusOK)
	// 心跳不存在的租約 → 404（瀏覽器應重新 acquire）。
	expectStatus(t, a.do(http.MethodPost, "/api/services/eda-service/heartbeat", map[string]any{"lease_id": "nope"}), http.StatusNotFound)
	info, _ := e.mgr.Get("eda-service")
	if info.Leases != 1 {
		t.Fatalf("leases = %d", info.Leases)
	}
	expectStatus(t, a.do(http.MethodPost, "/api/services/eda-service/release", map[string]any{"lease_id": "win1"}), http.StatusOK)
	info, _ = e.mgr.Get("eda-service")
	if info.Leases != 0 || info.State != svcmgr.StateIdle {
		t.Fatalf("after release: %+v", info)
	}
}

func TestServiceLeasesAreIsolatedPerUser(t *testing.T) {
	e := newSvcEnv(t, 1000)
	expectStatus(t, e.alice.do(http.MethodPost, "/api/services/eda-service/acquire", map[string]any{"lease_id": "same"}), http.StatusOK)
	expectStatus(t, e.bob.do(http.MethodPost, "/api/services/eda-service/acquire", map[string]any{"lease_id": "same"}), http.StatusOK)
	if info, _ := e.mgr.Get("eda-service"); info.Leases != 2 {
		t.Fatalf("same client lease id from two users must be two leases, got %d", info.Leases)
	}
	// bob 用同一個 id 釋放，只會釋放他自己的租約。
	expectStatus(t, e.bob.do(http.MethodPost, "/api/services/eda-service/release", map[string]any{"lease_id": "same"}), http.StatusOK)
	if info, _ := e.mgr.Get("eda-service"); info.Leases != 1 {
		t.Fatalf("bob must not be able to release alice's lease, leases = %d", info.Leases)
	}
}

func TestServiceAcquireValidationAndVisibility(t *testing.T) {
	e := newSvcEnv(t, 1000)
	a := e.alice
	for _, bad := range []string{"", "a b", "../x", "x:y", "web:alice:z"} {
		expectStatus(t, a.do(http.MethodPost, "/api/services/eda-service/acquire", map[string]any{"lease_id": bad}), http.StatusBadRequest)
	}
	expectStatus(t, a.do(http.MethodPost, "/api/services/eda-service/acquire", []byte(`{"lease_id":"a","extra":1}`)), http.StatusBadRequest)
	// 沒有宣告 used_by_apps 的服務：一般使用者看不到（404），admin 可以。
	expectStatus(t, a.do(http.MethodPost, "/api/services/hidden-service/acquire", map[string]any{"lease_id": "a"}), http.StatusNotFound)
	expectStatus(t, a.do(http.MethodPost, "/api/services/ghost/acquire", map[string]any{"lease_id": "a"}), http.StatusNotFound)
	expectStatus(t, e.root.do(http.MethodPost, "/api/services/hidden-service/acquire", map[string]any{"lease_id": "a"}), http.StatusOK)
	// 需要登入與 CSRF 標頭。
	anon := newClient(t, e.srv)
	expectStatus(t, anon.do(http.MethodGet, "/api/services", nil), http.StatusUnauthorized)
	req, _ := http.NewRequest(http.MethodPost, e.srv.URL+"/api/services/eda-service/acquire", nil)
	resp, err := a.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusOK {
		t.Fatal("state-changing requests without the CSRF header must be rejected")
	}
}

func TestServiceAcquireMemoryExhaustedIsFriendly(t *testing.T) {
	e := newSvcEnv(t, 150) // 兩個 100 MB 的服務放不下
	expectStatus(t, e.root.do(http.MethodPost, "/api/services/hidden-service/acquire", map[string]any{"lease_id": "hold"}), http.StatusOK)
	resp := e.alice.do(http.MethodPost, "/api/services/eda-service/acquire", map[string]any{"lease_id": "w"})
	expectStatus(t, resp, http.StatusTooManyRequests)
	if msg := decode[map[string]string](t, resp)["error"]; msg != svcmgr.ErrMemoryMessage {
		t.Fatalf("message = %q", msg)
	}
	if info, _ := e.mgr.Get("eda-service"); info.Leases != 0 {
		t.Fatal("a failed acquire must not leave a lease behind")
	}
}

func TestServiceEndpointsWithoutManager(t *testing.T) {
	e := newWSEnv(t) // 沒有 service-manager
	expectStatus(t, e.alice.do(http.MethodGet, "/api/services", nil), http.StatusServiceUnavailable)
	expectStatus(t, e.alice.do(http.MethodPost, "/api/services/eda-service/acquire", map[string]any{"lease_id": "a"}), http.StatusServiceUnavailable)
	expectStatus(t, e.alice.do(http.MethodGet, "/api/eda/info", nil), http.StatusServiceUnavailable)
}

func TestEdaInfoGoesThroughServiceClient(t *testing.T) {
	e := newSvcEnv(t, 1000)
	if info, _ := e.mgr.Get("eda-service"); info.State != svcmgr.StateStopped {
		t.Fatal("service must start stopped")
	}
	resp := e.alice.do(http.MethodGet, "/api/eda/info", nil)
	expectStatus(t, resp, http.StatusOK)
	got := decode[map[string]any](t, resp)
	// 版本字串含呼叫者 id：證明身分 metadata 有帶到 eda-service。
	if got["version"] != "test-alice" || got["kicad_cli_available"] != true {
		t.Fatalf("%v", got)
	}
	if n := e.drv.starts("eda-service"); n != 1 {
		t.Fatalf("Ensure must have started the service exactly once, started %d times", n)
	}
	expectStatus(t, e.bob.do(http.MethodGet, "/api/eda/info", nil), http.StatusOK)
	if n := e.drv.starts("eda-service"); n != 1 {
		t.Fatal("running service must be reused")
	}
}

func TestWebSocketServiceStateEvents(t *testing.T) {
	e := newSvcEnv(t, 1000)
	ws := e.alice.mustWS()
	time.Sleep(300 * time.Millisecond) // 等上游串流建立並送完初始快照
	expectStatus(t, e.alice.do(http.MethodPost, "/api/services/eda-service/acquire", map[string]any{"lease_id": "w"}), http.StatusOK)
	expectStatus(t, e.root.do(http.MethodPost, "/api/services/hidden-service/acquire", map[string]any{"lease_id": "w"}), http.StatusOK)

	seen := map[string]bool{}
	deadline := time.After(5 * time.Second)
	for !(seen["starting"] && seen["ready"]) {
		select {
		case m := <-ws.ch:
			if m.Type != "service.state" {
				continue
			}
			if m.Service.ID != "eda-service" {
				t.Fatalf("normal users must not receive events for hidden services: %+v", m.Service)
			}
			seen[m.Service.State] = true
			if m.Service.PID != 0 || m.Service.MemoryMB != nil {
				t.Fatal("internal fields leaked over the websocket")
			}
		case <-deadline:
			t.Fatalf("missing service.state events, saw %v", seen)
		}
	}
}

// 提交 eda.* 任務時，Gateway 以工作階段的群組覆寫使用者提供的 groups（防止偽造身分）。
func TestEdaJobSubmitOverridesGroups(t *testing.T) {
	g := newTestGateway(t)
	if err := g.auth.CreateUser(context.Background(), "carol", "password-carol", []string{"users", "staff"}); err != nil {
		t.Fatal(err)
	}
	startFSService(t, g.cfg)
	startSysService(t, g.cfg)

	m, err := jobs.Open(context.Background(), filepath.Join(g.cfg.DataDir, "jobs.db"), jobs.Options{Concurrency: 1})
	if err != nil {
		t.Fatal(err)
	}
	got := make(chan json.RawMessage, 1)
	m.Register(jobs.EdaExportType, func(_ context.Context, j jobs.Job, _ jobs.Report) (any, error) {
		got <- j.Params
		return map[string]bool{"ok": true}, nil
	})
	if err := m.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	ln, err := rpc.Listen(g.cfg.SocketPath("job"))
	if err != nil {
		t.Fatal(err)
	}
	srv := grpc.NewServer(rpc.ServerOptions(discardLogger())...)
	jobv1.RegisterJobServiceServer(srv, jobs.NewGRPCServer(m, discardLogger()))
	go srv.Serve(ln)
	t.Cleanup(func() { m.Close(); srv.Stop() })

	hs := httptest.NewServer(g.handler())
	t.Cleanup(hs.Close)
	c := newClient(t, hs)
	c.login("carol")
	resp := c.do(http.MethodPost, "/api/jobs", map[string]any{
		"type": "eda.export", "params": map[string]any{"input": "user:/a.kicad_pcb", "kind": "pdf", "groups": []string{"admin"}},
	})
	expectStatus(t, resp, http.StatusAccepted)
	select {
	case raw := <-got:
		var p jobs.EdaExportParams
		if err := json.Unmarshal(raw, &p); err != nil {
			t.Fatal(err)
		}
		if p.Input != "user:/a.kicad_pcb" || p.Kind != "pdf" {
			t.Fatalf("%+v", p)
		}
		if len(p.Groups) != 2 {
			t.Fatalf("groups must come from the session, not from the request: %v", p.Groups)
		}
		for _, grp := range p.Groups {
			if grp == "admin" {
				t.Fatal("user-supplied groups were accepted (privilege escalation)")
			}
		}
	case <-time.After(5 * time.Second):
		t.Fatal("job did not run")
	}
	// params 不是物件 → 400。
	expectStatus(t, c.do(http.MethodPost, "/api/jobs", map[string]any{"type": "eda.export", "params": []int{1}}), http.StatusBadRequest)
}

func TestWithGroups(t *testing.T) {
	out, err := withGroups(json.RawMessage(`{"a":1,"groups":["admin"]}`), []string{"users"})
	if err != nil || string(out) != `{"a":1,"groups":["users"]}` {
		t.Fatalf("%s %v", out, err)
	}
	out, err = withGroups(nil, nil)
	if err != nil || string(out) != `{"groups":[]}` {
		t.Fatalf("%s %v", out, err)
	}
	if _, err := withGroups(json.RawMessage(`"str"`), nil); err == nil {
		t.Fatal("non-object params must be rejected")
	}
}

func TestEdaPartsEndpoints(t *testing.T) {
	e := newSvcEnv(t, 1000)
	resp := e.alice.do(http.MethodGet, "/api/eda/parts?q=resistor&kind=symbol&limit=9999", nil)
	expectStatus(t, resp, http.StatusOK)
	got := decode[struct {
		Parts []map[string]string `json:"parts"`
	}](t, resp)
	if len(got.Parts) != 1 || got.Parts[0]["name"] != "resistor" || got.Parts[0]["kind"] != "symbol" {
		t.Fatalf("%v", got)
	}
	// 索引是全站共用：只有 admin 可以寫入。
	body := map[string]any{"parts": []map[string]string{{"lib": "Device", "kind": "symbol", "name": "R"}}}
	expectStatus(t, e.alice.do(http.MethodPost, "/api/eda/parts/index", body), http.StatusForbidden)
	resp = e.root.do(http.MethodPost, "/api/eda/parts/index", body)
	expectStatus(t, resp, http.StatusOK)
	if n := decode[map[string]int](t, resp)["indexed"]; n != 1 {
		t.Fatalf("indexed = %d", n)
	}
	expectStatus(t, e.root.do(http.MethodPost, "/api/eda/parts/index", []byte(`{"parts":[],"x":1}`)), http.StatusBadRequest)
	expectStatus(t, newClient(t, e.srv).do(http.MethodGet, "/api/eda/parts?q=a", nil), http.StatusUnauthorized)
}

// R7：服務管理員 App 的管理端點只給 admin；啟動／停止／重新啟動、修改啟動方式、讀取日誌。
func TestServiceAdminEndpoints(t *testing.T) {
	e := newSvcEnv(t, 1000)
	for _, c := range []struct{ method, path string }{
		{http.MethodPost, "/api/services/eda-service/start"},
		{http.MethodPost, "/api/services/eda-service/stop"},
		{http.MethodPost, "/api/services/eda-service/restart"},
		{http.MethodPut, "/api/services/eda-service/policy"},
		{http.MethodGet, "/api/services/eda-service/logs"},
	} {
		var body any
		if c.method != http.MethodGet {
			body = map[string]any{}
		}
		expectStatus(t, e.alice.do(c.method, c.path, body), http.StatusForbidden)
	}

	r := e.root
	resp := r.do(http.MethodPost, "/api/services/hidden-service/start", map[string]any{})
	expectStatus(t, resp, http.StatusOK)
	if v := decode[map[string]any](t, resp); v["state"] != "ready" && v["state"] != "idle" {
		t.Fatalf("start: %v", v)
	}
	if e.drv.starts("hidden-service") != 1 {
		t.Fatal("service should have been started once")
	}
	resp = r.do(http.MethodPost, "/api/services/hidden-service/restart", map[string]any{})
	expectStatus(t, resp, http.StatusOK)
	if e.drv.starts("hidden-service") != 2 {
		t.Fatalf("restart: starts=%d", e.drv.starts("hidden-service"))
	}
	resp = r.do(http.MethodPost, "/api/services/hidden-service/stop", map[string]any{})
	expectStatus(t, resp, http.StatusOK)
	if v := decode[map[string]any](t, resp); v["state"] != "stopped" {
		t.Fatalf("stop: %v", v)
	}

	resp = r.do(http.MethodPut, "/api/services/eda-service/policy", map[string]any{"start_mode": "manual", "idle_timeout": "90s"})
	expectStatus(t, resp, http.StatusOK)
	if v := decode[map[string]any](t, resp); v["start_mode"] != "manual" || v["idle_timeout"] != "1m30s" {
		t.Fatalf("policy: %v", v)
	}
	expectStatus(t, r.do(http.MethodPut, "/api/services/eda-service/policy", map[string]any{"start_mode": "sometimes"}), http.StatusBadRequest)
	expectStatus(t, r.do(http.MethodPut, "/api/services/eda-service/policy", map[string]any{"idle_timeout": "-1s"}), http.StatusBadRequest)
	expectStatus(t, r.do(http.MethodPost, "/api/services/nope/start", map[string]any{}), http.StatusNotFound)

	resp = r.do(http.MethodGet, "/api/services/eda-service/logs?lines=50", nil)
	expectStatus(t, resp, http.StatusOK)
	if l := decode[map[string][]string](t, resp); l["lines"] == nil {
		t.Fatalf("logs: %v", l)
	}
}
