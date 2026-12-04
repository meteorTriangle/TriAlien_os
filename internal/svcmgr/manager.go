package svcmgr

import (
	"context"
	"fmt"
	"log/slog"
	"regexp"
	"sort"
	"sync"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// State 是服務狀態：stopped → starting → ready ⇄ idle → stopping → stopped；失敗進 failed。
type State string

const (
	StateStopped  State = "stopped"
	StateStarting State = "starting"
	StateReady    State = "ready"
	StateIdle     State = "idle"
	StateStopping State = "stopping"
	StateFailed   State = "failed"
)

// Lease 常數。
const (
	DefaultLeaseTTL = 30 * time.Second
	MaxLeaseTTL     = 10 * time.Minute
	maxLeases       = 4096
	maxIdleTimeout  = 24 * time.Hour
)

var leaseIDRe = regexp.MustCompile(`^[A-Za-z0-9._:@-]{1,128}$`)

// Info 是服務的唯讀快照。
type Info struct {
	ID            string
	DisplayName   string
	Runtime       string
	StartMode     string
	State         State
	PID           int
	MemoryMBEst   int
	MemoryMBUsed  float64
	CPUPercent    float64
	Leases        int
	Restarts      int
	LastError     string
	IdleTimeout   time.Duration
	UsedByApps    []string
	DependsOn     []string
	Socket        string
	StateSince    time.Time
	LastStartMS   int64
	IdleStopInSec int
}

// Options 設定 Manager。零值欄位使用預設。
type Options struct {
	Drivers        map[string]Driver // 依 runtime；預設只有 process
	Health         HealthChecker
	ConfigPath     string
	MemoryBudgetMB int           // 0 表示不限制
	StopGrace      time.Duration // SIGTERM 後等待多久才 SIGKILL（預設 5s）
	PollInterval   time.Duration // 啟動期間健康檢查間隔（預設 100ms）
	SampleInterval time.Duration // 資源取樣間隔（預設 2s）
	ReapInterval   time.Duration // lease 逾時掃描間隔（預設 1s）
	StableAfter    time.Duration // 連續執行多久後，失敗計數歸零（預設 30s）
	PolicyFile     string        // SetPolicy 覆寫的保存位置（JSON）；空字串表示不保存
	Logger         *slog.Logger
}

type lease struct {
	id      string
	service string
	owner   string
	ttl     time.Duration
	expires time.Time
}

type service struct {
	id     string
	m      Manifest       // 有效設定（SetPolicy 可修改）
	policy policyOverride // 管理員的覆寫（保存於 PolicyFile）

	deps       []*service
	dependents []*service

	state    State
	since    time.Time
	changed  chan struct{}
	proc     Process
	gen      uint64 // 每次啟動嘗試遞增
	attempts uint64 // 累計啟動嘗試（供 Ensure 等待者判斷「我的嘗試是否失敗」）

	leases map[string]struct{}

	failures     int
	exhausted    bool
	retryPending bool
	retryTimer   *time.Timer
	retryGen     uint64
	manualStop   bool
	intentional  bool
	failReason   string
	failCode     codes.Code
	lastErr      string
	lastCode     codes.Code
	restarts     int
	startedAt    time.Time
	readyAt      time.Time
	lastStartMS  int64
	lastLogs     []string

	idleTimer    *time.Timer
	idleGen      uint64
	idleDeadline time.Time
	lastUsed     time.Time

	rssMB, cpu float64
}

// Manager 管理一組服務的生命週期。
type Manager struct {
	opts    Options
	logger  *slog.Logger
	drivers map[string]Driver
	health  HealthChecker

	mu       sync.Mutex
	svcs     map[string]*service
	order    []*service // 依賴在前
	leases   map[string]*lease
	watchers map[chan Info]struct{}
	closed   bool

	ctx    context.Context
	cancel context.CancelFunc
	wg     sync.WaitGroup
}

// New 建立 Manager。ms 必須已通過 ValidateSet。
func New(ms []*Manifest, opts Options) (*Manager, error) {
	if err := ValidateSet(ms); err != nil {
		return nil, err
	}
	if opts.Drivers == nil {
		opts.Drivers = map[string]Driver{RuntimeProcess: ProcessDriver{}}
	}
	if opts.Health == nil {
		opts.Health = DefaultHealth
	}
	if opts.StopGrace <= 0 {
		opts.StopGrace = 5 * time.Second
	}
	if opts.PollInterval <= 0 {
		opts.PollInterval = 100 * time.Millisecond
	}
	if opts.SampleInterval <= 0 {
		opts.SampleInterval = 2 * time.Second
	}
	if opts.ReapInterval <= 0 {
		opts.ReapInterval = time.Second
	}
	if opts.StableAfter <= 0 {
		opts.StableAfter = 30 * time.Second
	}
	if opts.Logger == nil {
		opts.Logger = slog.New(slog.DiscardHandler)
	}
	ctx, cancel := context.WithCancel(context.Background())
	m := &Manager{
		opts: opts, logger: opts.Logger, drivers: opts.Drivers, health: opts.Health,
		svcs: map[string]*service{}, leases: map[string]*lease{}, watchers: map[chan Info]struct{}{},
		ctx: ctx, cancel: cancel,
	}
	now := time.Now()
	for _, mf := range ms {
		cp := *mf
		m.svcs[mf.ID] = &service{
			id: mf.ID, m: cp, state: StateStopped, since: now, changed: make(chan struct{}),
			leases: map[string]struct{}{},
		}
	}
	ordered, err := TopoOrder(ms)
	if err != nil {
		cancel()
		return nil, err
	}
	for _, mf := range ordered {
		s := m.svcs[mf.ID]
		for _, d := range mf.DependsOn {
			ds := m.svcs[d]
			s.deps = append(s.deps, ds)
			ds.dependents = append(ds.dependents, s)
		}
		m.order = append(m.order, s)
	}
	if err := m.loadPolicies(); err != nil {
		cancel()
		return nil, err
	}
	return m, nil
}

// Run 啟動 start_mode 為 always 的服務（依賴順序），並執行背景工作（lease 逾時、資源取樣），直到 ctx 結束。
func (m *Manager) Run(ctx context.Context) {
	m.wg.Add(2)
	go m.reapLoop()
	go m.sampleLoop()
	for _, s := range m.order {
		m.mu.Lock()
		always := s.m.StartMode == StartAlways
		m.mu.Unlock()
		if !always {
			continue
		}
		if _, err := m.ensure(ctx, s, false); err != nil {
			m.logger.Warn("always service did not start", "service", s.id, "err", err)
		}
	}
	<-ctx.Done()
}

// Close 依反向依賴順序停止所有服務並結束背景工作。
func (m *Manager) Close() {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return
	}
	m.closed = true
	m.cancel()
	for _, s := range m.order {
		m.stopTimersLocked(s)
		s.manualStop = true
	}
	m.mu.Unlock()
	// 反向依賴順序：被依賴者最後停止。
	for i := len(m.order) - 1; i >= 0; i-- {
		s := m.order[i]
		m.mu.Lock()
		m.beginStopLocked(s)
		m.mu.Unlock()
		_ = m.waitState(context.Background(), s, StateStopped, StateFailed)
	}
	m.wg.Wait()
	m.mu.Lock()
	for ch := range m.watchers {
		close(ch)
	}
	m.watchers = map[chan Info]struct{}{}
	m.mu.Unlock()
}

