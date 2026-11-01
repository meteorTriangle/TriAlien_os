package gitsync

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	mrand "math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"webos/internal/db"
	"webos/internal/git"
	"webos/internal/git/cred"
	"webos/internal/git/safe"
	"webos/internal/vfs"
)

// 對外的錯誤種類；server.go 把它們對應到 gRPC 狀態碼。
var (
	ErrNotFound    = errNotFound
	ErrInvalid     = errors.New("invalid request")
	ErrQuota       = errors.New("too many syncs")
	ErrExists      = errExists
	ErrPaused      = errors.New("sync is paused")
	ErrRateLimited = errors.New("rate limit exceeded")
	// ErrWebhookDenied 對「id 不存在」「未啟用 webhook」「簽章錯誤」一律回傳，不洩漏哪一種。
	ErrWebhookDenied = errors.New("webhook not accepted")
)

// OwnerAdmin 是 Manager 需要的憑證儲存功能（由 *cred.Store 實作）。
type OwnerAdmin interface {
	Exists(ctx context.Context, owner, id string) (bool, error)
	DeleteOwner(ctx context.Context, owner string) error
}

// Options 是 NewManager 的選項。
type Options struct {
	DataDir string
	Config  Config
	VFS     *vfs.VFS
	Runner  *safe.Runner
	Creds   git.CredentialProvider
	Admin   OwnerAdmin
	Box     *cred.Box
	Logger  *slog.Logger
	Clock   Clock
	// Rand 回傳 [0,1) 的亂數（抖動用）；測試可固定。
	Rand func() float64
	// Publish 在狀態變化時呼叫（owner、事件）；必須不阻塞。可在 Start 之前設定。
	Publish func(owner string, ev Event)
}

// Manager 是同步登錄、排程與執行的整體。
type Manager struct {
	cfg     Config
	db      *sql.DB
	eng     *engine
	admin   OwnerAdmin
	box     *cred.Box
	log     *slog.Logger
	clock   Clock
	rnd     func() float64
	sched   *Scheduler
	publish func(owner string, ev Event)
	wh      *webhookLimiter

	ctx    context.Context
	cancel context.CancelFunc
	wg     sync.WaitGroup

	createMu sync.Mutex

	mu      sync.Mutex
	cond    *sync.Cond
	queue   []string
	queued  map[string]string
	running map[string]*runState
	groups  map[string]string // owner -> groups JSON 快取，避免每個 API 呼叫都寫資料庫
}

type runState struct {
	cancel context.CancelFunc
	done   chan struct{}
	rerun  string
}

// NewManager 開啟資料庫並建立 Manager（尚未啟動；呼叫 Start）。
func NewManager(ctx context.Context, o Options) (*Manager, error) {
	cfg := o.Config.withDefaults()
	if o.Clock == nil {
		o.Clock = realClock{}
	}
	if o.Logger == nil {
		o.Logger = slog.New(slog.NewTextHandler(io.Discard, nil))
	}
	if o.Rand == nil {
		o.Rand = mrand.Float64
	}
	if o.Box == nil || o.VFS == nil || o.Runner == nil {
		return nil, errors.New("gitsync: VFS, Runner and Box are required")
	}
	d, err := db.Open(ctx, filepath.Join(o.DataDir, "git", "sync.db"), syncMigrations)
	if err != nil {
		return nil, err
	}
	scratch := filepath.Join(o.DataDir, "tmp", "git-sync")
	if err := os.MkdirAll(scratch, 0o700); err != nil {
		d.Close()
		return nil, fmt.Errorf("gitsync: %w", err)
	}
	m := &Manager{cfg: cfg, db: d, admin: o.Admin, box: o.Box, log: o.Logger, clock: o.Clock, rnd: o.Rand, publish: o.Publish,
		queued: map[string]string{}, running: map[string]*runState{}, groups: map[string]string{}}
	m.eng = &engine{cfg: cfg, runner: o.Runner, vfs: o.VFS, creds: o.Creds, scratch: scratch, log: o.Logger, clock: o.Clock}
	m.cond = sync.NewCond(&m.mu)
	m.wh = newWebhookLimiter(cfg.WebhookRatePerMin, o.Clock)
	m.sched = NewScheduler(o.Clock, func(id string) { m.enqueue(id, TriggerPoll) })
	return m, nil
}

// SetPublish 設定事件發布函式（必須在 Start 之前）。
func (m *Manager) SetPublish(f func(owner string, ev Event)) { m.publish = f }

