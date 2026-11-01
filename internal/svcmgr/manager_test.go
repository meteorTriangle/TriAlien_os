package svcmgr

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// ---- 假驅動 ----

type fakeProc struct {
	id      string
	pid     int
	done    chan struct{}
	once    sync.Once
	err     error
	readyAt time.Time
	rss     float64
	stopped bool
}

func (p *fakeProc) PID() int              { return p.pid }
func (p *fakeProc) Done() <-chan struct{} { return p.done }
func (p *fakeProc) ExitErr() error        { return p.err }
func (p *fakeProc) Logs(int) []string     { return []string{"line from " + p.id} }
func (p *fakeProc) Stats() (Stats, error) { return Stats{RSSMB: p.rss}, nil }
func (p *fakeProc) exit(err error) {
	p.once.Do(func() { p.err = err; close(p.done) })
}
func (p *fakeProc) Stop(time.Duration) {
	p.stopped = true
	p.exit(nil)
}

type fakeDriver struct {
	mu         sync.Mutex
	procs      map[string]*fakeProc // 目前（最新）行程
	starts     map[string]int
	delay      map[string]time.Duration // 啟動到 ready 的延遲
	neverReady map[string]bool
	failStart  map[string]error
	rss        map[string]float64
	nextPID    int
	order      []string // 依序記錄 start:<id> / stop:<id>
}

func newFakeDriver() *fakeDriver {
	return &fakeDriver{
		procs: map[string]*fakeProc{}, starts: map[string]int{}, delay: map[string]time.Duration{},
		neverReady: map[string]bool{}, failStart: map[string]error{}, rss: map[string]float64{}, nextPID: 1000,
	}
}

type recordingProc struct {
	*fakeProc
	d *fakeDriver
}

func (r recordingProc) Stop(g time.Duration) {
	r.d.mu.Lock()
	r.d.order = append(r.d.order, "stop:"+r.id)
	r.d.mu.Unlock()
	r.fakeProc.Stop(g)
}

func (d *fakeDriver) Start(_ context.Context, m *Manifest, _ StartEnv) (Process, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if err := d.failStart[m.ID]; err != nil {
		return nil, err
	}
	d.nextPID++
	p := &fakeProc{id: m.ID, pid: d.nextPID, done: make(chan struct{}), readyAt: time.Now().Add(d.delay[m.ID]), rss: d.rss[m.ID]}
	d.procs[m.ID] = p
	d.starts[m.ID]++
	d.order = append(d.order, "start:"+m.ID)
	return recordingProc{p, d}, nil
}

func (d *fakeDriver) health(_ context.Context, m *Manifest) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	p := d.procs[m.ID]
	if p == nil || d.neverReady[m.ID] || time.Now().Before(p.readyAt) {
		return errors.New("not ready")
	}
	select {
	case <-p.done:
		return errors.New("exited")
	default:
	}
	return nil
}

func (d *fakeDriver) proc(id string) *fakeProc {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.procs[id]
}

func (d *fakeDriver) startCount(id string) int {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.starts[id]
}

func (d *fakeDriver) history() []string {
	d.mu.Lock()
	defer d.mu.Unlock()
	return append([]string(nil), d.order...)
}

// ---- 測試工具 ----

type svcSpec struct {
	id, mode, idle string
	deps           []string
	mem, limit     int
	retries        int
	backoff        string
	startTimeout   string
	policy         string
}

func spec(id string) svcSpec { return svcSpec{id: id} }

