// Package jobs 是以 SQLite 持久化的背景任務佇列：提交、進度、取消、結果、併發上限、重啟後恢復。
package jobs

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"strings"
	"sync"
	"time"

	"webos/internal/db"
	"webos/internal/eventbus"
)

// State 是任務狀態。
type State string

const (
	StateQueued    State = "queued"
	StateRunning   State = "running"
	StateSucceeded State = "succeeded"
	StateFailed    State = "failed"
	StateCanceled  State = "canceled"
)

// Terminal 回報狀態是否為最終狀態。
func (s State) Terminal() bool {
	return s == StateSucceeded || s == StateFailed || s == StateCanceled
}

var (
	ErrNotFound     = errors.New("jobs: not found")
	ErrUnknownType  = errors.New("jobs: unknown job type")
	ErrInvalidInput = errors.New("jobs: invalid input")
	ErrFinished     = errors.New("jobs: job already finished")
	ErrClosed       = errors.New("jobs: manager closed")
)

// UpdateTopic 是任務更新在匯流排上的主題；訊息資料為 Job。
const UpdateTopic = "job.update"

const (
	maxParamsBytes = 64 << 10
	maxResultBytes = 64 << 10
	maxMessageLen  = 512
	persistEvery   = time.Second
	defaultList    = 100
	maxList        = 1000
)

var typeRe = regexp.MustCompile(`^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)*$`)

// Job 是任務快照。
type Job struct {
	ID        string          `json:"id"`
	Owner     string          `json:"owner"`
	Type      string          `json:"type"`
	Params    json.RawMessage `json:"params"`
	State     State           `json:"state"`
	Progress  float64         `json:"progress"`
	Message   string          `json:"message,omitempty"`
	Result    json.RawMessage `json:"result,omitempty"`
	Error     string          `json:"error,omitempty"`
	CreatedAt time.Time       `json:"created_at"`
	UpdatedAt time.Time       `json:"updated_at"`
}

// Report 由處理器呼叫以回報進度（0..1）與訊息；可頻繁呼叫，寫入資料庫會被節流。
type Report func(progress float64, message string)

// Handler 執行任務。ctx 被取消時應盡快返回。處理器必須可重入：
// 行程在任務執行中被終止時，重啟後任務會從頭重新執行。
type Handler func(ctx context.Context, job Job, report Report) (result any, err error)

// Options 設定 Manager。
type Options struct {
	Concurrency int
	Bus         *eventbus.Bus // 任務更新發布處；nil 時建立內部匯流排
	Logger      *slog.Logger
	Now         func() time.Time
	// Retention 大於 0 時，已結束超過這段時間的任務紀錄會被清除（啟動時一次，之後每小時）。
	Retention time.Duration
}

// Manager 管理任務。
type Manager struct {
	db          *sql.DB
	bus         *eventbus.Bus
	ownBus      bool
	logger      *slog.Logger
	now         func() time.Time
	concurrency int
	retention   time.Duration

	mu       sync.Mutex
	claimMu  sync.Mutex
	handlers map[string]Handler
	running  map[string]*run
	started  bool
	closed   bool
	wake     chan struct{}
	stop     context.CancelFunc
	wg       sync.WaitGroup
}

type run struct {
	cancel context.CancelCauseFunc
	job    Job // 最新的記憶體狀態（進度）
	saved  time.Time
}

var errUserCancel = errors.New("canceled by user")

var migrations = []string{`
CREATE TABLE jobs (
	seq        INTEGER PRIMARY KEY AUTOINCREMENT,
	id         TEXT NOT NULL UNIQUE,
	owner      TEXT NOT NULL,
	type       TEXT NOT NULL,
	params     TEXT NOT NULL,
	state      TEXT NOT NULL,
	progress   REAL NOT NULL DEFAULT 0,
	message    TEXT NOT NULL DEFAULT '',
	result     TEXT NOT NULL DEFAULT '',
	error      TEXT NOT NULL DEFAULT '',
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);
CREATE INDEX jobs_state ON jobs(state, seq);
CREATE INDEX jobs_owner ON jobs(owner, seq);
`}

// Open 開啟（或建立）任務資料庫。呼叫 Register 註冊處理器後再呼叫 Start。
func Open(ctx context.Context, path string, opts Options) (*Manager, error) {
	d, err := db.Open(ctx, path, migrations)
	if err != nil {
		return nil, err
	}
	m := &Manager{
		db: d, bus: opts.Bus, logger: opts.Logger, now: opts.Now, concurrency: opts.Concurrency, retention: opts.Retention,
		handlers: make(map[string]Handler), running: make(map[string]*run), wake: make(chan struct{}, 1),
	}
	if m.bus == nil {
		m.bus, m.ownBus = eventbus.New(), true
	}
	if m.logger == nil {
		m.logger = slog.New(slog.DiscardHandler)
	}
	if m.now == nil {
		m.now = time.Now
	}
	if m.concurrency <= 0 {
		m.concurrency = 1
	}
	return m, nil
}

