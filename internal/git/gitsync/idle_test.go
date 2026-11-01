package gitsync

import (
	"context"
	"fmt"
	"os"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

func rssKB(t *testing.T) int {
	t.Helper()
	b, err := os.ReadFile("/proc/self/statm")
	if err != nil {
		t.Skip("no /proc")
	}
	f := strings.Fields(string(b))
	pages, _ := strconv.Atoi(f[1])
	return pages * os.Getpagesize() / 1024
}

func cpuSeconds(who int) float64 {
	var ru syscall.Rusage
	_ = syscall.Getrusage(who, &ru)
	return float64(ru.Utime.Sec) + float64(ru.Utime.Usec)/1e6 + float64(ru.Stime.Sec) + float64(ru.Stime.Usec)/1e6
}

func openFDs() int {
	ents, _ := os.ReadDir("/proc/self/fd")
	return len(ents)
}

// TestGenuineMinimumIntervalE2E 用真正的最小間隔（30 秒、不縮短）驗證「遠端有新 commit 後，在 interval 內同步到本機」。
func TestGenuineMinimumIntervalE2E(t *testing.T) {
	if testing.Short() {
		t.Skip("takes ~35 seconds")
	}
	cfg := Config{AllowHTTP: true, AllowPrivateHosts: true} // MinInterval 取預設 30s
	e := newEnv(t, envOpts{cfg: cfg})
	_, work := e.newRemote("thirty")
	s := e.create(alice, CreateInput{Name: "thirty", URL: "repos:/thirty.git", Dest: "user:/work/thirty", Mode: ModeTrack, IntervalSeconds: 30, AutoPull: true})
	mirror := e.create(alice, CreateInput{Name: "thirty-mirror", URL: "repos:/thirty.git", Dest: "user:/work/thirty.git", Mode: ModeMirror, IntervalSeconds: 30})
	newHead := e.commit(work, "x", "x\n", "pushed with the default minimum interval")
	gitCmd(t, work, "push", "origin", "HEAD:main")
	start := time.Now()
	local := e.localPath("alice", "work/thirty")
	mlocal := e.localPath("alice", "work/thirty.git")
	var tracked, mirrored time.Duration
	waitFor(t, 45*time.Second, "both syncs to receive the commit", func() bool {
		if tracked == 0 && headOf(t, local) == newHead {
			tracked = time.Since(start)
		}
		if mirrored == 0 && gitCmd(t, mlocal, "rev-parse", "refs/heads/main") == newHead {
			mirrored = time.Since(start)
		}
		return tracked != 0 && mirrored != 0
	})
	t.Logf("with interval_seconds=30: track synced after %s, mirror after %s", tracked.Round(100*time.Millisecond), mirrored.Round(100*time.Millisecond))
	if tracked > 34*time.Second || mirrored > 34*time.Second {
		t.Fatalf("not synced within interval (+10%% jitter): track %s mirror %s", tracked, mirrored)
	}
	waitFor(t, 3*time.Second, "history", func() bool {
		for _, h := range e.history(alice, s.ID) {
			if h.Result == ResultUpdated && h.NewHead == newHead && h.NewCommits == 1 {
				return true
			}
		}
		return false
	})
	_ = mirror
}

// TestIdleOverhead 在 WEBOS_GIT_IDLE_MINUTES 設定時執行：20 個 sync（interval 30 秒）閒置輪詢，回報 RSS／CPU／fd 的變化。
func TestIdleOverhead(t *testing.T) {
	mins, _ := strconv.ParseFloat(os.Getenv("WEBOS_GIT_IDLE_MINUTES"), 64)
	if mins <= 0 {
		t.Skip("set WEBOS_GIT_IDLE_MINUTES to run")
	}
	cfg := Config{AllowHTTP: true, AllowPrivateHosts: true, Concurrency: 2}
	e := newEnv(t, envOpts{cfg: cfg})
	e.newRemote("idle")
	ctx := context.Background()
	for i := range 20 {
		mode := ModeTrack
		dest := fmt.Sprintf("user:/work/idle%02d", i)
		if i%2 == 1 {
			mode, dest = ModeMirror, dest+".git"
		}
		if _, _, err := e.m().Create(ctx, alice, CreateInput{Name: fmt.Sprintf("idle %d", i), URL: "repos:/idle.git", Dest: dest, Mode: mode, IntervalSeconds: 30, AutoPull: mode == ModeTrack}); err != nil {
			// 每位使用者的上限是 20，bob 分擔不需要；20 個剛好。
			t.Fatal(err)
		}
	}
	waitFor(t, 120*time.Second, "all 20 clones", func() bool {
		l, _ := e.m().List(ctx, alice)
		for _, s := range l {
			if s.State != StateIdle {
				return false
			}
		}
		return len(l) == 20
	})
	runtime.GC()
	rss0, fd0, g0 := rssKB(t), openFDs(), runtime.NumGoroutine()
	cpu0, ccpu0 := cpuSeconds(syscall.RUSAGE_SELF), cpuSeconds(syscall.RUSAGE_CHILDREN)
	c0 := e.m().Counts()
	var ms0 runtime.MemStats
	runtime.ReadMemStats(&ms0)
	start := time.Now()
	peak := rss0
	for time.Since(start) < time.Duration(mins*float64(time.Minute)) {
		time.Sleep(5 * time.Second)
		peak = max(peak, rssKB(t))
	}
	elapsed := time.Since(start)
	runtime.GC()
	rss1, fd1, g1 := rssKB(t), openFDs(), runtime.NumGoroutine()
	cpu1, ccpu1 := cpuSeconds(syscall.RUSAGE_SELF), cpuSeconds(syscall.RUSAGE_CHILDREN)
	c1 := e.m().Counts()
	var ms1 runtime.MemStats
	runtime.ReadMemStats(&ms1)
	t.Logf("20 syncs idle for %s: RSS %d -> %d KiB (peak %d, growth %+d KiB); heap in use %d -> %d KiB; goroutines %d -> %d; fds %d -> %d",
		elapsed.Round(time.Second), rss0, rss1, peak, rss1-rss0, ms0.HeapInuse/1024, ms1.HeapInuse/1024, g0, g1, fd0, fd1)
	t.Logf("service CPU %.2fs (%.3f%% of one core), git children CPU %.2fs (%.3f%%); ls-remote calls %d (expected ≈ %d), fetch calls %d, clone calls %d",
		cpu1-cpu0, 100*(cpu1-cpu0)/elapsed.Seconds(), ccpu1-ccpu0, 100*(ccpu1-ccpu0)/elapsed.Seconds(),
		c1["ls-remote"]-c0["ls-remote"], int(elapsed.Seconds()/30*20), c1["fetch"]-c0["fetch"], c1["clone"]-c0["clone"])
	if c1["fetch"] != c0["fetch"] {
		t.Fatal("idle polling performed fetches")
	}
	if g1 > g0+5 || fd1 > fd0+5 {
		t.Fatalf("goroutine or fd leak: goroutines %d -> %d, fds %d -> %d", g0, g1, fd0, fd1)
	}
}
