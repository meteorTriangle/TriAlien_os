package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"webos/internal/eventbus"
)

func open(t *testing.T, path string, conc int) *Manager {
	t.Helper()
	m, err := Open(context.Background(), path, Options{Concurrency: conc})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { m.Close() })
	return m
}

func newMgr(t *testing.T, conc int) *Manager {
	return open(t, filepath.Join(t.TempDir(), "jobs.db"), conc)
}

// waitState 輪詢直到任務進入指定狀態。
func waitState(t *testing.T, m *Manager, id string, want State) Job {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		j, err := m.Get(context.Background(), id)
		if err != nil {
			t.Fatal(err)
		}
		if j.State == want {
			return j
		}
		if time.Now().After(deadline) {
			t.Fatalf("job %s state = %s, want %s", id, j.State, want)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// blocker 是會阻塞到 release 或 ctx 取消的處理器。
type blocker struct {
	release chan struct{}
	active  atomic.Int32
	peak    atomic.Int32
}

func newBlocker() *blocker { return &blocker{release: make(chan struct{})} }

func (b *blocker) handler(ctx context.Context, j Job, _ Report) (any, error) {
	n := b.active.Add(1)
	defer b.active.Add(-1)
	for {
		p := b.peak.Load()
		if n <= p || b.peak.CompareAndSwap(p, n) {
			break
		}
	}
	select {
	case <-b.release:
		return "done", nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func TestSubmitValidation(t *testing.T) {
	m := newMgr(t, 1)
	m.Register("ok", func(context.Context, Job, Report) (any, error) { return nil, nil })
	ctx := context.Background()
	if _, err := m.Submit(ctx, "alice", "nope", nil); !errors.Is(err, ErrUnknownType) {
		t.Fatalf("unknown type: %v", err)
	}
	for _, p := range []string{"{", "not json", strings.Repeat(" ", maxParamsBytes+1)} {
		if _, err := m.Submit(ctx, "alice", "ok", json.RawMessage(p)); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("params %.10q: %v", p, err)
		}
	}
	if _, err := m.Submit(ctx, "", "ok", nil); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("empty owner: %v", err)
	}
	j, err := m.Submit(ctx, "alice", "ok", nil)
	if err != nil || j.State != StateQueued || string(j.Params) != "null" || len(j.ID) != 32 {
		t.Fatalf("submit = %+v, %v", j, err)
	}
	if _, err := m.Get(ctx, "missing"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("get missing: %v", err)
	}
}

func TestRegisterInvalidTypePanics(t *testing.T) {
	m := newMgr(t, 1)
	for _, typ := range []string{"", "A", "a..b", "a b", "../x"} {
		func() {
			defer func() {
				if recover() == nil {
					t.Errorf("Register(%q) did not panic", typ)
				}
			}()
			m.Register(typ, nil)
		}()
	}
	m.Register("demo.sleep", DemoSleep)
	if got := m.Types(); len(got) != 1 || got[0] != "demo.sleep" {
		t.Fatalf("types = %v", got)
	}
}

func TestRunSuccessAndResult(t *testing.T) {
	m := newMgr(t, 1)
	m.Register("echo", func(_ context.Context, j Job, r Report) (any, error) {
		r(0.5, "half")
		var v any
		json.Unmarshal(j.Params, &v)
		return map[string]any{"got": v}, nil
	})
	m.Register("fail", func(context.Context, Job, Report) (any, error) { return nil, errors.New("boom") })
	m.Register("panic", func(context.Context, Job, Report) (any, error) { panic("secret detail") })
	m.Register("huge", func(context.Context, Job, Report) (any, error) { return strings.Repeat("x", maxResultBytes), nil })
	m.Register("badresult", func(context.Context, Job, Report) (any, error) { return func() {}, nil })
	if err := m.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := m.Start(context.Background()); err == nil {
		t.Fatal("second Start succeeded")
	}
	ctx := context.Background()
	j, _ := m.Submit(ctx, "alice", "echo", json.RawMessage(`{"a":1}`))
	j = waitState(t, m, j.ID, StateSucceeded)
	if string(j.Result) != `{"got":{"a":1}}` || j.Progress != 1 {
		t.Fatalf("result = %s progress %v", j.Result, j.Progress)
	}
	j, _ = m.Submit(ctx, "alice", "fail", nil)
	if j = waitState(t, m, j.ID, StateFailed); j.Error != "boom" {
		t.Fatalf("error = %q", j.Error)
	}
	j, _ = m.Submit(ctx, "alice", "panic", nil)
	if j = waitState(t, m, j.ID, StateFailed); j.Error != "internal error" {
		t.Fatalf("panic error leaked: %q", j.Error)
	}
	for _, typ := range []string{"huge", "badresult"} {
		j, _ = m.Submit(ctx, "alice", typ, nil)
		if j = waitState(t, m, j.ID, StateFailed); len(j.Result) != 0 {
			t.Fatalf("%s result stored", typ)
		}
	}
}

func TestConcurrencyLimit(t *testing.T) {
	m := newMgr(t, 2)
	b := newBlocker()
	m.Register("block", b.handler)
	m.Start(context.Background())
	var ids []string
	for range 5 {
		j, err := m.Submit(context.Background(), "alice", "block", nil)
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, j.ID)
	}
	waitState(t, m, ids[0], StateRunning)
	waitState(t, m, ids[1], StateRunning)
	time.Sleep(100 * time.Millisecond)
	if j, _ := m.Get(context.Background(), ids[2]); j.State != StateQueued {
		t.Fatalf("third job state = %s", j.State)
	}
	close(b.release)
	for _, id := range ids {
		waitState(t, m, id, StateSucceeded)
	}
	if p := b.peak.Load(); p != 2 {
		t.Fatalf("peak concurrency = %d", p)
	}
}

func TestCancelQueuedAndRunning(t *testing.T) {
	m := newMgr(t, 1)
	b := newBlocker()
	m.Register("block", b.handler)
	m.Start(context.Background())
	ctx := context.Background()
	run, _ := m.Submit(ctx, "alice", "block", nil)
	queued, _ := m.Submit(ctx, "alice", "block", nil)
	waitState(t, m, run.ID, StateRunning)

	j, err := m.Cancel(ctx, queued.ID)
	if err != nil || j.State != StateCanceled {
		t.Fatalf("cancel queued = %+v, %v", j, err)
	}
	if _, err := m.Cancel(ctx, run.ID); err != nil {
		t.Fatal(err)
	}
	waitState(t, m, run.ID, StateCanceled)
	if _, err := m.Cancel(ctx, run.ID); !errors.Is(err, ErrFinished) {
		t.Fatalf("cancel finished: %v", err)
	}
	if _, err := m.Cancel(ctx, "missing"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("cancel missing: %v", err)
	}
	// 被取消的排隊任務不得再被執行
	time.Sleep(100 * time.Millisecond)
	if j, _ := m.Get(ctx, queued.ID); j.State != StateCanceled {
		t.Fatalf("queued job state = %s", j.State)
	}
}

func TestCancelRace(t *testing.T) {
	m := newMgr(t, 4)
	m.Register("quick", func(ctx context.Context, _ Job, _ Report) (any, error) {
		select {
		case <-time.After(time.Millisecond):
			return nil, nil
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	})
	m.Start(context.Background())
	ctx := context.Background()
	var wg sync.WaitGroup
	for range 40 {
		j, _ := m.Submit(ctx, "alice", "quick", nil)
		wg.Go(func() {
			if _, err := m.Cancel(ctx, j.ID); err != nil && !errors.Is(err, ErrFinished) {
				t.Errorf("cancel: %v", err)
			}
			deadline := time.Now().Add(10 * time.Second)
			for time.Now().Before(deadline) {
				if g, _ := m.Get(ctx, j.ID); g.State.Terminal() {
					return
				}
				time.Sleep(5 * time.Millisecond)
			}
			t.Errorf("job %s never finished", j.ID)
		})
	}
	wg.Wait()
}

func TestProgressPublishedAndThrottled(t *testing.T) {
	bus := eventbus.New()
	defer bus.Close()
	var now atomic.Int64
	now.Store(time.Unix(1000, 0).UnixNano())
	m, err := Open(context.Background(), filepath.Join(t.TempDir(), "j.db"), Options{
		Bus: bus, Now: func() time.Time { return time.Unix(0, now.Load()) },
	})
	if err != nil {
		t.Fatal(err)
	}
	defer m.Close()
	step := make(chan float64)
	ack := make(chan struct{})
	m.Register("steps", func(ctx context.Context, _ Job, r Report) (any, error) {
		for p := range step {
			r(p, strings.Repeat("é", maxMessageLen))
			ack <- struct{}{}
		}
		return nil, nil
	})
	sub := bus.Subscribe(eventbus.SubscribeOptions{Topics: []string{UpdateTopic}, Buffer: 64})
	defer sub.Close()
	m.Start(context.Background())
	j, _ := m.Submit(context.Background(), "alice", "steps", nil)
	waitState(t, m, j.ID, StateRunning)

	step <- 0.25 // 未滿 1 秒：只更新記憶體並發布
	<-ack
	g, _ := m.Get(context.Background(), j.ID)
	if g.Progress != 0.25 || len(g.Message) > maxMessageLen || !strings.HasPrefix(g.Message, "é") {
		t.Fatalf("progress %v msg len %d", g.Progress, len(g.Message))
	}
	var dbProgress float64
	m.db.QueryRow(`SELECT progress FROM jobs WHERE id = ?`, j.ID).Scan(&dbProgress)
	if dbProgress != 0 {
		t.Fatalf("progress persisted too early: %v", dbProgress)
	}
	now.Add(int64(2 * time.Second))
	step <- 7 // 超出範圍會被夾住；超過 1 秒會寫入資料庫
	<-ack
	m.db.QueryRow(`SELECT progress FROM jobs WHERE id = ?`, j.ID).Scan(&dbProgress)
	if dbProgress != 1 {
		t.Fatalf("db progress = %v", dbProgress)
	}
	close(step)
	waitState(t, m, j.ID, StateSucceeded)

	var states []State
	var progresses []float64
	timeout := time.After(5 * time.Second)
	for len(states) == 0 || states[len(states)-1] != StateSucceeded {
		select {
		case msg := <-sub.C():
			u := msg.Data.(Job)
			states = append(states, u.State)
			progresses = append(progresses, u.Progress)
		case <-timeout:
			t.Fatalf("updates = %v", states)
		}
	}
	want := []State{StateQueued, StateRunning, StateRunning, StateRunning, StateSucceeded}
	if len(states) != len(want) {
		t.Fatalf("states = %v", states)
	}
	for i := range want {
		if states[i] != want[i] {
			t.Fatalf("states = %v", states)
		}
	}
	if progresses[2] != 0.25 || progresses[3] != 1 {
		t.Fatalf("progresses = %v", progresses)
	}
}

func TestRestartRecovery(t *testing.T) {
	path := filepath.Join(t.TempDir(), "jobs.db")
	m1, err := Open(context.Background(), path, Options{})
	if err != nil {
		t.Fatal(err)
	}
	b := newBlocker()
	m1.Register("block", b.handler)
	m1.Start(context.Background())
	running, _ := m1.Submit(context.Background(), "alice", "block", nil)
	queued, _ := m1.Submit(context.Background(), "alice", "block", nil)
	waitState(t, m1, running.ID, StateRunning)
	if err := m1.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := m1.Submit(context.Background(), "alice", "block", nil); !errors.Is(err, ErrClosed) {
		t.Fatalf("submit after close: %v", err)
	}
	// 模擬當機：把任務標成 running 後不經 Close 結束
	m2, _ := Open(context.Background(), path, Options{})
	if j, _ := m2.Get(context.Background(), running.ID); j.State != StateQueued || j.Message != "interrupted by shutdown" {
		t.Fatalf("after close = %+v", j)
	}
	m2.db.Exec(`UPDATE jobs SET state = 'running' WHERE id = ?`, running.ID)
	m2.db.Close()

	m3 := open(t, path, 2)
	done := make(chan string, 2)
	m3.Register("block", func(_ context.Context, j Job, _ Report) (any, error) { done <- j.ID; return nil, nil })
	if err := m3.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	waitState(t, m3, running.ID, StateSucceeded)
	waitState(t, m3, queued.ID, StateSucceeded)
}

func TestMissingHandlerFails(t *testing.T) {
	path := filepath.Join(t.TempDir(), "jobs.db")
	m1, _ := Open(context.Background(), path, Options{})
	m1.Register("old", func(context.Context, Job, Report) (any, error) { return nil, nil })
	j, _ := m1.Submit(context.Background(), "alice", "old", nil)
	m1.Close()
	m2 := open(t, path, 1)
	m2.Start(context.Background())
	if g := waitState(t, m2, j.ID, StateFailed); g.Error == "" {
		t.Fatal("no error")
	}
}

func TestListOrderOwnerLimit(t *testing.T) {
	m := newMgr(t, 1)
	m.Register("noop", func(context.Context, Job, Report) (any, error) { return nil, nil })
	ctx := context.Background()
	var last string
	for i := range 5 {
		owner := "alice"
		if i%2 == 1 {
			owner = "bob"
		}
		j, _ := m.Submit(ctx, owner, "noop", nil)
		last = j.ID
	}
	all, _ := m.List(ctx, "", 0)
	if len(all) != 5 || all[0].ID != last {
		t.Fatalf("all = %d first %s", len(all), all[0].ID)
	}
	a, _ := m.List(ctx, "alice", 0)
	if len(a) != 3 {
		t.Fatalf("alice = %d", len(a))
	}
	for _, j := range a {
		if j.Owner != "alice" {
			t.Fatal("foreign job listed")
		}
	}
	if l, _ := m.List(ctx, "", 2); len(l) != 2 {
		t.Fatalf("limit = %d", len(l))
	}
}

func TestSlowHandlerIgnoringCancelStillCanceled(t *testing.T) {
	m := newMgr(t, 1)
	release := make(chan struct{})
	m.Register("stubborn", func(context.Context, Job, Report) (any, error) { <-release; return nil, errors.New("late") })
	m.Start(context.Background())
	j, _ := m.Submit(context.Background(), "alice", "stubborn", nil)
	waitState(t, m, j.ID, StateRunning)
	m.Cancel(context.Background(), j.ID)
	time.Sleep(50 * time.Millisecond)
	if g, _ := m.Get(context.Background(), j.ID); g.State != StateRunning {
		t.Fatalf("state before handler returns = %s", g.State)
	}
	close(release)
	waitState(t, m, j.ID, StateCanceled)
}

func TestDemoSleep(t *testing.T) {
	var reports []float64
	r := func(p float64, _ string) { reports = append(reports, p) }
	j := Job{Params: json.RawMessage(`{"seconds":0.35}`)}
	res, err := DemoSleep(context.Background(), j, r)
	if err != nil || res.(map[string]any)["slept_seconds"] != 0.35 {
		t.Fatalf("res %v err %v", res, err)
	}
	if len(reports) < 3 || reports[len(reports)-1] < reports[0] {
		t.Fatalf("reports = %v", reports)
	}
	for _, p := range []string{`{}`, `{"seconds":-1}`, `{"seconds":3601}`, `null`, `"x"`} {
		if _, err := DemoSleep(context.Background(), Job{Params: json.RawMessage(p)}, r); err == nil {
			t.Fatalf("params %s accepted", p)
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	go func() { time.Sleep(150 * time.Millisecond); cancel() }()
	start := time.Now()
	if _, err := DemoSleep(ctx, Job{Params: json.RawMessage(`{"seconds":60}`)}, r); !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v", err)
	}
	if time.Since(start) > 2*time.Second {
		t.Fatal("cancel not honored promptly")
	}
}

func TestPurgeRemovesOnlyOldFinishedJobs(t *testing.T) {
	var now atomic.Int64
	now.Store(time.Unix(1000, 0).UnixNano())
	m, err := Open(context.Background(), filepath.Join(t.TempDir(), "j.db"), Options{
		Concurrency: 2, Now: func() time.Time { return time.Unix(0, now.Load()) },
	})
	if err != nil {
		t.Fatal(err)
	}
	defer m.Close()
	block := make(chan struct{})
	defer func() {
		select {
		case <-block:
		default:
			close(block)
		}
	}()
	m.Register("fast", func(context.Context, Job, Report) (any, error) { return nil, nil })
	m.Register("slow", func(ctx context.Context, _ Job, _ Report) (any, error) {
		select {
		case <-block:
		case <-ctx.Done():
		}
		return nil, nil
	})
	m.Start(context.Background())
	old, _ := m.Submit(context.Background(), "alice", "fast", nil)
	waitState(t, m, old.ID, StateSucceeded)
	running, _ := m.Submit(context.Background(), "alice", "slow", nil)
	waitState(t, m, running.ID, StateRunning)

	// 時間過了 2 小時；之後才完成的任務不能被清掉。
	now.Add(int64(2 * time.Hour))
	fresh, _ := m.Submit(context.Background(), "alice", "fast", nil)
	waitState(t, m, fresh.ID, StateSucceeded)
	n, err := m.Purge(context.Background(), time.Hour)
	if err != nil || n != 1 {
		t.Fatalf("purged %d, %v", n, err)
	}
	if _, err := m.Get(context.Background(), old.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("old job still there: %v", err)
	}
	for _, id := range []string{running.ID, fresh.ID} {
		if _, err := m.Get(context.Background(), id); err != nil {
			t.Fatalf("%s: %v", id, err)
		}
	}
}