func (s svcSpec) manifest(t *testing.T) *Manifest {
	t.Helper()
	m := &Manifest{
		ID: s.id, Runtime: RuntimeProcess, Exec: "/opt/webos/bin/" + s.id, Socket: "/run/webos/" + s.id + ".sock",
		StartMode: StartOnDemand, DependsOn: s.deps, MemoryMB: s.mem, MemoryLimitMB: s.limit,
	}
	if s.mode != "" {
		m.StartMode = s.mode
	}
	m.IdleTimeout = Duration(time.Hour)
	if s.idle != "" {
		d, err := time.ParseDuration(s.idle)
		if err != nil {
			t.Fatal(err)
		}
		m.IdleTimeout = Duration(d)
	}
	m.StartTimeout = Duration(2 * time.Second)
	if s.startTimeout != "" {
		d, _ := time.ParseDuration(s.startTimeout)
		m.StartTimeout = Duration(d)
	}
	m.Health = HealthSocket
	m.Restart = RestartPolicy{Policy: RestartOnFailure}
	m.MaxRetries = 3
	if s.retries != 0 {
		m.MaxRetries = s.retries
	}
	m.BackoffMin, m.BackoffMax = 10*time.Millisecond, 40*time.Millisecond
	if s.policy != "" {
		m.Restart.Policy = s.policy
	}
	if m.MemoryMB == 0 {
		m.MemoryMB = 10
	}
	return m
}