// Counts 回傳各 git 子命令的累計呼叫次數（測試與診斷）。
func (m *Manager) Counts() map[string]int64 { return m.eng.Counts() }

// Start 載入既有的 sync、啟動排程器與工作執行緒。
func (m *Manager) Start(ctx context.Context) error {
	m.ctx, m.cancel = context.WithCancel(context.Background())
	all, err := m.dbQuery(ctx, `ORDER BY created, id`)
	if err != nil {
		return fmt.Errorf("gitsync: load: %w", err)
	}
	m.wg.Add(1)
	go func() { defer m.wg.Done(); m.sched.Run(m.ctx) }()
	for range m.cfg.Concurrency {
		m.wg.Add(1)
		go func() { defer m.wg.Done(); m.worker() }()
	}
	now := m.clock.Now()
	for _, s := range all {
		if s.State == StateSyncing {
			_ = m.dbSetState(ctx, s.ID, StateIdle, s.LastError)
			s.State = StateIdle
		}
		if s.Paused {
			continue
		}
		if s.Head == "" && s.rootCommit == "" { // 初次 clone 尚未完成（或被重新啟動打斷）
			m.enqueue(s.ID, TriggerManual)
			continue
		}
		iv := time.Duration(s.IntervalSeconds) * time.Second
		due := s.LastChecked.Add(NextDelay(iv, s.fails, m.rnd))
		if due.Before(now) {
			due = now.Add(time.Duration(m.rnd() * float64(min(iv, 30*time.Second))))
		}
		m.sched.Schedule(s.ID, due)
	}
	return nil
}

// Stop 取消所有進行中的 git 行程（經 context）、等待工作結束並關閉資料庫。
func (m *Manager) Stop() {
	if m.cancel == nil {
		_ = m.db.Close()
		return
	}
	m.cancel()
	m.mu.Lock()
	m.cond.Broadcast()
	m.mu.Unlock()
	done := make(chan struct{})
	go func() { m.wg.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(15 * time.Second):
		m.log.Warn("gitsync: workers did not stop in time")
	}
	_ = m.db.Close()
}

func prio(t string) int {
	switch t {
	case TriggerManual:
		return 2
	case TriggerWebhook:
		return 1
	}
	return 0
}

func (m *Manager) enqueue(id, trigger string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.ctx != nil && m.ctx.Err() != nil {
		return
	}
	if rs, ok := m.running[id]; ok {
		if trigger != TriggerPoll && prio(trigger) >= prio(rs.rerun) {
			rs.rerun = trigger
		}
		return
	}
	if cur, ok := m.queued[id]; ok {
		if prio(trigger) > prio(cur) {
			m.queued[id] = trigger
		}
		return
	}
	m.queued[id] = trigger
	m.queue = append(m.queue, id)
	m.cond.Signal()
}

func (m *Manager) worker() {
	for {
		m.mu.Lock()
		for len(m.queue) == 0 && m.ctx.Err() == nil {
			m.cond.Wait()
		}
		if m.ctx.Err() != nil {
			m.mu.Unlock()
			return
		}
		id := m.queue[0]
		m.queue = m.queue[1:]
		trig := m.queued[id]
		delete(m.queued, id)
		rctx, cancel := context.WithCancel(m.ctx)
		rs := &runState{cancel: cancel, done: make(chan struct{})}
		m.running[id] = rs
		m.mu.Unlock()

		m.execute(rctx, id, trig)

		cancel()
		close(rs.done)
		m.mu.Lock()
		delete(m.running, id)
		rerun := rs.rerun
		m.mu.Unlock()
		if rerun != "" {
			m.enqueue(id, rerun)
		}
	}
}

// errMessage 把 git 失敗整理成使用者看得懂的一行：略過 ssh 的 @@@ 橫幅，並簡化主機金鑰變更的說明（原文含伺服器路徑）。
func errMessage(err error) string {
	var ee *safe.ExitError
	if !errors.As(err, &ee) {
		return err.Error()
	}
	sub := "command"
	if len(ee.Args) > 0 {
		sub = ee.Args[0]
	}
	if strings.Contains(ee.Stderr, "REMOTE HOST IDENTIFICATION HAS CHANGED") {
		return fmt.Sprintf("git %s failed: Host key verification failed: the remote's SSH host key has changed (possible man-in-the-middle attack); "+
			"connection refused. If the change is expected, an administrator must remove the old key from the service's known_hosts", sub)
	}
	var keep []string
	for _, ln := range strings.Split(ee.Stderr, "\n") {
		ln = strings.TrimSpace(ln)
		if ln == "" || strings.HasPrefix(ln, "@") {
			continue
		}
		keep = append(keep, ln)
	}
	return fmt.Sprintf("git %s failed: %s", sub, strings.Join(keep, "; "))
}