// Register 註冊任務類型處理器（必須在 Start 前呼叫）。
func (m *Manager) Register(typ string, h Handler) {
	if !typeRe.MatchString(typ) {
		panic("jobs: invalid job type " + typ)
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.handlers[typ] = h
}

// Types 回傳已註冊的任務類型。
func (m *Manager) Types() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]string, 0, len(m.handlers))
	for t := range m.handlers {
		out = append(out, t)
	}
	return out
}

// Bus 回傳任務更新所發布的匯流排。
func (m *Manager) Bus() *eventbus.Bus { return m.bus }

// Start 恢復上次中斷的任務（running → queued）並開始排程。
func (m *Manager) Start(ctx context.Context) error {
	m.mu.Lock()
	if m.started || m.closed {
		m.mu.Unlock()
		return errors.New("jobs: already started or closed")
	}
	m.started = true
	m.mu.Unlock()

	res, err := m.db.ExecContext(ctx, `UPDATE jobs SET state = ?, progress = 0, message = 'requeued after restart', updated_at = ? WHERE state = ?`,
		StateQueued, m.now().UnixNano(), StateRunning)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n > 0 {
		m.logger.Info("requeued interrupted jobs", "count", n)
	}
	loopCtx, cancel := context.WithCancel(context.WithoutCancel(ctx))
	m.mu.Lock()
	m.stop = cancel
	m.mu.Unlock()
	m.wg.Add(1)
	go m.loop(loopCtx)
	if m.retention > 0 {
		m.wg.Add(1)
		go m.purgeLoop(loopCtx)
	}
	m.poke()
	return nil
}

const purgeEvery = time.Hour