// ---- 查詢 ----

func (m *Manager) service(id string) (*service, error) {
	s := m.svcs[id]
	if s == nil {
		return nil, status.Errorf(codes.NotFound, "unknown service %q", id)
	}
	return s, nil
}

func (m *Manager) infoLocked(s *service) Info {
	in := Info{
		ID: s.id, DisplayName: s.m.DisplayName, Runtime: s.m.Runtime, StartMode: s.m.StartMode,
		State: s.state, MemoryMBEst: s.m.MemoryMB, MemoryMBUsed: s.rssMB, CPUPercent: s.cpu,
		Leases: len(s.leases), Restarts: s.restarts, LastError: s.lastErr, IdleTimeout: s.m.IdleTimeout.D(),
		UsedByApps: append([]string(nil), s.m.UsedByApps...), DependsOn: append([]string(nil), s.m.DependsOn...),
		Socket: s.m.Socket, StateSince: s.since, LastStartMS: s.lastStartMS,
	}
	if s.proc != nil {
		in.PID = s.proc.PID()
	}
	if s.state == StateIdle && !s.idleDeadline.IsZero() {
		in.IdleStopInSec = max(0, int(time.Until(s.idleDeadline).Round(time.Second)/time.Second))
	}
	return in
}

// Get 回傳單一服務快照。
func (m *Manager) Get(id string) (Info, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	s, err := m.service(id)
	if err != nil {
		return Info{}, err
	}
	return m.infoLocked(s), nil
}