func clip(s string, n int) string {
	if len(s) > n {
		return strings.ToValidUTF8(s[:n], "") + "…"
	}
	return s
}

func (m *Manager) emit(s Sync, ev Event) {
	if m.publish == nil {
		return
	}
	ev.ID, ev.Name, ev.Time = s.ID, s.Name, m.clock.Now()
	m.publish(s.Owner, ev)
}

// execute 執行一次（clone 或同步）並記錄結果、排下一次。
func (m *Manager) execute(ctx context.Context, id, trigger string) {
	s, err := m.dbGet(ctx, id)
	if err != nil {
		return
	}
	if s.Paused && trigger == TriggerPoll {
		return
	}
	groups, err := m.dbGroups(ctx, s.Owner)
	if err != nil {
		m.log.Warn("gitsync: owner groups", "id", id, "err", err)
	}
	cloning := s.Head == "" && s.rootCommit == ""
	var res syncResult
	if cloning {
		s.State = StateCloning
		_ = m.dbSetState(ctx, id, StateCloning, "")
		m.emit(s, Event{State: StateCloning})
		res, err = m.eng.cloneOnce(ctx, s, groups)
	} else {
		res, err = m.eng.syncOnce(ctx, s, groups, trigger, func() {
			_ = m.dbSetState(ctx, id, StateSyncing, "")
			m.emit(s, Event{State: StateSyncing})
		})
	}
	if ctx.Err() != nil {
		return // 關閉或被刪除：不記錄結果
	}
	if err != nil {
		m.fail(ctx, s, trigger, err)
		return
	}
	m.succeed(ctx, s, trigger, cloning, res)
}

func (m *Manager) succeed(ctx context.Context, prev Sync, trigger string, cloning bool, res syncResult) {
	ns := res.s
	res.hist.Trigger = trigger
	if cloning {
		res.hist.Trigger = TriggerManual
		if err := m.dbSetBranch(ctx, ns.ID, ns.Branch); err != nil {
			m.log.Warn("gitsync: save branch", "id", ns.ID, "err", err)
		}
	}
	if err := m.dbSaveRun(ctx, ns); err != nil {
		m.log.Error("gitsync: save run", "id", ns.ID, "err", err)
	}
	if err := m.dbAddHistory(ctx, ns.ID, res.hist); err != nil {
		m.log.Debug("gitsync: add history", "id", ns.ID, "err", err)
	}
	if res.fetched || ns.State != prev.State || res.hist.Result != ResultUpToDate || ns.LastError != prev.LastError {
		ev := Event{State: ns.State, Error: ns.LastError}
		if res.hist.Result == ResultUpdated {
			ev.OldHead, ev.NewHead, ev.NewCommits = res.hist.OldHead, res.hist.NewHead, res.hist.NewCommits
		}
		m.emit(ns, ev)
	}
	m.scheduleNext(ctx, ns, 0)
}

func (m *Manager) fail(ctx context.Context, prev Sync, trigger string, err error) {
	var pe permanentError
	perm := errors.As(err, &pe)
	s := prev
	s.State = StateError
	s.LastError = clip(errMessage(err), 800)
	s.LastChecked = m.clock.Now().UTC()
	if !perm {
		s.fails++
	}
	if perm {
		_ = m.dbSetPaused(ctx, s.ID, true)
		s.Paused = true
		s.LastError = clip(errMessage(err)+" (sync paused)", 800)
	}
	if err := m.dbSaveRun(ctx, s); err != nil {
		m.log.Error("gitsync: save run", "id", s.ID, "err", err)
	}
	_ = m.dbAddHistory(ctx, s.ID, HistoryEntry{Time: s.LastChecked, Trigger: trigger, OldHead: prev.RemoteHead, NewHead: prev.RemoteHead,
		Result: ResultError, Message: s.LastError})
	m.log.Warn("git sync failed", "id", s.ID, "owner", s.Owner, "perm", perm, "err", s.LastError)
	if prev.State != StateError || prev.LastError != s.LastError {
		m.emit(s, Event{State: StateError, Error: s.LastError})
	}
	if !perm {
		m.scheduleNext(ctx, s, s.fails)
	}
}