func (m *Manager) purgeLoop(ctx context.Context) {
	defer m.wg.Done()
	t := time.NewTicker(purgeEvery)
	defer t.Stop()
	for {
		if n, err := m.Purge(ctx, m.retention); err != nil && ctx.Err() == nil {
			m.logger.Warn("purge old jobs", "err", err)
		} else if n > 0 {
			m.logger.Info("purged old jobs", "count", n)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// Purge 刪除已結束（成功／失敗／取消）且最後更新早於 olderThan 之前的任務紀錄，回傳刪除筆數。
func (m *Manager) Purge(ctx context.Context, olderThan time.Duration) (int64, error) {
	cutoff := m.now().Add(-olderThan).UnixNano()
	res, err := m.db.ExecContext(ctx, `DELETE FROM jobs WHERE state IN (?, ?, ?) AND updated_at < ?`,
		StateSucceeded, StateFailed, StateCanceled, cutoff)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// Close 停止排程並中止執行中的任務（保留為 queued，下次啟動會重新執行），然後關閉資料庫。
func (m *Manager) Close() error {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return nil
	}
	m.closed = true
	if m.stop != nil {
		m.stop()
	}
	for _, r := range m.running {
		r.cancel(context.Canceled)
	}
	m.mu.Unlock()
	m.wg.Wait()
	if m.ownBus {
		m.bus.Close()
	}
	return m.db.Close()
}

func newID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(b[:]), nil
}

// Submit 建立任務。params 必須是 JSON（空字串視為 null）。
func (m *Manager) Submit(ctx context.Context, owner, typ string, params json.RawMessage) (Job, error) {
	if len(params) == 0 {
		params = json.RawMessage("null")
	}
	if owner == "" || len(params) > maxParamsBytes || !json.Valid(params) {
		return Job{}, ErrInvalidInput
	}
	m.mu.Lock()
	_, ok := m.handlers[typ]
	closed := m.closed
	m.mu.Unlock()
	if closed {
		return Job{}, ErrClosed
	}
	if !ok {
		return Job{}, ErrUnknownType
	}
	id, err := newID()
	if err != nil {
		return Job{}, err
	}
	now := m.now()
	j := Job{ID: id, Owner: owner, Type: typ, Params: params, State: StateQueued, CreatedAt: now, UpdatedAt: now}
	if _, err := m.db.ExecContext(ctx, `INSERT INTO jobs (id, owner, type, params, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		j.ID, j.Owner, j.Type, string(j.Params), j.State, now.UnixNano(), now.UnixNano()); err != nil {
		return Job{}, err
	}
	m.publish(j)
	m.poke()
	return j, nil
}

// Get 回傳任務（執行中的任務含最新進度）。
func (m *Manager) Get(ctx context.Context, id string) (Job, error) {
	m.mu.Lock()
	if r, ok := m.running[id]; ok {
		j := r.job
		m.mu.Unlock()
		return j, nil
	}
	m.mu.Unlock()
	rows, err := m.db.QueryContext(ctx, `SELECT `+cols+` FROM jobs WHERE id = ?`, id)
	if err != nil {
		return Job{}, err
	}
	l, err := scanJobs(rows)
	if err != nil {
		return Job{}, err
	}
	if len(l) == 0 {
		return Job{}, ErrNotFound
	}
	return l[0], nil
}

// List 回傳最新的任務（新到舊）；owner 為空字串表示全部。
func (m *Manager) List(ctx context.Context, owner string, limit int) ([]Job, error) {
	if limit <= 0 {
		limit = defaultList
	}
	limit = min(limit, maxList)
	var rows *sql.Rows
	var err error
	if owner == "" {
		rows, err = m.db.QueryContext(ctx, `SELECT `+cols+` FROM jobs ORDER BY seq DESC LIMIT ?`, limit)
	} else {
		rows, err = m.db.QueryContext(ctx, `SELECT `+cols+` FROM jobs WHERE owner = ? ORDER BY seq DESC LIMIT ?`, owner, limit)
	}
	if err != nil {
		return nil, err
	}
	l, err := scanJobs(rows)
	if err != nil {
		return nil, err
	}
	m.mu.Lock()
	for i := range l {
		if r, ok := m.running[l[i].ID]; ok {
			l[i] = r.job
		}
	}
	m.mu.Unlock()
	return l, nil
}

// Cancel 取消任務：排隊中的立即變為 canceled；執行中的會通知處理器停止，回傳時可能仍是 running。
func (m *Manager) Cancel(ctx context.Context, id string) (Job, error) {
	// claimMu 確保任務不會在「已從資料庫取出、尚未登記為執行中」的空窗被取消。
	m.claimMu.Lock()
	defer m.claimMu.Unlock()
	m.mu.Lock()
	if r, ok := m.running[id]; ok {
		r.cancel(errUserCancel)
		j := r.job
		m.mu.Unlock()
		return j, nil
	}
	m.mu.Unlock()
	now := m.now()
	res, err := m.db.ExecContext(ctx, `UPDATE jobs SET state = ?, updated_at = ? WHERE id = ? AND state = ?`,
		StateCanceled, now.UnixNano(), id, StateQueued)
	if err != nil {
		return Job{}, err
	}
	j, err := m.Get(ctx, id)
	if err != nil {
		return Job{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return j, ErrFinished
	}
	m.publish(j)
	return j, nil
}

func (m *Manager) poke() {
	select {
	case m.wake <- struct{}{}:
	default:
	}
}

func (m *Manager) publish(j Job) { m.bus.Publish(UpdateTopic, j) }

func (m *Manager) loop(ctx context.Context) {
	defer m.wg.Done()
	for {
		m.dispatch(ctx)
		select {
		case <-ctx.Done():
			return
		case <-m.wake:
		}
	}
}

// dispatch 在併發上限內啟動排隊中的任務。
func (m *Manager) dispatch(ctx context.Context) {
	for ctx.Err() == nil {
		m.mu.Lock()
		free := m.concurrency - len(m.running)
		m.mu.Unlock()
		if free <= 0 {
			return
		}
		m.claimMu.Lock()
		j, ok, err := m.claim(ctx)
		if err != nil || !ok {
			m.claimMu.Unlock()
			if err != nil && ctx.Err() == nil {
				m.logger.Error("claim job", "err", err)
			}
			return
		}
		m.start(ctx, j)
		m.claimMu.Unlock()
	}
}

// claim 以交易把最舊的 queued 任務改為 running。
func (m *Manager) claim(ctx context.Context) (Job, bool, error) {
	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return Job{}, false, err
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, `SELECT `+cols+` FROM jobs WHERE state = ? ORDER BY seq LIMIT 1`, StateQueued)
	if err != nil {
		return Job{}, false, err
	}
	l, err := scanJobs(rows)
	if err != nil || len(l) == 0 {
		return Job{}, false, err
	}
	j := l[0]
	j.State, j.Progress, j.Message, j.UpdatedAt = StateRunning, 0, "", m.now()
	if _, err := tx.ExecContext(ctx, `UPDATE jobs SET state = ?, progress = 0, message = '', updated_at = ? WHERE id = ?`,
		j.State, j.UpdatedAt.UnixNano(), j.ID); err != nil {
		return Job{}, false, err
	}
	return j, true, tx.Commit()
}

func (m *Manager) start(ctx context.Context, j Job) {
	m.mu.Lock()
	h := m.handlers[j.Type]
	jctx, cancel := context.WithCancelCause(ctx)
	r := &run{cancel: cancel, job: j, saved: m.now()}
	m.running[j.ID] = r
	m.wg.Add(1)
	m.mu.Unlock()
	m.publish(j)

	go func() {
		defer m.wg.Done()
		defer cancel(nil)
		res, err := m.execute(jctx, h, j, r)
		m.finish(jctx, r, res, err)
	}()
}

func (m *Manager) execute(ctx context.Context, h Handler, j Job, r *run) (res any, err error) {
	if h == nil {
		return nil, ErrUnknownType // 處理器已不存在（例如版本更新後移除）
	}
	defer func() {
		if p := recover(); p != nil {
			m.logger.Error("job handler panicked", "job", j.ID, "type", j.Type, "panic", fmt.Sprint(p))
			err = errors.New("internal error")
		}
	}()
	report := func(progress float64, msg string) {
		progress = min(max(progress, 0), 1)
		if len(msg) > maxMessageLen {
			msg = truncate(msg, maxMessageLen)
		}
		m.mu.Lock()
		r.job.Progress, r.job.Message, r.job.UpdatedAt = progress, msg, m.now()
		snap := r.job
		persist := m.now().Sub(r.saved) >= persistEvery
		if persist {
			r.saved = m.now()
		}
		m.mu.Unlock()
		if persist {
			_, _ = m.db.ExecContext(context.WithoutCancel(ctx), `UPDATE jobs SET progress = ?, message = ?, updated_at = ? WHERE id = ?`,
				snap.Progress, snap.Message, snap.UpdatedAt.UnixNano(), snap.ID)
		}
		m.publish(snap)
	}
	return h(ctx, j, report)
}

func (m *Manager) finish(ctx context.Context, r *run, res any, err error) {
	m.mu.Lock()
	j := r.job
	m.mu.Unlock()
	cause := context.Cause(ctx)
	switch {
	case err == nil:
		j.State, j.Progress = StateSucceeded, 1
		if res != nil {
			b, merr := json.Marshal(res)
			if merr != nil || len(b) > maxResultBytes {
				j.State, j.Error = StateFailed, "result too large or not serializable"
			} else {
				j.Result = b
			}
		}
	case errors.Is(cause, errUserCancel):
		j.State, j.Error = StateCanceled, ""
	case ctx.Err() != nil:
		// 服務關閉：保持 queued，下次啟動重新執行。
		j.State, j.Progress, j.Message = StateQueued, 0, "interrupted by shutdown"
	default:
		j.State, j.Error = StateFailed, truncate(err.Error(), maxMessageLen)
	}
	j.UpdatedAt = m.now()
	if _, dberr := m.db.ExecContext(context.Background(), `UPDATE jobs SET state = ?, progress = ?, message = ?, result = ?, error = ?, updated_at = ? WHERE id = ?`,
		j.State, j.Progress, j.Message, string(j.Result), j.Error, j.UpdatedAt.UnixNano(), j.ID); dberr != nil {
		m.logger.Error("save job", "job", j.ID, "err", dberr)
	}
	m.mu.Lock()
	delete(m.running, j.ID)
	m.mu.Unlock()
	m.publish(j)
	m.poke()
}

func truncate(s string, n int) string {
	if len(s) > n {
		return strings.ToValidUTF8(s[:n], "")
	}
	return s
}

const cols = `id, owner, type, params, state, progress, message, result, error, created_at, updated_at`

func scanJobs(rows *sql.Rows) ([]Job, error) {
	defer rows.Close()
	var out []Job
	for rows.Next() {
		var j Job
		var params, result string
		var created, updated int64
		if err := rows.Scan(&j.ID, &j.Owner, &j.Type, &params, &j.State, &j.Progress, &j.Message, &result, &j.Error, &created, &updated); err != nil {
			return nil, err
		}
		j.Params = json.RawMessage(params)
		if result != "" {
			j.Result = json.RawMessage(result)
		}
		j.CreatedAt, j.UpdatedAt = time.Unix(0, created), time.Unix(0, updated)
		out = append(out, j)
	}
	return out, rows.Err()
}
