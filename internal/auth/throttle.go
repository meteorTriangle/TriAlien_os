package auth

import (
	"sync"
	"time"
)

const maxThrottleEntries = 100_000

// throttle 記錄每個鍵（帳號或 IP）的連續失敗次數。失敗次數達 maxFailures 後，
// 每次失敗的鎖定時間為 base·2^(n-maxFailures)，上限 maxLock。
type throttle struct {
	mu          sync.Mutex
	entries     map[string]*throttleEntry
	maxFailures int
	base, max   time.Duration
	now         func() time.Time
}

type throttleEntry struct {
	failures    int
	lockedUntil time.Time
	last        time.Time
}

func newThrottle(maxFailures int, base, maxLock time.Duration, now func() time.Time) *throttle {
	return &throttle{
		entries: map[string]*throttleEntry{}, maxFailures: maxFailures,
		base: base, max: maxLock, now: now,
	}
}

// wait 回傳 key 仍需等待的時間（0 表示可嘗試）。
func (t *throttle) wait(key string) time.Duration {
	t.mu.Lock()
	defer t.mu.Unlock()
	e := t.entries[key]
	if e == nil {
		return 0
	}
	return max(0, e.lockedUntil.Sub(t.now()))
}

// fail 記錄一次失敗。
func (t *throttle) fail(key string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	now := t.now()
	e := t.entries[key]
	if e == nil {
		if len(t.entries) >= maxThrottleEntries {
			t.prune(now)
			if len(t.entries) >= maxThrottleEntries {
				return // 全部都在鎖定中：不再追蹤新鍵
			}
		}
		e = &throttleEntry{}
		t.entries[key] = e
	}
	if now.After(e.lockedUntil) && now.Sub(e.last) > t.max {
		e.failures = 0 // 長時間沒有失敗則重新計算
	}
	e.failures++
	e.last = now
	if n := e.failures - t.maxFailures; n >= 0 {
		d := t.max
		if n < 30 {
			d = min(t.base<<n, t.max)
		}
		e.lockedUntil = now.Add(d)
	}
}

// reset 清除 key 的失敗紀錄（登入成功時）。
func (t *throttle) reset(key string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	delete(t.entries, key)
}

// prune 移除已解鎖且閒置超過 maxLock 的紀錄；若仍過多，再移除未鎖定的紀錄。
// 鎖定中的紀錄永遠保留，攻擊者無法以大量新鍵擠掉對目標帳號的鎖定。
func (t *throttle) prune(now time.Time) {
	for k, e := range t.entries {
		if now.After(e.lockedUntil) && now.Sub(e.last) > t.max {
			delete(t.entries, k)
		}
	}
	if len(t.entries) >= maxThrottleEntries {
		for k, e := range t.entries {
			if now.After(e.lockedUntil) {
				delete(t.entries, k)
			}
		}
	}
}