// List 回傳所有服務（依 id 排序）、記憶體預算與目前預估用量。
func (m *Manager) List() (infos []Info, budgetMB int, usedMB float64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, s := range m.svcs {
		infos = append(infos, m.infoLocked(s))
	}
	sort.Slice(infos, func(i, j int) bool { return infos[i].ID < infos[j].ID })
	return infos, m.opts.MemoryBudgetMB, m.usedMBLocked()
}

// Logs 回傳服務最近的輸出行；行程已結束時回傳結束前保存的最後日誌。
func (m *Manager) Logs(id string, n int) ([]string, error) {
	m.mu.Lock()
	s, err := m.service(id)
	if err != nil {
		m.mu.Unlock()
		return nil, err
	}
	p, last := s.proc, s.lastLogs
	m.mu.Unlock()
	if p != nil {
		return p.Logs(n), nil
	}
	if n > 0 && n < len(last) {
		last = last[len(last)-n:]
	}
	return last, nil
}

// Watch 先送出所有服務目前的狀態，之後每次變動推送一次。ctx 結束時通道關閉。
func (m *Manager) Watch(ctx context.Context) <-chan Info {
	ch := make(chan Info, 256)
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		close(ch)
		return ch
	}
	m.watchers[ch] = struct{}{}
	for _, s := range m.order {
		ch <- m.infoLocked(s)
	}
	m.mu.Unlock()
	go func() {
		<-ctx.Done()
		m.mu.Lock()
		if _, ok := m.watchers[ch]; ok {
			delete(m.watchers, ch)
			close(ch)
		}
		m.mu.Unlock()
	}()
	return ch
}

func (m *Manager) notifyLocked(s *service) {
	in := m.infoLocked(s)
	for ch := range m.watchers {
		select {
		case ch <- in:
		default: // 慢速訂閱者丟棄，不阻塞狀態機
		}
	}
}

func (m *Manager) setStateLocked(s *service, st State) {
	if s.state != st {
		m.logger.Info("service state", "service", s.id, "from", string(s.state), "to", string(st))
	}
	s.state = st
	s.since = time.Now()
	close(s.changed)
	s.changed = make(chan struct{})
	m.notifyLocked(s)
}

