package auth

import (
	"fmt"
	"testing"
	"time"
)

type fakeClock struct{ t time.Time }

func (c *fakeClock) now() time.Time          { return c.t }
func (c *fakeClock) advance(d time.Duration) { c.t = c.t.Add(d) }

func newFakeClock() *fakeClock { return &fakeClock{t: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)} }

func TestThrottleExponentialBackoff(t *testing.T) {
	c := newFakeClock()
	th := newThrottle(3, time.Second, 10*time.Second, c.now)
	for i := 0; i < 2; i++ {
		th.fail("k")
		if w := th.wait("k"); w != 0 {
			t.Fatalf("locked after %d failures: %v", i+1, w)
		}
	}
	want := []time.Duration{1, 2, 4, 8, 10, 10}
	for i, w := range want {
		th.fail("k")
		if got := th.wait("k"); got != w*time.Second {
			t.Fatalf("step %d: wait = %v, want %v", i, got, w*time.Second)
		}
	}
	c.advance(10 * time.Second)
	if w := th.wait("k"); w != 0 {
		t.Fatalf("still locked: %v", w)
	}
	if w := th.wait("other"); w != 0 {
		t.Fatal("other key affected")
	}
	th.reset("k")
	th.fail("k")
	if w := th.wait("k"); w != 0 {
		t.Fatal("reset did not clear failures")
	}
}

func TestThrottleDecay(t *testing.T) {
	c := newFakeClock()
	th := newThrottle(2, time.Second, 5*time.Second, c.now)
	th.fail("k")
	c.advance(time.Hour)
	th.fail("k") // 很久之後的失敗重新計算
	if w := th.wait("k"); w != 0 {
		t.Fatalf("wait = %v", w)
	}
}

func TestThrottleHugeExponentCapped(t *testing.T) {
	c := newFakeClock()
	th := newThrottle(1, time.Second, time.Minute, c.now)
	for i := 0; i < 100; i++ {
		th.fail("k")
	}
	if w := th.wait("k"); w != time.Minute {
		t.Fatalf("wait = %v", w)
	}
}

func TestThrottlePruneKeepsLockedEntries(t *testing.T) {
	c := newFakeClock()
	th := newThrottle(1, time.Minute, time.Hour, c.now)
	th.fail("victim") // 鎖定中
	for i := 0; len(th.entries) < maxThrottleEntries; i++ {
		th.entries[fmt.Sprint("junk", i)] = &throttleEntry{failures: 0, last: c.t}
	}
	th.fail("new-key") // 觸發 prune
	if th.wait("victim") == 0 {
		t.Fatal("locked entry evicted")
	}
	if _, ok := th.entries["new-key"]; !ok {
		t.Fatal("new key not tracked after prune")
	}
	if len(th.entries) != 2 {
		t.Fatalf("entries = %d", len(th.entries))
	}

	// 全部都在鎖定中：不再新增。
	clear(th.entries)
	for i := 0; i < maxThrottleEntries; i++ {
		th.entries[fmt.Sprint("locked", i)] = &throttleEntry{failures: 5, lockedUntil: c.t.Add(time.Hour), last: c.t}
	}
	th.fail("another")
	if _, ok := th.entries["another"]; ok || len(th.entries) != maxThrottleEntries {
		t.Fatal("map grew past limit")
	}
}