// scheduleNext 排下一次輪詢；已暫停或已刪除的 sync 不排。
func (m *Manager) scheduleNext(ctx context.Context, s Sync, fails int) {
	cur, err := m.dbGet(ctx, s.ID)
	if err != nil || cur.Paused {
		return
	}
	iv := time.Duration(cur.IntervalSeconds) * time.Second
	m.sched.Schedule(s.ID, m.clock.Now().Add(NextDelay(iv, fails, m.rnd)))
}

// touchOwner 記錄擁有者目前的群組（排程執行時用來重建 principal；見套件說明的限制）。
func (m *Manager) touchOwner(ctx context.Context, p vfs.Principal) error {
	g := strings.Join(p.Groups, ",")
	m.mu.Lock()
	same := false
	if v, ok := m.groups[p.UserID]; ok && v == g {
		same = true
	}
	m.mu.Unlock()
	if same {
		return nil
	}
	if err := m.dbSetGroups(ctx, p.UserID, p.Groups); err != nil {
		return err
	}
	m.mu.Lock()
	m.groups[p.UserID] = g
	m.mu.Unlock()
	return nil
}

// CreateInput 是建立 sync 的參數。
type CreateInput struct {
	Name, URL, Dest, Mode, Branch string
	IntervalSeconds               int
	CredentialID                  string
	AutoPull, Webhook             bool
}

func invalid(format string, a ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalid, fmt.Sprintf(format, a...))
}

func validName(n string) error {
	if n == "" || len(n) > 80 {
		return invalid("name must be 1-80 characters")
	}
	for _, c := range n {
		if c < 0x20 || c == 0x7f {
			return invalid("name contains control characters")
		}
	}
	return nil
}

func (m *Manager) validInterval(sec int) error {
	d := time.Duration(sec) * time.Second
	if d < m.cfg.MinInterval {
		return invalid("interval_seconds must be at least %d", int(m.cfg.MinInterval/time.Second))
	}
	if d > maxInterval {
		return invalid("interval_seconds must be at most %d", int(maxInterval/time.Second))
	}
	return nil
}

func (m *Manager) checkCredential(ctx context.Context, owner, id string) error {
	if id == "" || m.admin == nil {
		return nil
	}
	ok, err := m.admin.Exists(ctx, owner, id)
	if err != nil {
		return err
	}
	if !ok {
		return invalid("credential not found")
	}
	return nil
}

func newID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func webhookAAD(id string) []byte { return []byte("gitsync-webhook\x00" + id) }

// Create 登錄並開始初次 clone（背景進行）。webhook 為 true 時回傳一次性的密鑰。
func (m *Manager) Create(ctx context.Context, p vfs.Principal, in CreateInput) (Sync, string, error) {
	if err := m.touchOwner(ctx, p); err != nil {
		return Sync{}, "", err
	}
	in.Name = strings.TrimSpace(in.Name)
	if err := validName(in.Name); err != nil {
		return Sync{}, "", err
	}
	if in.Mode != ModeMirror && in.Mode != ModeTrack {
		return Sync{}, "", invalid("mode must be %q or %q", ModeMirror, ModeTrack)
	}
	if in.IntervalSeconds == 0 {
		in.IntervalSeconds = defaultInterval
	}
	if err := m.validInterval(in.IntervalSeconds); err != nil {
		return Sync{}, "", err
	}
	if in.Branch != "" {
		if err := safe.ValidateRefName(in.Branch); err != nil {
			return Sync{}, "", invalid("branch: %v", err)
		}
	}
	dest, err := normalizeDest(in.Dest)
	if err != nil {
		return Sync{}, "", invalid("%v", err)
	}
	parent, _ := splitDest(dest)
	if _, _, err := m.eng.vfs.RealDir(ctx, p, parent, true); err != nil {
		return Sync{}, "", fmt.Errorf("destination parent: %w", err)
	}
	if _, _, err := m.eng.vfs.RealDir(ctx, p, dest, false); err == nil {
		return Sync{}, "", fmt.Errorf("%w: destination already exists", ErrExists)
	} else if !errors.Is(err, vfs.ErrNotFound) {
		return Sync{}, "", fmt.Errorf("destination: %w", err)
	}
	if err := m.checkCredential(ctx, p.UserID, in.CredentialID); err != nil {
		return Sync{}, "", err
	}
	s := Sync{ID: newID(), Owner: p.UserID, Name: in.Name, Dest: dest, Mode: in.Mode, Branch: in.Branch, IntervalSeconds: in.IntervalSeconds,
		CredentialID: in.CredentialID, AutoPull: in.AutoPull && in.Mode == ModeTrack, Webhook: in.Webhook, State: StateCloning, Created: m.clock.Now().UTC()}
	t, err := m.eng.resolveRemote(ctx, Sync{URL: in.URL, Owner: p.UserID, CredentialID: in.CredentialID}, p)
	if err != nil {
		return Sync{}, "", invalid("%v", err)
	}
	s.URL = t.remote.URL
	if t.remote.Kind == "local" {
		s.URL = t.remote.Path // 保存虛擬路徑；實體路徑每次執行時重新解析
	}
	t.cleanup()

	secret := ""
	if in.Webhook {
		b := make([]byte, 32)
		_, _ = rand.Read(b)
		secret = base64.RawURLEncoding.EncodeToString(b)
		if s.webhookSealed, err = m.box.Seal([]byte(secret), webhookAAD(s.ID)); err != nil {
			return Sync{}, "", err
		}
	}
	m.createMu.Lock()
	defer m.createMu.Unlock()
	n, err := m.dbCount(ctx, p.UserID)
	if err != nil {
		return Sync{}, "", err
	}
	if n >= m.cfg.MaxSyncsPerUser {
		return Sync{}, "", fmt.Errorf("%w (limit %d per user)", ErrQuota, m.cfg.MaxSyncsPerUser)
	}
	if err := m.dbInsert(ctx, s); err != nil {
		return Sync{}, "", err
	}
	m.emit(s, Event{State: StateCloning})
	m.enqueue(s.ID, TriggerManual)
	m.log.Info("git sync created", "id", s.ID, "owner", s.Owner, "mode", s.Mode, "dest", s.Dest)
	return s, secret, nil
}