// waitState 等到服務進入指定狀態之一，或 ctx 結束。
func (m *Manager) waitState(ctx context.Context, s *service, want ...State) error {
	for {
		m.mu.Lock()
		for _, w := range want {
			if s.state == w {
				m.mu.Unlock()
				return nil
			}
		}
		ch := s.changed
		m.mu.Unlock()
		select {
		case <-ch:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}

// ---- 使用中判斷與閒置倒數 ----

func running(st State) bool {
	return st == StateStarting || st == StateReady || st == StateIdle
}

func (m *Manager) inUseLocked(s *service) bool {
	if len(s.leases) > 0 {
		return true
	}
	for _, d := range s.dependents {
		if running(d.state) {
			return true
		}
	}
	return false
}

func (m *Manager) stopTimersLocked(s *service) {
	if s.idleTimer != nil {
		s.idleTimer.Stop()
		s.idleTimer = nil
	}
	s.idleGen++
	s.idleDeadline = time.Time{}
	if s.retryTimer != nil {
		s.retryTimer.Stop()
		s.retryTimer = nil
	}
	s.retryPending = false
	s.retryGen++
}

// reconcileLocked 依使用狀況在 ready 與 idle 之間切換，並維護閒置倒數。
func (m *Manager) reconcileLocked(s *service) {
	if s.state != StateReady && s.state != StateIdle {
		return
	}
	if s.m.StartMode != StartOnDemand || m.inUseLocked(s) {
		if s.idleTimer != nil {
			s.idleTimer.Stop()
			s.idleTimer = nil
			s.idleGen++
			s.idleDeadline = time.Time{}
		}
		if s.state == StateIdle {
			m.setStateLocked(s, StateReady)
		}
		return
	}
	if s.state == StateReady {
		m.setStateLocked(s, StateIdle)
	}
	if s.idleTimer == nil {
		m.armIdleLocked(s)
	}
}

func (m *Manager) armIdleLocked(s *service) {
	if s.idleTimer != nil {
		s.idleTimer.Stop()
	}
	s.idleGen++
	gen := s.idleGen
	d := s.m.IdleTimeout.D()
	s.idleDeadline = time.Now().Add(d)
	s.idleTimer = time.AfterFunc(d, func() { m.idleExpired(s, gen) })
}

func (m *Manager) idleExpired(s *service, gen uint64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed || gen != s.idleGen || s.state != StateIdle {
		return
	}
	if m.inUseLocked(s) {
		m.reconcileLocked(s)
		return
	}
	m.logger.Info("idle timeout; stopping service", "service", s.id)
	m.beginStopLocked(s)
}

func (m *Manager) touchLocked(s *service) {
	s.lastUsed = time.Now()
	if s.state == StateIdle {
		m.armIdleLocked(s)
		m.notifyLocked(s)
	}
}

// ---- 記憶體預算 ----

func (m *Manager) memLocked(s *service) float64 {
	if s.m.Runtime == RuntimeRemote {
		return 0 // 不在本機執行
	}
	return max(float64(s.m.MemoryMB), s.rssMB)
}

func (m *Manager) usedMBLocked() float64 {
	var sum float64
	for _, s := range m.svcs {
		if s.state == StateStarting || s.state == StateReady || s.state == StateIdle || s.state == StateStopping {
			sum += m.memLocked(s)
		}
	}
	return sum
}

// reserveLocked 檢查預算。不足時依 LRU 選出閒置的 on_demand 服務並開始停止，回傳這些服務供呼叫端等待；
// 仍無法滿足則回傳 ResourceExhausted。
func (m *Manager) reserveLocked(s *service) ([]*service, error) {
	budget := float64(m.opts.MemoryBudgetMB)
	need := m.memLocked(s)
	if budget <= 0 || m.usedMBLocked()+need <= budget {
		return nil, nil
	}
	protected := map[*service]bool{s: true}
	var protect func(x *service)
	protect = func(x *service) {
		for _, d := range x.deps {
			protected[d] = true
			protect(d)
		}
	}
	protect(s)
	var cands []*service
	for _, c := range m.svcs {
		if c.state == StateIdle && c.m.StartMode == StartOnDemand && !m.inUseLocked(c) && !protected[c] {
			cands = append(cands, c)
		}
	}
	sort.Slice(cands, func(i, j int) bool { return cands[i].lastUsed.Before(cands[j].lastUsed) })
	used := m.usedMBLocked()
	var victims []*service
	for _, c := range cands {
		if used+need <= budget {
			break
		}
		victims = append(victims, c)
		used -= m.memLocked(c)
	}
	if used+need > budget {
		return nil, status.Errorf(codes.ResourceExhausted, "not enough memory to start %s (budget %d MB)", s.id, m.opts.MemoryBudgetMB)
	}
	for _, v := range victims {
		m.logger.Info("memory budget: stopping idle service", "service", v.id, "for", s.id)
		m.beginStopLocked(v)
	}
	return victims, nil
}

// ---- Ensure / Start / Stop ----

// Ensure 確保服務（與其依賴）為執行狀態並等到 ready。
func (m *Manager) Ensure(ctx context.Context, id string) (Info, error) {
	s, err := m.service(id)
	if err != nil {
		return Info{}, err
	}
	return m.ensure(ctx, s, false)
}

// Start 手動啟動：會清除 failed／manual 限制與失敗計數。
func (m *Manager) Start(ctx context.Context, id string) (Info, error) {
	s, err := m.service(id)
	if err != nil {
		return Info{}, err
	}
	return m.ensure(ctx, s, true)
}

func (m *Manager) ensure(ctx context.Context, s *service, force bool) (Info, error) {
	for _, d := range s.deps {
		if _, err := m.ensure(ctx, d, force); err != nil {
			return Info{}, status.Errorf(status.Code(err), "dependency %s: %s", d.id, status.Convert(err).Message())
		}
	}
	m.mu.Lock()
	if force {
		s.exhausted = false
		s.failures = 0
		s.manualStop = false
	}
	entry := s.attempts
	m.mu.Unlock()
	for {
		m.mu.Lock()
		if m.closed {
			m.mu.Unlock()
			return Info{}, status.Error(codes.Unavailable, "service manager is shutting down")
		}
		var wait []*service
		switch s.state {
		case StateReady, StateIdle:
			m.touchLocked(s)
			in := m.infoLocked(s)
			m.mu.Unlock()
			return in, nil
		case StateFailed:
			if s.exhausted {
				err := status.Errorf(codes.Unavailable, "service %s failed: %s", s.id, s.lastErr)
				m.mu.Unlock()
				return Info{}, err
			}
			if s.attempts > entry {
				err := status.Errorf(failCodeOr(s.lastCode), "service %s failed to start: %s", s.id, s.lastErr)
				m.mu.Unlock()
				return Info{}, err
			}
			if !s.retryPending {
				var err error
				if wait, err = m.beginLocked(s); err != nil {
					m.mu.Unlock()
					return Info{}, err
				}
			}
		case StateStopped:
			if s.m.StartMode == StartManual && !force {
				m.mu.Unlock()
				return Info{}, status.Errorf(codes.FailedPrecondition, "service %s is manual and not running", s.id)
			}
			var err error
			if wait, err = m.beginLocked(s); err != nil {
				m.mu.Unlock()
				return Info{}, err
			}
		}
		ch := s.changed
		m.mu.Unlock()
		if len(wait) > 0 { // 等待被 LRU 淘汰的服務停止，之後重新評估
			for _, v := range wait {
				if err := m.waitState(ctx, v, StateStopped, StateFailed); err != nil {
					return Info{}, err
				}
			}
			continue
		}
		select {
		case <-ch:
		case <-ctx.Done():
			return Info{}, status.FromContextError(ctx.Err()).Err()
		}
	}
}

func failCodeOr(c codes.Code) codes.Code {
	if c == codes.OK {
		return codes.Unavailable
	}
	return c
}

// beginLocked 檢查預算後開始啟動；若需先淘汰其他服務，回傳它們供呼叫端等待（此時尚未開始啟動）。
func (m *Manager) beginLocked(s *service) ([]*service, error) {
	victims, err := m.reserveLocked(s)
	if err != nil {
		return nil, err
	}
	if len(victims) > 0 {
		return victims, nil
	}
	m.beginStartLocked(s)
	return nil, nil
}

func (m *Manager) beginStartLocked(s *service) {
	if s.retryTimer != nil {
		s.retryTimer.Stop()
		s.retryTimer = nil
	}
	s.retryPending = false
	s.retryGen++
	s.gen++
	s.attempts++
	s.manualStop = false
	s.intentional = false
	s.failReason, s.failCode = "", codes.OK
	s.startedAt = time.Now()
	s.lastUsed = s.startedAt
	m.setStateLocked(s, StateStarting)
	gen := s.gen
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		m.startRun(s, gen)
	}()
}

func (m *Manager) startRun(s *service, gen uint64) {
	m.mu.Lock()
	mf := s.m
	drv := m.drivers[mf.Runtime]
	m.mu.Unlock()
	if drv == nil {
		m.failStart(s, gen, fmt.Sprintf("%v: %s", ErrUnsupportedRuntime, mf.Runtime), codes.Unavailable)
		return
	}
	proc, err := drv.Start(m.ctx, &mf, StartEnv{ConfigPath: m.opts.ConfigPath})
	m.mu.Lock()
	if gen != s.gen {
		m.mu.Unlock()
		if proc != nil {
			proc.Stop(m.opts.StopGrace)
		}
		return
	}
	if err != nil {
		m.mu.Unlock()
		m.failStart(s, gen, err.Error(), codes.Unavailable)
		return
	}
	s.proc = proc
	stopNow := s.intentional || m.closed
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		m.watch(s, proc)
	}()
	m.mu.Unlock()
	if stopNow {
		proc.Stop(m.opts.StopGrace)
		return
	}

	deadline := time.NewTimer(mf.StartTimeout.D())
	defer deadline.Stop()
	tick := time.NewTicker(m.opts.PollInterval)
	defer tick.Stop()
	for {
		select {
		case <-proc.Done():
			return // watch 負責處理提前結束
		case <-m.ctx.Done():
			return
		case <-deadline.C:
			m.mu.Lock()
			if gen == s.gen && s.state == StateStarting {
				s.failReason, s.failCode = fmt.Sprintf("start timeout after %s", mf.StartTimeout.D()), codes.DeadlineExceeded
				m.wg.Add(1)
				go func() { defer m.wg.Done(); proc.Stop(m.opts.StopGrace) }()
			}
			m.mu.Unlock()
			return
		case <-tick.C:
			hctx, cancel := context.WithTimeout(m.ctx, 2*time.Second)
			err := m.health(hctx, &mf)
			cancel()
			if err != nil {
				continue
			}
			m.mu.Lock()
			if gen == s.gen && s.state == StateStarting {
				now := time.Now()
				s.readyAt = now
				s.lastStartMS = now.Sub(s.startedAt).Milliseconds()
				m.setStateLocked(s, StateReady)
				m.reconcileLocked(s)
			}
			m.mu.Unlock()
			return
		}
	}
}

