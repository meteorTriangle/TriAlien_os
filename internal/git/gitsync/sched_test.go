package gitsync

import (
	"context"
	"sync"
	"testing"
	"time"
)

type firedLog struct {
	mu  sync.Mutex
	ids []string
}

func (f *firedLog) add(id string) { f.mu.Lock(); f.ids = append(f.ids, id); f.mu.Unlock() }
func (f *firedLog) get() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.ids...)
}

// settle 等排程 goroutine 處理完目前可做的事（它會阻塞在 timer／wake 上）。
func settle() { time.Sleep(30 * time.Millisecond) }

func TestSchedulerFiresInDueOrderWithoutPolling(t *testing.T) {
	clk := &fakeClock{now: time.Unix(1_000_000, 0)}
	var fl firedLog
	s := NewScheduler(clk, fl.add)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { s.Run(ctx); close(done) }()
	defer func() { cancel(); <-done }()

	s.Schedule("c", clk.now.Add(30*time.Second))
	s.Schedule("a", clk.now.Add(10*time.Second))
	s.Schedule("b", clk.now.Add(20*time.Second))
	settle()
	if got := fl.get(); len(got) != 0 {
		t.Fatalf("fired early: %v", got)
	}
	// 睡眠中的排程器不會自己醒來：timer 數量不隨實際時間增加。
	n0 := clk.timerCount()
	time.Sleep(200 * time.Millisecond)
	if n := clk.timerCount(); n != n0 {
		t.Fatalf("scheduler created %d timers while idle (busy polling)", n-n0)
	}
	clk.advance(10 * time.Second)
	settle()
	if got := fl.get(); len(got) != 1 || got[0] != "a" {
		t.Fatalf("after 10s: %v", got)
	}
	clk.advance(25 * time.Second) // now +35s：b 與 c 都到期，依到期順序
	settle()
	if got := fl.get(); len(got) != 3 || got[1] != "b" || got[2] != "c" {
		t.Fatalf("after 35s: %v", got)
	}
	if s.Len() != 0 {
		t.Fatalf("%d items left", s.Len())
	}
}

func TestSchedulerRescheduleAndCancel(t *testing.T) {
	clk := &fakeClock{now: time.Unix(1_000_000, 0)}
	var fl firedLog
	s := NewScheduler(clk, fl.add)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { s.Run(ctx); close(done) }()
	defer func() { cancel(); <-done }()

	s.Schedule("x", clk.now.Add(time.Hour))
	s.Schedule("y", clk.now.Add(time.Hour))
	settle()
	s.Schedule("x", clk.now.Add(5*time.Second)) // 提前
	s.Cancel("y")
	settle()
	clk.advance(5 * time.Second)
	settle()
	if got := fl.get(); len(got) != 1 || got[0] != "x" {
		t.Fatalf("got %v", got)
	}
	clk.advance(2 * time.Hour)
	settle()
	if got := fl.get(); len(got) != 1 {
		t.Fatalf("cancelled item fired: %v", got)
	}
	// 過去的時間立刻觸發。
	s.Schedule("z", clk.now.Add(-time.Second))
	settle()
	if got := fl.get(); len(got) != 2 || got[1] != "z" {
		t.Fatalf("past due: %v", got)
	}
}

func TestSchedulerStopsPromptly(t *testing.T) {
	clk := &fakeClock{now: time.Unix(1_000_000, 0)}
	s := NewScheduler(clk, func(string) {})
	s.Schedule("a", clk.now.Add(time.Hour))
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { s.Run(ctx); close(done) }()
	settle()
	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("Run did not return after cancel")
	}
}

func TestJitterAndBackoffBounds(t *testing.T) {
	iv := 30 * time.Second
	for _, r := range []float64{0, 0.25, 0.5, 0.999999} {
		d := NextDelay(iv, 0, func() float64 { return r })
		if d < 27*time.Second || d > 33*time.Second {
			t.Fatalf("success delay %s out of ±10%% of %s", d, iv)
		}
	}
	if d := NextDelay(iv, 0, func() float64 { return 0.5 }); d != iv {
		t.Fatalf("median jitter should be neutral: %s", d)
	}
	prev := time.Duration(0)
	for fails := 1; fails <= 12; fails++ {
		lo := NextDelay(iv, fails, func() float64 { return 0 })
		hi := NextDelay(iv, fails, func() float64 { return 0.999999 })
		if hi > time.Hour {
			t.Fatalf("fails=%d: delay %s exceeds the 1h cap", fails, hi)
		}
		want := min(iv<<fails, time.Hour)
		if lo < time.Duration(0.9*float64(want))-time.Millisecond && want < time.Hour {
			t.Fatalf("fails=%d: lo %s < 0.9×%s", fails, lo, want)
		}
		if lo < prev-time.Second && want < time.Hour {
			t.Fatalf("backoff not monotonic: %s after %s", lo, prev)
		}
		prev = lo
	}
	if d := NextDelay(iv, 1, func() float64 { return 0.5 }); d != 2*iv {
		t.Fatalf("first failure should double: %s", d)
	}
	if d := NextDelay(iv, 50, func() float64 { return 0.9 }); d > time.Hour || d < 54*time.Minute {
		t.Fatalf("capped delay %s", d)
	}
	// interval 本身超過 1 小時：以 interval 為上限，不縮短。
	if d := NextDelay(3*time.Hour, 5, func() float64 { return 0.5 }); d != 3*time.Hour {
		t.Fatalf("long interval backoff: %s", d)
	}
	// 實際亂數：多次取樣都在範圍內。
	for range 1000 {
		if d := NextDelay(iv, 0, nil); d < 27*time.Second || d > 33*time.Second {
			t.Fatalf("random jitter out of range: %s", d)
		}
	}
}