// List 回傳 owner 的 sync。
func (m *Manager) List(ctx context.Context, p vfs.Principal) ([]Sync, error) {
	if err := m.touchOwner(ctx, p); err != nil {
		return nil, err
	}
	return m.dbList(ctx, p.UserID)
}

// Patch 是 Update 的部分更新（nil 表示不變）。
type Patch struct {
	Name            *string
	IntervalSeconds *int
	CredentialID    *string
	AutoPull        *bool
	Branch          *string
	Paused          *bool
}

// Update 修改設定。
func (m *Manager) Update(ctx context.Context, p vfs.Principal, id string, pt Patch) (Sync, error) {
	if err := m.touchOwner(ctx, p); err != nil {
		return Sync{}, err
	}
	s, err := m.dbGetOwned(ctx, p.UserID, id)
	if err != nil {
		return Sync{}, err
	}
	rerun, resetSnapshot, resetFails := false, false, false
	if pt.Name != nil {
		n := strings.TrimSpace(*pt.Name)
		if err := validName(n); err != nil {
			return Sync{}, err
		}
		s.Name = n
	}
	if pt.IntervalSeconds != nil {
		if err := m.validInterval(*pt.IntervalSeconds); err != nil {
			return Sync{}, err
		}
		s.IntervalSeconds = *pt.IntervalSeconds
	}
	if pt.CredentialID != nil {
		if err := m.checkCredential(ctx, p.UserID, *pt.CredentialID); err != nil {
			return Sync{}, err
		}
		s.CredentialID = *pt.CredentialID
		resetFails, rerun = true, true
	}
	if pt.AutoPull != nil {
		if *pt.AutoPull && s.Mode != ModeTrack {
			return Sync{}, invalid("auto_pull only applies to mode %q", ModeTrack)
		}
		rerun = rerun || (*pt.AutoPull && !s.AutoPull)
		s.AutoPull = *pt.AutoPull
	}
	if pt.Branch != nil {
		if err := safe.ValidateRefName(*pt.Branch); err != nil {
			return Sync{}, invalid("branch: %v", err)
		}
		if *pt.Branch != s.Branch {
			s.Branch = *pt.Branch
			resetSnapshot, rerun = true, true // 強制下一次重新評估
		}
	}
	wasPaused := s.Paused
	if pt.Paused != nil {
		s.Paused = *pt.Paused
	}
	if _, err := m.db.ExecContext(ctx, `UPDATE syncs SET name=?, interval_s=?, credential_id=?, auto_pull=?, branch=?, paused=? WHERE id=? AND owner=?`,
		s.Name, s.IntervalSeconds, s.CredentialID, b2i(s.AutoPull), s.Branch, b2i(s.Paused), s.ID, s.Owner); err != nil {
		return Sync{}, err
	}
	// 只在需要時才動執行引擎擁有的欄位，避免蓋掉同時完成的執行結果。
	if resetSnapshot {
		_, _ = m.db.ExecContext(ctx, `UPDATE syncs SET snapshot='' WHERE id=?`, s.ID)
	}
	if resetFails {
		_, _ = m.db.ExecContext(ctx, `UPDATE syncs SET fails=0 WHERE id=?`, s.ID)
	}
	switch {
	case s.Paused:
		m.sched.Cancel(s.ID)
	case wasPaused:
		if s.State == StateError {
			_ = m.dbSetState(ctx, s.ID, StateIdle, "")
		}
		m.enqueue(s.ID, TriggerManual)
	case rerun:
		m.enqueue(s.ID, TriggerManual)
	case pt.IntervalSeconds != nil:
		iv := time.Duration(s.IntervalSeconds) * time.Second
		m.sched.Schedule(s.ID, m.clock.Now().Add(NextDelay(iv, 0, m.rnd)))
	}
	return m.dbGet(ctx, id)
}