func (m *Manager) failStart(s *service, gen uint64, msg string, code codes.Code) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if gen != s.gen {
		return
	}
	if s.intentional {
		s.intentional = false
		m.setStateLocked(s, StateStopped)
		return
	}
	m.handleFailureLocked(s, msg, code)
}

// watch 等待行程結束並收尾：主動停止 → stopped；非預期結束 → 依重啟策略處理。
func (m *Manager) watch(s *service, p Process) {
	<-p.Done()
	m.mu.Lock()
	defer m.mu.Unlock()
	if s.proc != p {
		return
	}
	s.proc = nil
	s.rssMB, s.cpu = 0, 0
	s.lastLogs = p.Logs(logRingLines)
	exit := p.ExitErr()
	if s.intentional {
		s.intentional = false
		s.failReason, s.failCode = "", codes.OK
		m.stopTimersLocked(s)
		m.setStateLocked(s, StateStopped)
		m.afterStopLocked(s)
		return
	}
	msg, code := s.failReason, s.failCode
	if msg == "" {
		msg, code = "exited unexpectedly", codes.Unavailable
		if exit != nil {
			msg = "exited: " + exit.Error()
		} else if s.m.Restart.Policy != RestartAlways {
			// 乾淨結束且策略不要求重啟：視為停止。
			m.stopTimersLocked(s)
			m.setStateLocked(s, StateStopped)
			m.afterStopLocked(s)
			return
		}
	}
	s.failReason, s.failCode = "", codes.OK
	m.handleFailureLocked(s, msg, code)
	m.afterStopLocked(s)
}