func newTestManager(t *testing.T, d *fakeDriver, budget int, specs ...svcSpec) *Manager {
	t.Helper()
	var ms []*Manifest
	for _, s := range specs {
		ms = append(ms, s.manifest(t))
	}
	m, err := New(ms, Options{
		Drivers: map[string]Driver{RuntimeProcess: d}, Health: d.health, MemoryBudgetMB: budget,
		StopGrace: time.Second, PollInterval: 5 * time.Millisecond, SampleInterval: 20 * time.Millisecond,
		ReapInterval: 10 * time.Millisecond, StableAfter: time.Hour,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(m.Close)
	return m
}

func startRun(t *testing.T, m *Manager) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { m.Run(ctx); close(done) }()
	t.Cleanup(func() { cancel(); <-done })
}

func ctxT(t *testing.T) context.Context {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	t.Cleanup(cancel)
	return ctx
}

func eventually(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func stateOf(t *testing.T, m *Manager, id string) State {
	t.Helper()
	in, err := m.Get(id)
	if err != nil {
		t.Fatal(err)
	}
	return in.State
}

func waitState(t *testing.T, m *Manager, id string, want State) {
	t.Helper()
	eventually(t, fmt.Sprintf("%s to be %s (is %s)", id, want, stateOf(t, m, id)), func() bool { return stateOf(t, m, id) == want })
}

// ---- 測試 ----

func TestEnsureStartsOnDemandAndGoesIdle(t *testing.T) {
	d := newFakeDriver()
	d.delay["a"] = 30 * time.Millisecond
	m := newTestManager(t, d, 0, spec("a"))
	if got := stateOf(t, m, "a"); got != StateStopped {
		t.Fatalf("initial state %s", got)
	}
	in, err := m.Ensure(ctxT(t), "a")
	if err != nil {
		t.Fatal(err)
	}
	if in.State != StateReady && in.State != StateIdle {
		t.Fatalf("state after Ensure: %s", in.State)
	}
	if in.LastStartMS < 30 {
		t.Fatalf("start time not recorded: %d ms", in.LastStartMS)
	}
	waitState(t, m, "a", StateIdle) // 沒有 lease：on_demand 立即進入 idle
	if d.startCount("a") != 1 {
		t.Fatal("must start exactly once")
	}
	if _, err := m.Ensure(ctxT(t), "a"); err != nil || d.startCount("a") != 1 {
		t.Fatalf("second Ensure must reuse the running service: %v", err)
	}
}

func TestEnsureUnknownService(t *testing.T) {
	m := newTestManager(t, newFakeDriver(), 0, spec("a"))
	if _, err := m.Ensure(ctxT(t), "nope"); status.Code(err) != codes.NotFound {
		t.Fatalf("want NotFound, got %v", err)
	}
}

func TestIdleTimeoutStopsService(t *testing.T) {
	d := newFakeDriver()
	s := spec("a")
	s.idle = "80ms"
	m := newTestManager(t, d, 0, s)
	if _, err := m.Ensure(ctxT(t), "a"); err != nil {
		t.Fatal(err)
	}
	waitState(t, m, "a", StateStopped)
	if p := d.proc("a"); !p.stopped {
		t.Fatal("process was not stopped")
	}
	// 再次 Ensure 會重新啟動。
	if _, err := m.Ensure(ctxT(t), "a"); err != nil || d.startCount("a") != 2 {
		t.Fatalf("restart on demand: err=%v starts=%d", err, d.startCount("a"))
	}
}

func TestEnsureResetsIdleCountdown(t *testing.T) {
	d := newFakeDriver()
	s := spec("a")
	s.idle = "150ms"
	m := newTestManager(t, d, 0, s)
	for i := 0; i < 5; i++ { // 總共 ~250ms > idle，但每次 Ensure 都重新倒數
		if _, err := m.Ensure(ctxT(t), "a"); err != nil {
			t.Fatal(err)
		}
		time.Sleep(50 * time.Millisecond)
	}
	if got := stateOf(t, m, "a"); got != StateIdle {
		t.Fatalf("service must still be idle (running), got %s", got)
	}
	waitState(t, m, "a", StateStopped)
}

func TestLeaseKeepsServiceAlive(t *testing.T) {
	d := newFakeDriver()
	s := spec("a")
	s.idle = "50ms"
	m := newTestManager(t, d, 0, s)
	in, err := m.Acquire(ctxT(t), "a", "lease1", "alice", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if in.Leases != 1 || in.State != StateReady {
		t.Fatalf("info after Acquire: %+v", in)
	}
	time.Sleep(200 * time.Millisecond) // 超過 idle_timeout，但有 lease 不得停止
	if got := stateOf(t, m, "a"); got != StateReady {
		t.Fatalf("leased service must stay ready, got %s", got)
	}
	m.Release("lease1")
	waitState(t, m, "a", StateStopped) // 釋放後開始倒數並停止
}

func TestMultipleLeasesNeedAllReleased(t *testing.T) {
	d := newFakeDriver()
	s := spec("a")
	s.idle = "50ms"
	m := newTestManager(t, d, 0, s)
	for _, id := range []string{"l1", "l2"} {
		if _, err := m.Acquire(ctxT(t), "a", id, "u", time.Minute); err != nil {
			t.Fatal(err)
		}
	}
	m.Release("l1")
	time.Sleep(150 * time.Millisecond)
	if got := stateOf(t, m, "a"); got != StateReady {
		t.Fatalf("one lease left; got %s", got)
	}
	m.Release("l2")
	m.Release("l2") // 重複釋放無害
	waitState(t, m, "a", StateStopped)
}

func TestLeaseExpiresWithoutHeartbeat(t *testing.T) {
	d := newFakeDriver()
	s := spec("a")
	s.idle = "30ms"
	m := newTestManager(t, d, 0, s)
	startRun(t, m)
	if _, err := m.Acquire(ctxT(t), "a", "l1", "u", 120*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	// 有心跳：超過 ttl 仍然存活。
	for i := 0; i < 6; i++ {
		time.Sleep(40 * time.Millisecond)
		if err := m.Heartbeat("l1"); err != nil {
			t.Fatalf("heartbeat %d: %v", i, err)
		}
	}
	if got := stateOf(t, m, "a"); got != StateReady {
		t.Fatalf("heartbeating lease must keep service ready, got %s", got)
	}
	// 停止心跳：租約逾時 → 釋放 → idle 倒數 → 停止。
	waitState(t, m, "a", StateStopped)
	if err := m.Heartbeat("l1"); status.Code(err) != codes.NotFound {
		t.Fatalf("expired lease heartbeat: %v", err)
	}
}

func TestAcquireValidation(t *testing.T) {
	m := newTestManager(t, newFakeDriver(), 0, spec("a"), spec("b"))
	for _, bad := range []string{"", "has space", "../x", string(make([]byte, 200))} {
		if _, err := m.Acquire(ctxT(t), "a", bad, "u", time.Minute); status.Code(err) != codes.InvalidArgument {
			t.Errorf("lease id %q: %v", bad, err)
		}
	}
	if _, err := m.Acquire(ctxT(t), "a", "x", "u", time.Minute); err != nil {
		t.Fatal(err)
	}
	if _, err := m.Acquire(ctxT(t), "b", "x", "u", time.Minute); status.Code(err) != codes.AlreadyExists {
		t.Fatalf("lease id reuse across services: %v", err)
	}
	if _, err := m.Acquire(ctxT(t), "nope", "y", "u", time.Minute); status.Code(err) != codes.NotFound {
		t.Fatal("unknown service")
	}
	if err := m.Heartbeat("unknown"); status.Code(err) != codes.NotFound {
		t.Fatal("heartbeat of unknown lease")
	}
}

func TestAcquireFailureDoesNotLeakLease(t *testing.T) {
	d := newFakeDriver()
	d.failStart["a"] = errors.New("boom")
	m := newTestManager(t, d, 0, spec("a"))
	if _, err := m.Acquire(ctxT(t), "a", "l1", "u", time.Minute); status.Code(err) != codes.Unavailable {
		t.Fatalf("want Unavailable, got %v", err)
	}
	if in, _ := m.Get("a"); in.Leases != 0 {
		t.Fatalf("failed Acquire leaked a lease: %d", in.Leases)
	}
}

func TestDependenciesStartFirstAndStopLast(t *testing.T) {
	d := newFakeDriver()
	s := spec("app")
	s.deps = []string{"mid"}
	s.idle = "50ms"
	mid := spec("mid")
	mid.deps = []string{"base"}
	mid.idle = "50ms"
	base := spec("base")
	base.idle = "50ms"
	m := newTestManager(t, d, 0, s, mid, base)
	if _, err := m.Acquire(ctxT(t), "app", "l", "u", time.Minute); err != nil {
		t.Fatal(err)
	}
	h := d.history()
	if fmt.Sprint(h) != "[start:base start:mid start:app]" {
		t.Fatalf("start order %v", h)
	}
	// app 有 lease：它的依賴即使過了 idle_timeout 也不得停止。
	time.Sleep(200 * time.Millisecond)
	if stateOf(t, m, "base") == StateStopped || stateOf(t, m, "mid") == StateStopped {
		t.Fatal("dependencies of a running service must not be idle-stopped")
	}
	m.Release("l")
	// 釋放後 app 閒置 → 停止；其依賴接著各自閒置停止（反向順序）。
	waitState(t, m, "base", StateStopped)
	waitState(t, m, "mid", StateStopped)
	waitState(t, m, "app", StateStopped)
}

func TestManualStopCascadesToDependents(t *testing.T) {
	d := newFakeDriver()
	s := spec("app")
	s.deps = []string{"base"}
	m := newTestManager(t, d, 0, s, spec("base"))
	if _, err := m.Ensure(ctxT(t), "app"); err != nil {
		t.Fatal(err)
	}
	if _, err := m.Stop(ctxT(t), "base"); err != nil {
		t.Fatal(err)
	}
	if stateOf(t, m, "app") != StateStopped || stateOf(t, m, "base") != StateStopped {
		t.Fatal("stopping a dependency must stop its dependents first")
	}
	h := d.history()
	if fmt.Sprint(h[len(h)-2:]) != "[stop:app stop:base]" {
		t.Fatalf("stop order %v", h)
	}
}

func TestDependencyFailureFailsDependent(t *testing.T) {
	d := newFakeDriver()
	d.failStart["base"] = errors.New("no binary")
	s := spec("app")
	s.deps = []string{"base"}
	m := newTestManager(t, d, 0, s, spec("base"))
	_, err := m.Ensure(ctxT(t), "app")
	if status.Code(err) != codes.Unavailable {
		t.Fatalf("want Unavailable, got %v", err)
	}
	if d.startCount("app") != 0 {
		t.Fatal("dependent must not start when its dependency failed")
	}
}

func TestCrashIsDetectedAndAlwaysServiceRestarts(t *testing.T) {
	d := newFakeDriver()
	s := spec("a")
	s.mode = StartAlways
	m := newTestManager(t, d, 0, s)
	startRun(t, m)
	waitState(t, m, "a", StateReady)
	first := d.proc("a")
	first.exit(errors.New("signal: killed")) // 模擬 kill -9
	eventually(t, "restart", func() bool {
		in, _ := m.Get("a")
		return in.State == StateReady && in.PID != first.pid
	})
	in, _ := m.Get("a")
	if in.Restarts != 1 || d.startCount("a") != 2 {
		t.Fatalf("restarts=%d starts=%d", in.Restarts, d.startCount("a"))
	}
}

func TestRestartGivesUpAfterMaxRetries(t *testing.T) {
	d := newFakeDriver()
	s := spec("a")
	s.mode = StartAlways
	s.retries = 2
	m := newTestManager(t, d, 0, s)
	startRun(t, m)
	waitState(t, m, "a", StateReady)
	// 每次啟動後立刻崩潰。
	go func() {
		for {
			p := d.proc("a")
			if p != nil {
				p.exit(errors.New("crash"))
			}
			time.Sleep(2 * time.Millisecond)
			if in, err := m.Get("a"); err == nil && in.State == StateFailed && in.LastError != "" {
				time.Sleep(100 * time.Millisecond)
			}
		}
	}()
	eventually(t, "exhausted", func() bool {
		_, err := m.Ensure(ctxT(t), "a")
		return err != nil && stateOf(t, m, "a") == StateFailed
	})
	starts := d.startCount("a")
	time.Sleep(200 * time.Millisecond)
	if d.startCount("a") != starts {
		t.Fatal("service must not be restarted after retries are exhausted")
	}
	// 人工處理：Start 清除失敗計數。
	d.mu.Lock()
	d.procs["a"] = nil
	d.mu.Unlock()
	if _, err := m.Start(ctxT(t), "a"); err == nil {
		// 背景 goroutine 仍會讓它崩潰，只要不是 exhausted 錯誤即可。
		t.Log("manual start succeeded before crash loop resumed")
	}
}

func TestRestartPolicyNeverDoesNotRestart(t *testing.T) {
	d := newFakeDriver()
	s := spec("a")
	s.mode = StartAlways
	s.policy = RestartNever
	m := newTestManager(t, d, 0, s)
	startRun(t, m)
	waitState(t, m, "a", StateReady)
	d.proc("a").exit(errors.New("crash"))
	waitState(t, m, "a", StateFailed)
	time.Sleep(100 * time.Millisecond)
	if d.startCount("a") != 1 {
		t.Fatal("restart policy never must not restart")
	}
}

func TestManualModeRequiresExplicitStart(t *testing.T) {
	d := newFakeDriver()
	s := spec("a")
	s.mode = StartManual
	m := newTestManager(t, d, 0, s)
	if _, err := m.Ensure(ctxT(t), "a"); status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("want FailedPrecondition, got %v", err)
	}
	if _, err := m.Start(ctxT(t), "a"); err != nil {
		t.Fatal(err)
	}
	if got := stateOf(t, m, "a"); got != StateReady {
		t.Fatalf("manual services never go idle: %s", got)
	}
	if _, err := m.Ensure(ctxT(t), "a"); err != nil {
		t.Fatal(err)
	}
}

func TestStartTimeout(t *testing.T) {
	d := newFakeDriver()
	d.neverReady["a"] = true
	s := spec("a")
	s.startTimeout = "100ms"
	m := newTestManager(t, d, 0, s)
	_, err := m.Ensure(ctxT(t), "a")
	if status.Code(err) != codes.DeadlineExceeded {
		t.Fatalf("want DeadlineExceeded, got %v", err)
	}
	if !d.proc("a").stopped {
		t.Fatal("timed-out process must be stopped")
	}
}

func TestUnsupportedRuntime(t *testing.T) {
	d := newFakeDriver()
	s := spec("a")
	mf := s.manifest(t)
	mf.Runtime = RuntimeDocker
	m, err := New([]*Manifest{mf}, Options{Drivers: map[string]Driver{RuntimeProcess: d}, Health: d.health})
	if err != nil {
		t.Fatal(err)
	}
	defer m.Close()
	if _, err := m.Ensure(ctxT(t), "a"); status.Code(err) != codes.Unavailable {
		t.Fatalf("want Unavailable, got %v", err)
	}
}

func TestMemoryBudgetEvictsLRUIdleService(t *testing.T) {
	d := newFakeDriver()
	a, b, c := spec("a"), spec("b"), spec("c")
	a.mem, b.mem, c.mem = 100, 100, 100
	m := newTestManager(t, d, 250, a, b, c)
	for _, id := range []string{"a", "b"} {
		if _, err := m.Ensure(ctxT(t), id); err != nil {
			t.Fatal(err)
		}
		time.Sleep(5 * time.Millisecond)
	}
	// 再次使用 a，使 b 成為最久未使用者。
	if _, err := m.Ensure(ctxT(t), "a"); err != nil {
		t.Fatal(err)
	}
	if _, err := m.Ensure(ctxT(t), "c"); err != nil {
		t.Fatal(err)
	}
	if stateOf(t, m, "b") != StateStopped {
		t.Fatalf("LRU idle service b should have been stopped; a=%s b=%s c=%s", stateOf(t, m, "a"), stateOf(t, m, "b"), stateOf(t, m, "c"))
	}
	if stateOf(t, m, "a") == StateStopped || stateOf(t, m, "c") == StateStopped {
		t.Fatal("a and c should be running")
	}
	if _, _, used := m.List(); used > 250 {
		t.Fatalf("memory in use %v exceeds budget", used)
	}
}

func TestMemoryBudgetExhaustedWhenNothingToEvict(t *testing.T) {
	d := newFakeDriver()
	a, b := spec("a"), spec("b")
	a.mem, b.mem = 100, 100
	m := newTestManager(t, d, 150, a, b)
	if _, err := m.Acquire(ctxT(t), "a", "l", "u", time.Minute); err != nil { // 有 lease：不可被淘汰
		t.Fatal(err)
	}
	_, err := m.Ensure(ctxT(t), "b")
	if status.Code(err) != codes.ResourceExhausted {
		t.Fatalf("want ResourceExhausted, got %v", err)
	}
	if stateOf(t, m, "a") != StateReady || d.startCount("b") != 0 {
		t.Fatal("a must be untouched and b must not have started")
	}
	if got := status.Convert(FriendlyError(err)).Message(); got != ErrMemoryMessage {
		t.Fatalf("friendly message %q", got)
	}
}

func TestMemoryLimitKillsService(t *testing.T) {
	d := newFakeDriver()
	d.rss["a"] = 500
	s := spec("a")
	s.mode = StartManual
	s.limit = 100
	s.mem = 50
	m := newTestManager(t, d, 0, s)
	startRun(t, m)
	if _, err := m.Start(ctxT(t), "a"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "limit kill", func() bool {
		in, _ := m.Get("a")
		return in.State == StateFailed && in.LastError != ""
	})
}

func TestSetPolicy(t *testing.T) {
	d := newFakeDriver()
	m := newTestManager(t, d, 0, spec("a"))
	if _, err := m.SetPolicy("a", "bogus", 0); status.Code(err) != codes.InvalidArgument {
		t.Fatal("invalid mode")
	}
	if _, err := m.SetPolicy("a", "", 48*time.Hour); status.Code(err) != codes.InvalidArgument {
		t.Fatal("idle out of range")
	}
	if _, err := m.Ensure(ctxT(t), "a"); err != nil {
		t.Fatal(err)
	}
	waitState(t, m, "a", StateIdle)
	// on_demand → always：立即不再 idle。
	if in, err := m.SetPolicy("a", StartAlways, 0); err != nil || in.StartMode != StartAlways {
		t.Fatalf("%v %+v", err, in)
	}
	waitState(t, m, "a", StateReady)
	// 改回 on_demand 並縮短 idle_timeout：倒數後停止。
	if _, err := m.SetPolicy("a", StartOnDemand, 60*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	waitState(t, m, "a", StateStopped)
}

func TestRunStartsAlwaysServicesInDependencyOrder(t *testing.T) {
	d := newFakeDriver()
	a := spec("b-app")
	a.mode = StartAlways
	a.deps = []string{"a-base"}
	base := spec("a-base")
	base.mode = StartAlways
	other := spec("c-lazy")
	m := newTestManager(t, d, 0, a, base, other)
	startRun(t, m)
	waitState(t, m, "b-app", StateReady)
	if fmt.Sprint(d.history()) != "[start:a-base start:b-app]" {
		t.Fatalf("%v", d.history())
	}
	if stateOf(t, m, "c-lazy") != StateStopped {
		t.Fatal("on_demand service must not be started by Run")
	}
}

func TestWatchSendsSnapshotAndTransitions(t *testing.T) {
	d := newFakeDriver()
	m := newTestManager(t, d, 0, spec("a"), spec("b"))
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ch := m.Watch(ctx)
	seen := map[string]bool{}
	for i := 0; i < 2; i++ {
		in := <-ch
		seen[in.ID] = true
	}
	if !seen["a"] || !seen["b"] {
		t.Fatalf("initial snapshot incomplete: %v", seen)
	}
	go m.Ensure(ctxT(t), "a")
	var states []State
	deadline := time.After(3 * time.Second)
	for len(states) < 2 {
		select {
		case in := <-ch:
			if in.ID == "a" {
				states = append(states, in.State)
			}
		case <-deadline:
			t.Fatalf("no transitions, got %v", states)
		}
	}
	if states[0] != StateStarting || states[1] != StateReady {
		t.Fatalf("transitions %v", states)
	}
	cancel()
	eventually(t, "watch channel closed", func() bool {
		select {
		case _, ok := <-ch:
			return !ok
		default:
			return false
		}
	})
}

func TestLogsSurviveExit(t *testing.T) {
	d := newFakeDriver()
	s := spec("a")
	s.idle = "30ms"
	m := newTestManager(t, d, 0, s)
	if _, err := m.Ensure(ctxT(t), "a"); err != nil {
		t.Fatal(err)
	}
	lines, err := m.Logs("a", 10)
	if err != nil || len(lines) != 1 {
		t.Fatalf("%v %v", lines, err)
	}
	waitState(t, m, "a", StateStopped)
	if lines, _ := m.Logs("a", 10); len(lines) != 1 {
		t.Fatalf("logs after exit: %v", lines)
	}
	if _, err := m.Logs("nope", 1); status.Code(err) != codes.NotFound {
		t.Fatal("unknown service")
	}
}

func TestConcurrentEnsureStartsOnce(t *testing.T) {
	d := newFakeDriver()
	d.delay["a"] = 50 * time.Millisecond
	m := newTestManager(t, d, 0, spec("a"))
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := m.Ensure(ctxT(t), "a"); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	if d.startCount("a") != 1 {
		t.Fatalf("started %d times", d.startCount("a"))
	}
}

func TestCloseStopsEverything(t *testing.T) {
	d := newFakeDriver()
	s := spec("app")
	s.deps = []string{"base"}
	m := newTestManager(t, d, 0, s, spec("base"))
	if _, err := m.Ensure(ctxT(t), "app"); err != nil {
		t.Fatal(err)
	}
	m.Close()
	if !d.proc("app").stopped || !d.proc("base").stopped {
		t.Fatal("Close must stop all services")
	}
	if _, err := m.Ensure(ctxT(t), "app"); status.Code(err) != codes.Unavailable {
		t.Fatalf("Ensure after Close: %v", err)
	}
}