// Delete 刪除設定；deleteFiles 為 true 時另刪本機目錄（需 write 權限，且必須仍是這個 sync 的 repo）。
func (m *Manager) Delete(ctx context.Context, p vfs.Principal, id string, deleteFiles bool) error {
	if err := m.touchOwner(ctx, p); err != nil {
		return err
	}
	s, err := m.dbGetOwned(ctx, p.UserID, id)
	if err != nil {
		return err
	}
	m.sched.Cancel(id)
	m.mu.Lock()
	rs := m.running[id]
	if _, ok := m.queued[id]; ok {
		delete(m.queued, id)
		for i, q := range m.queue {
			if q == id {
				m.queue = append(m.queue[:i], m.queue[i+1:]...)
				break
			}
		}
	}
	m.mu.Unlock()
	if rs != nil {
		rs.cancel()
		select {
		case <-rs.done:
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(30 * time.Second):
			return errors.New("sync is busy; try again")
		}
	}
	if deleteFiles {
		if err := m.eng.removeFiles(ctx, s, p); err != nil && !errors.Is(err, vfs.ErrNotFound) {
			return fmt.Errorf("delete files: %w", err)
		}
	}
	return m.dbDelete(ctx, id)
}

// Now 立即排入一次檢查（手動）。
func (m *Manager) Now(ctx context.Context, p vfs.Principal, id string) (Sync, error) {
	if err := m.touchOwner(ctx, p); err != nil {
		return Sync{}, err
	}
	s, err := m.dbGetOwned(ctx, p.UserID, id)
	if err != nil {
		return Sync{}, err
	}
	if s.Paused {
		return Sync{}, fmt.Errorf("%w: resume it first", ErrPaused)
	}
	m.enqueue(id, TriggerManual)
	return s, nil
}

// History 回傳最近的執行紀錄（新的在前）。
func (m *Manager) History(ctx context.Context, p vfs.Principal, id string, limit int) ([]HistoryEntry, error) {
	if err := m.touchOwner(ctx, p); err != nil {
		return nil, err
	}
	if _, err := m.dbGetOwned(ctx, p.UserID, id); err != nil {
		return nil, err
	}
	return m.dbHistory(ctx, id, limit)
}

// OwnerRemoved 在使用者被刪除後呼叫：暫停他的 sync（狀態 error）、刪除其憑證與身分。
func (m *Manager) OwnerRemoved(ctx context.Context, owner string) error {
	all, err := m.dbList(ctx, owner)
	if err != nil {
		return err
	}
	for _, s := range all {
		m.sched.Cancel(s.ID)
		m.mu.Lock()
		rs := m.running[s.ID]
		m.mu.Unlock()
		if rs != nil {
			rs.cancel()
		}
		_ = m.dbSetPaused(ctx, s.ID, true)
		_ = m.dbSetState(ctx, s.ID, StateError, "the owner no longer exists (sync paused)")
	}
	_, _ = m.db.ExecContext(ctx, `DELETE FROM owners WHERE owner = ?`, owner)
	m.mu.Lock()
	delete(m.groups, owner)
	m.mu.Unlock()
	if m.admin != nil {
		return m.admin.DeleteOwner(ctx, owner)
	}
	return nil
}