// afterStopLocked 讓被依賴的服務重新評估是否可以開始閒置倒數。
func (m *Manager) afterStopLocked(s *service) {
	for _, d := range s.deps {
		m.reconcileLocked(d)
	}
}

func (m *Manager) wantedLocked(s *service) bool {
	switch s.m.StartMode {
	case StartAlways:
		return true
	case StartOnDemand:
		return m.inUseLocked(s)
	}
	return false
}

func (m *Manager) handleFailureLocked(s *service, msg string, code codes.Code) {
	now := time.Now()
	if !s.readyAt.IsZero() && now.Sub(s.readyAt) >= m.opts.StableAfter {
		s.failures = 0
	}
	s.readyAt = time.Time{}
	s.failures++
	s.lastErr, s.lastCode = msg, code
	m.stopTimersLocked(s)
	m.logger.Warn("service failed", "service", s.id, "err", msg, "failures", s.failures)
	m.setStateLocked(s, StateFailed)
	if m.closed || s.manualStop || s.m.Restart.Policy == RestartNever || !m.wantedLocked(s) {
		return
	}
	if s.failures > s.m.MaxRetries {
		s.exhausted = true
		m.notifyLocked(s)
		return
	}
	delay := s.m.BackoffMin
	for i := 1; i < s.failures && delay < s.m.BackoffMax; i++ {
		delay *= 2
	}
	delay = min(delay, s.m.BackoffMax)
	s.retryPending = true
	s.retryGen++
	gen := s.retryGen
	s.retryTimer = time.AfterFunc(delay, func() { m.retry(s, gen) })
}

func (m *Manager) retry(s *service, gen uint64) {
	m.mu.Lock()
	if m.closed || gen != s.retryGen || !s.retryPending || s.state != StateFailed {
		m.mu.Unlock()
		return
	}
	s.retryPending = false
	if !m.wantedLocked(s) {
		m.mu.Unlock()
		return
	}
	s.restarts++
	m.wg.Add(1)
	m.mu.Unlock()
	go func() {
		defer m.wg.Done()
		// 重試走完整的 Ensure 流程（依賴、預算）；錯誤只記錄。
		if _, err := m.ensure(m.ctx, s, false); err != nil && m.ctx.Err() == nil {
			m.logger.Warn("restart attempt failed", "service", s.id, "err", err)
		}
	}()
}

