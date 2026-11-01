package gitsync

import (
	"container/heap"
	"context"
	"math/rand/v2"
	"sync"
	"time"
)

// Clock 讓排程器可以在測試中使用假時鐘。
type Clock interface {
	Now() time.Time
	NewTimer(d time.Duration) Timer
}

// Timer 是 time.Timer 的最小介面。
type Timer interface {
	C() <-chan time.Time
	Stop() bool
}

type realClock struct{}

func (realClock) Now() time.Time                 { return time.Now() }
func (realClock) NewTimer(d time.Duration) Timer { return realTimer{time.NewTimer(d)} }

type realTimer struct{ t *time.Timer }

func (r realTimer) C() <-chan time.Time { return r.t.C }
func (r realTimer) Stop() bool          { return r.t.Stop() }

type schedItem struct {
	id  string
	at  time.Time
	idx int
}

type schedHeap []*schedItem

func (h schedHeap) Len() int           { return len(h) }
func (h schedHeap) Less(i, j int) bool { return h[i].at.Before(h[j].at) }
func (h schedHeap) Swap(i, j int) {
	h[i], h[j] = h[j], h[i]
	h[i].idx, h[j].idx = i, j
}
func (h *schedHeap) Push(x any) {
	it := x.(*schedItem)
	it.idx = len(*h)
	*h = append(*h, it)
}
func (h *schedHeap) Pop() any {
	old := *h
	n := len(old)
	it := old[n-1]
	old[n-1] = nil
	*h = old[:n-1]
	return it
}

// Scheduler 以最小堆積記錄每個 sync 的下次到期時間；單一 goroutine 睡到最近的到期時間才醒來，沒有輪詢。
// fire 在排程 goroutine 中呼叫，必須不阻塞（只放進工作佇列）。
type Scheduler struct {
	clock Clock
	fire  func(id string)

	mu    sync.Mutex
	h     schedHeap
	items map[string]*schedItem
	wake  chan struct{}
}

// NewScheduler 建立排程器；clock 為 nil 時用系統時鐘。
func NewScheduler(clock Clock, fire func(id string)) *Scheduler {
	if clock == nil {
		clock = realClock{}
	}
	return &Scheduler{clock: clock, fire: fire, items: map[string]*schedItem{}, wake: make(chan struct{}, 1)}
}

// Schedule 設定（或取代）id 的到期時間。
func (s *Scheduler) Schedule(id string, at time.Time) {
	s.mu.Lock()
	if it, ok := s.items[id]; ok {
		it.at = at
		heap.Fix(&s.h, it.idx)
	} else {
		it = &schedItem{id: id, at: at}
		s.items[id] = it
		heap.Push(&s.h, it)
	}
	s.mu.Unlock()
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

// Cancel 移除 id。
func (s *Scheduler) Cancel(id string) {
	s.mu.Lock()
	if it, ok := s.items[id]; ok {
		heap.Remove(&s.h, it.idx)
		delete(s.items, id)
	}
	s.mu.Unlock()
}

// Len 回傳排程中的項目數。
func (s *Scheduler) Len() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.h)
}

// Due 回傳 id 的到期時間（供測試與除錯）。
func (s *Scheduler) Due(id string) (time.Time, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	it, ok := s.items[id]
	if !ok {
		return time.Time{}, false
	}
	return it.at, true
}

// Run 執行排程迴圈，直到 ctx 結束。
func (s *Scheduler) Run(ctx context.Context) {
	for {
		s.mu.Lock()
		now := s.clock.Now()
		var due []string
		for len(s.h) > 0 && !s.h[0].at.After(now) {
			it := heap.Pop(&s.h).(*schedItem)
			delete(s.items, it.id)
			due = append(due, it.id)
		}
		var wait time.Duration
		has := len(s.h) > 0
		if has {
			wait = s.h[0].at.Sub(now)
		}
		s.mu.Unlock()
		for _, id := range due {
			s.fire(id)
		}
		if len(due) > 0 {
			continue
		}
		var tc <-chan time.Time
		var t Timer
		if has {
			t = s.clock.NewTimer(wait)
			tc = t.C()
		}
		select {
		case <-ctx.Done():
			if t != nil {
				t.Stop()
			}
			return
		case <-s.wake:
		case <-tc:
		}
		if t != nil {
			t.Stop()
		}
	}
}

// Jitter 回傳 d 乘上 [1-frac, 1+frac] 的隨機係數。
func Jitter(d time.Duration, frac float64, rnd func() float64) time.Duration {
	if rnd == nil {
		rnd = rand.Float64
	}
	return time.Duration(float64(d) * (1 + frac*(2*rnd()-1)))
}

const maxBackoff = time.Hour

// NextDelay 是一次執行後到下次執行的延遲：成功（fails==0）為 interval；失敗為 interval×2^fails，
// 上限 1 小時（interval 本身超過 1 小時則以 interval 為上限）；兩者都加 ±10% 抖動。
func NextDelay(interval time.Duration, fails int, rnd func() float64) time.Duration {
	d := interval
	if fails > 0 {
		limit := max(maxBackoff, interval)
		for i := 0; i < fails && d < limit; i++ {
			d *= 2
		}
		return min(Jitter(min(d, limit), 0.1, rnd), limit)
	}
	return Jitter(d, 0.1, rnd)
}