// beginStopLocked 開始停止服務（非阻塞）。進入 stopping 後由 watch 完成收尾。
func (m *Manager) beginStopLocked(s *service) {
	switch s.state {
	case StateStopped, StateStopping:
		return
	case StateFailed:
		m.stopTimersLocked(s)
		m.setStateLocked(s, StateStopped)
		m.afterStopLocked(s)
		return
	}
	s.intentional = true
	m.stopTimersLocked(s)
	m.setStateLocked(s, StateStopping)
	p := s.proc
	if p == nil {
		return // startRun 取得行程後會看到 intentional 並立刻停止
	}
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		p.Stop(m.opts.StopGrace)
	}()
}

// dependentsClosure 回傳 s 的所有（傳遞）依賴者，「最後被依賴」者在前，以便先停止。
func (m *Manager) dependentsClosure(s *service) []*service {
	seen := map[*service]bool{}
	var out []*service
	var visit func(x *service)
	visit = func(x *service) {
		for _, d := range x.dependents {
			if !seen[d] {
				seen[d] = true
				visit(d)
				out = append(out, d)
			}
		}
	}
	visit(s)
	return out
}

// Stop 手動停止服務：先停止所有依賴它且執行中的服務（反向順序），再停止自己；停止後不會自動重啟。
func (m *Manager) Stop(ctx context.Context, id string) (Info, error) {
	s, err := m.service(id)
	if err != nil {
		return Info{}, err
	}
	m.mu.Lock()
	chain := append(m.dependentsClosure(s), s)
	m.mu.Unlock()
	// 依序停止並等待：依賴者完全停止後，才停止被依賴者。
	for _, x := range chain {
		m.mu.Lock()
		x.manualStop = true
		m.beginStopLocked(x)
		m.mu.Unlock()
		if err := m.waitState(ctx, x, StateStopped, StateFailed); err != nil {
			return Info{}, status.FromContextError(err).Err()
		}
	}
	return m.Get(id)
}

// Restart 重新啟動單一服務（不連動依賴者）。
func (m *Manager) Restart(ctx context.Context, id string) (Info, error) {
	s, err := m.service(id)
	if err != nil {
		return Info{}, err
	}
	m.mu.Lock()
	s.manualStop = true
	m.beginStopLocked(s)
	m.mu.Unlock()
	if err := m.waitState(ctx, s, StateStopped, StateFailed); err != nil {
		return Info{}, status.FromContextError(err).Err()
	}
	return m.ensure(ctx, s, true)
}

// SetPolicy 修改 start_mode／idle_timeout（空字串／0 表示不變）。
func (m *Manager) SetPolicy(id, startMode string, idle time.Duration) (Info, error) {
	switch startMode {
	case "", StartAlways, StartOnDemand, StartManual:
	default:
		return Info{}, status.Error(codes.InvalidArgument, "start_mode must be always, on_demand or manual")
	}
	if idle < 0 || idle > maxIdleTimeout {
		return Info{}, status.Error(codes.InvalidArgument, "idle_timeout out of range")
	}
	s, err := m.service(id)
	if err != nil {
		return Info{}, err
	}
	m.mu.Lock()
	if startMode != "" {
		s.m.StartMode = startMode
		s.policy.StartMode = startMode
	}
	if idle > 0 {
		s.m.IdleTimeout = Duration(idle)
		s.policy.IdleTimeout = idle.String()
	}
	if err := m.savePoliciesLocked(); err != nil {
		m.logger.Error("save service policy", "err", err) // 設定已生效，只是重啟後不會保留
	}
	m.reconcileLocked(s)
	if s.state == StateIdle && idle > 0 {
		m.armIdleLocked(s)
	}
	in := m.infoLocked(s)
	startAlways := s.m.StartMode == StartAlways && s.state == StateStopped
	m.notifyLocked(s)
	m.mu.Unlock()
	if startAlways {
		m.wg.Add(1)
		go func() {
			defer m.wg.Done()
			_, _ = m.ensure(m.ctx, s, false)
		}()
	}
	return in, nil
}

// ---- Lease ----

func clampTTL(ttl time.Duration) time.Duration {
	switch {
	case ttl <= 0:
		return DefaultLeaseTTL
	case ttl > MaxLeaseTTL:
		return MaxLeaseTTL
	}
	return ttl
}

// Acquire 建立或更新租約，並確保服務 ready。啟動失敗時不保留新建立的租約。
func (m *Manager) Acquire(ctx context.Context, svcID, leaseID, owner string, ttl time.Duration) (Info, error) {
	if !leaseIDRe.MatchString(leaseID) {
		return Info{}, status.Error(codes.InvalidArgument, "invalid lease id")
	}
	if len(owner) > 128 {
		return Info{}, status.Error(codes.InvalidArgument, "owner too long")
	}
	s, err := m.service(svcID)
	if err != nil {
		return Info{}, err
	}
	ttl = clampTTL(ttl)
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return Info{}, status.Error(codes.Unavailable, "service manager is shutting down")
	}
	l, exists := m.leases[leaseID]
	switch {
	case exists && l.service != svcID:
		m.mu.Unlock()
		return Info{}, status.Error(codes.AlreadyExists, "lease id is used by another service")
	case exists:
		l.expires, l.ttl, l.owner = time.Now().Add(ttl), ttl, owner
	default:
		if len(m.leases) >= maxLeases {
			m.mu.Unlock()
			return Info{}, status.Error(codes.ResourceExhausted, "too many leases")
		}
		m.leases[leaseID] = &lease{id: leaseID, service: svcID, owner: owner, ttl: ttl, expires: time.Now().Add(ttl)}
		s.leases[leaseID] = struct{}{}
		m.reconcileLocked(s)
		m.notifyLocked(s)
	}
	m.mu.Unlock()

	in, err := m.ensure(ctx, s, false)
	if err != nil {
		if !exists {
			m.Release(leaseID)
		}
		return Info{}, err
	}
	m.mu.Lock()
	in = m.infoLocked(s)
	m.mu.Unlock()
	return in, nil
}

// Heartbeat 延長租約；不存在回傳 NotFound。
func (m *Manager) Heartbeat(leaseID string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	l := m.leases[leaseID]
	if l == nil {
		return status.Error(codes.NotFound, "lease not found")
	}
	l.expires = time.Now().Add(l.ttl)
	return nil
}

// Release 釋放租約；不存在也視為成功。
func (m *Manager) Release(leaseID string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.releaseLocked(leaseID)
}

func (m *Manager) releaseLocked(leaseID string) {
	l := m.leases[leaseID]
	if l == nil {
		return
	}
	delete(m.leases, leaseID)
	if s := m.svcs[l.service]; s != nil {
		delete(s.leases, leaseID)
		m.reconcileLocked(s)
		m.notifyLocked(s)
	}
}

func (m *Manager) reapLoop() {
	defer m.wg.Done()
	t := time.NewTicker(m.opts.ReapInterval)
	defer t.Stop()
	for {
		select {
		case <-m.ctx.Done():
			return
		case now := <-t.C:
			m.mu.Lock()
			for id, l := range m.leases {
				if now.After(l.expires) {
					m.logger.Info("lease expired", "lease", id, "service", l.service, "owner", l.owner)
					m.releaseLocked(id)
				}
			}
			m.mu.Unlock()
		}
	}
}

// ---- 資源取樣與記憶體上限 ----

func (m *Manager) sampleLoop() {
	defer m.wg.Done()
	t := time.NewTicker(m.opts.SampleInterval)
	defer t.Stop()
	for {
		select {
		case <-m.ctx.Done():
			return
		case <-t.C:
			m.sampleOnce()
		}
	}
}

func (m *Manager) sampleOnce() {
	type target struct {
		s *service
		p Process
	}
	m.mu.Lock()
	var ts []target
	for _, s := range m.svcs {
		if s.proc != nil && s.state != StateStopping {
			ts = append(ts, target{s, s.proc})
		}
	}
	m.mu.Unlock()
	for _, tg := range ts {
		st, err := tg.p.Stats()
		if err != nil {
			continue
		}
		m.mu.Lock()
		if tg.s.proc == tg.p {
			tg.s.rssMB, tg.s.cpu = st.RSSMB, st.CPUPercent
			if lim := tg.s.m.MemoryLimitMB; lim > 0 && st.RSSMB > float64(lim) && running(tg.s.state) && tg.s.failReason == "" {
				tg.s.failReason, tg.s.failCode = fmt.Sprintf("memory limit exceeded (%.0f MB > %d MB)", st.RSSMB, lim), codes.ResourceExhausted
				p := tg.p
				m.wg.Add(1)
				go func() { defer m.wg.Done(); p.Stop(m.opts.StopGrace) }()
			}
		}
		m.mu.Unlock()
	}
}
