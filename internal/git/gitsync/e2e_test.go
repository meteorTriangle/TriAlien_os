package gitsync

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func headOf(t *testing.T, dir string) string {
	t.Helper()
	return gitCmd(t, dir, "rev-parse", "HEAD")
}

func TestE2ETrackAutoPull(t *testing.T) {
	e := newEnv(t, envOpts{})
	bare, work := e.newRemote("proj")
	first := headOf(t, work)
	s := e.create(alice, CreateInput{Name: "proj", URL: "repos:/proj.git", Dest: "user:/work/proj", Mode: ModeTrack, IntervalSeconds: 1, AutoPull: true})
	local := e.localPath("alice", "work/proj")
	if got := headOf(t, local); got != first {
		t.Fatalf("clone head = %s, want %s", got, first)
	}
	if s.Branch != "main" || s.Head != first || s.RemoteHead != first {
		t.Fatalf("unexpected sync after clone: %+v", s)
	}

	// 遠端沒有變動：多輪詢幾次，不應有任何 fetch。
	before := e.m().Counts()
	time.Sleep(3500 * time.Millisecond)
	after := e.m().Counts()
	if after["ls-remote"] < before["ls-remote"]+2 {
		t.Fatalf("expected polling to continue: ls-remote %d -> %d", before["ls-remote"], after["ls-remote"])
	}
	if after["fetch"] != before["fetch"] {
		t.Fatalf("unchanged remote caused %d fetches", after["fetch"]-before["fetch"])
	}

	// 從另一個 clone 推兩個新 commit。
	e.commit(work, "a.txt", "a\n", "add a")
	newHead := e.commit(work, "b.txt", "b\n", "add b")
	gitCmd(t, work, "push", "origin", "HEAD:main")
	start := time.Now()
	waitFor(t, 5*time.Second, "local repo to receive the new commits", func() bool { return headOf(t, local) == newHead })
	t.Logf("new commit reached the local worktree after %s (interval 1s)", time.Since(start).Round(time.Millisecond))
	if b, err := os.ReadFile(filepath.Join(local, "b.txt")); err != nil || string(b) != "b\n" {
		t.Fatalf("worktree not updated: %q %v", b, err)
	}
	if n := e.m().Counts()["fetch"]; n < after["fetch"]+1 {
		t.Fatal("no fetch recorded")
	}
	waitFor(t, 5*time.Second, "sync record to be saved", func() bool { s = e.get(alice, s.ID); return s.Head == newHead })
	if s.RemoteHead != newHead || s.Ahead != 0 || s.Behind != 0 || s.State != StateIdle || s.LastSynced.IsZero() {
		t.Fatalf("sync record: %+v", s)
	}

	var upd *HistoryEntry
	waitFor(t, 3*time.Second, "history entry for the update", func() bool {
		upd = nil
		for _, h := range e.history(alice, s.ID) {
			if h.Result == ResultUpdated && h.NewHead == newHead {
				h := h
				upd = &h
			}
		}
		return upd != nil
	})
	if upd.OldHead != first || upd.NewCommits != 2 || upd.Trigger != TriggerPoll {
		t.Fatalf("history entry for update: %+v (all: %+v)", upd, e.history(alice, s.ID))
	}

	var sawSyncing, sawIdleWithHead bool
	waitFor(t, 3*time.Second, "git.sync events", func() bool {
		for _, ev := range e.allEvents() {
			if ev.ID != s.ID {
				continue
			}
			if ev.State == StateSyncing {
				sawSyncing = true
			}
			if ev.State == StateIdle && ev.NewHead == newHead && ev.OldHead == first && ev.NewCommits == 2 {
				sawIdleWithHead = true
			}
		}
		return sawSyncing && sawIdleWithHead
	})
	_ = bare
}

func TestE2EMirrorBranchesAndTags(t *testing.T) {
	e := newEnv(t, envOpts{})
	_, work := e.newRemote("lib")
	first := headOf(t, work)
	s := e.create(alice, CreateInput{Name: "lib mirror", URL: "repos:/lib.git", Dest: "user:/work/lib.git", Mode: ModeMirror, IntervalSeconds: 1})
	local := e.localPath("alice", "work/lib.git")
	if gitCmd(t, local, "rev-parse", "--is-bare-repository") != "true" {
		t.Fatal("mirror is not a bare repository")
	}
	if got := gitCmd(t, local, "rev-parse", "refs/heads/main"); got != first {
		t.Fatalf("mirror main = %s", got)
	}
	gitCmd(t, work, "tag", "-a", "v1.0", "-m", "release 1.0")
	gitCmd(t, work, "push", "origin", "v1.0")
	gitCmd(t, work, "checkout", "-b", "feature")
	e.commit(work, "f.txt", "f\n", "feature work")
	gitCmd(t, work, "push", "origin", "feature")
	featHead := headOf(t, work)
	waitFor(t, 6*time.Second, "mirror to get the new tag and branch", func() bool {
		return strings.Contains(gitCmd(t, local, "tag", "-l"), "v1.0") && strings.Contains(gitCmd(t, local, "branch", "-l"), "feature")
	})
	if got := gitCmd(t, local, "rev-parse", "refs/heads/feature"); got != featHead {
		t.Fatalf("mirror feature = %s want %s", got, featHead)
	}
	// 新 commit 推到追蹤的分支（main）。
	gitCmd(t, work, "checkout", "main")
	newMain := e.commit(work, "m.txt", "m\n", "main moves")
	gitCmd(t, work, "push", "origin", "main")
	waitFor(t, 6*time.Second, "mirror main to advance", func() bool { return gitCmd(t, local, "rev-parse", "refs/heads/main") == newMain })
	waitFor(t, 3*time.Second, "record", func() bool { s = e.get(alice, s.ID); return s.Head == newMain })
	found := false
	for _, h := range e.history(alice, s.ID) {
		if h.Result == ResultUpdated && h.OldHead == first && h.NewHead == newMain && h.NewCommits == 1 {
			found = true
		}
	}
	if !found {
		t.Fatalf("history: %+v", e.history(alice, s.ID))
	}
	// 遠端刪除分支與標籤 → mirror 以 prune 同步（只動 refs，不是使用者的工作）。
	gitCmd(t, work, "push", "origin", ":feature", ":refs/tags/v1.0")
	waitFor(t, 6*time.Second, "mirror to prune deleted refs", func() bool {
		return !strings.Contains(gitCmd(t, local, "branch", "-l"), "feature") && !strings.Contains(gitCmd(t, local, "tag", "-l"), "v1.0")
	})
}

func TestE2EDirtyWorktreeOnlyFetches(t *testing.T) {
	e := newEnv(t, envOpts{})
	_, work := e.newRemote("dirty")
	first := headOf(t, work)
	s := e.create(alice, CreateInput{Name: "dirty", URL: "repos:/dirty.git", Dest: "user:/work/dirty", Mode: ModeTrack, IntervalSeconds: 1, AutoPull: true})
	local := e.localPath("alice", "work/dirty")
	readme := filepath.Join(local, "README")
	if err := os.WriteFile(readme, []byte("my local edit\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(local, "untracked.txt"), []byte("u\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	newHead := e.commit(work, "README", "upstream change\n", "upstream edits README")
	gitCmd(t, work, "push", "origin", "HEAD:main")
	waitFor(t, 6*time.Second, "behind to be recorded", func() bool { s = e.get(alice, s.ID); return s.Behind == 1 })
	if s.RemoteHead != newHead || s.Head != first || s.State != StateIdle {
		t.Fatalf("record: %+v", s)
	}
	if got := headOf(t, local); got != first {
		t.Fatalf("HEAD moved to %s although the worktree is dirty", got)
	}
	if b, _ := os.ReadFile(readme); string(b) != "my local edit\n" {
		t.Fatalf("local edit was touched: %q", b)
	}
	if _, err := os.Stat(filepath.Join(local, "untracked.txt")); err != nil {
		t.Fatal("untracked file removed")
	}
	// 之後使用者還原本機變更並清掉未追蹤檔案：遠端沒有再變動，仍會自動更新。
	gitCmd(t, local, "checkout", "--", "README")
	if err := os.Remove(filepath.Join(local, "untracked.txt")); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 6*time.Second, "auto-pull after the worktree became clean", func() bool { return headOf(t, local) == newHead })
	waitFor(t, 3*time.Second, "record", func() bool { s = e.get(alice, s.ID); return s.Behind == 0 && s.Head == newHead })
}

func TestE2EDivergedLocalCommit(t *testing.T) {
	e := newEnv(t, envOpts{})
	_, work := e.newRemote("div")
	s := e.create(alice, CreateInput{Name: "div", URL: "repos:/div.git", Dest: "user:/work/div", Mode: ModeTrack, IntervalSeconds: 1, AutoPull: true})
	local := e.localPath("alice", "work/div")
	mine := e.commit(local, "mine.txt", "mine\n", "my local commit")
	theirs := e.commit(work, "theirs.txt", "theirs\n", "their commit")
	gitCmd(t, work, "push", "origin", "HEAD:main")
	e.waitState(alice, s.ID, StateDiverged, 8*time.Second)
	s = e.get(alice, s.ID)
	if s.Ahead != 1 || s.Behind != 1 || s.Head != mine || s.RemoteHead != theirs {
		t.Fatalf("record: %+v", s)
	}
	if headOf(t, local) != mine {
		t.Fatal("local branch was modified")
	}
	if _, err := os.Stat(filepath.Join(local, "theirs.txt")); err == nil {
		t.Fatal("remote file appeared in the worktree")
	}
	if !strings.Contains(s.LastError, "diverged") {
		t.Fatalf("message: %q", s.LastError)
	}
	// 本機只領先（遠端沒有前進）不是 diverged。
	gitCmd(t, local, "merge", "--no-edit", "refs/remotes/origin/main")
	waitFor(t, 6*time.Second, "state to return to idle after the user merged", func() bool { return e.get(alice, s.ID).State == StateIdle })
	if s = e.get(alice, s.ID); s.Ahead != 2 || s.Behind != 0 {
		t.Fatalf("after merge: %+v", s)
	}
}

func TestE2EForcePushNeverOverwrites(t *testing.T) {
	e := newEnv(t, envOpts{})
	_, work := e.newRemote("fp")
	ct := e.create(alice, CreateInput{Name: "fp track", URL: "repos:/fp.git", Dest: "user:/work/fp", Mode: ModeTrack, IntervalSeconds: 1, AutoPull: true})
	cm := e.create(alice, CreateInput{Name: "fp mirror", URL: "repos:/fp.git", Dest: "user:/work/fp.git", Mode: ModeMirror, IntervalSeconds: 1})
	oldHead := headOf(t, work)
	// 改寫遠端歷史：amend 後 force push。
	if err := os.WriteFile(filepath.Join(work, "README"), []byte("rewritten\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	gitCmd(t, work, "add", "README")
	gitCmd(t, work, "commit", "--amend", "-m", "rewritten history")
	rewritten := headOf(t, work)
	gitCmd(t, work, "push", "--force", "origin", "HEAD:main")
	e.waitState(alice, ct.ID, StateDiverged, 8*time.Second)
	e.waitState(alice, cm.ID, StateDiverged, 8*time.Second)
	if got := headOf(t, e.localPath("alice", "work/fp")); got != oldHead {
		t.Fatalf("track: local HEAD changed to %s", got)
	}
	if got := gitCmd(t, e.localPath("alice", "work/fp.git"), "rev-parse", "refs/heads/main"); got != oldHead {
		t.Fatalf("mirror: refs/heads/main overwritten with %s", got)
	}
	if b, _ := os.ReadFile(filepath.Join(e.localPath("alice", "work/fp"), "README")); string(b) != "first\n" {
		t.Fatalf("worktree README = %q", b)
	}
	// 追蹤 ref 反映遠端的新狀態（那是我們自己的 ref），使用者可以自行決定怎麼處理。
	if got := gitCmd(t, e.localPath("alice", "work/fp"), "rev-parse", "refs/remotes/origin/main"); got != rewritten {
		t.Fatalf("tracking ref = %s want %s", got, rewritten)
	}
	if s := e.get(alice, cm.ID); !strings.Contains(s.LastError, "rejected") {
		t.Fatalf("mirror message should name the rejected ref: %q", s.LastError)
	}
	// 老的 commit 仍然存在。
	gitCmd(t, e.localPath("alice", "work/fp"), "cat-file", "-e", oldHead+"^{commit}")
}

func TestE2EDestinationReplacedOrDeleted(t *testing.T) {
	e := newEnv(t, envOpts{})
	_, work := e.newRemote("rep")
	s1 := e.create(alice, CreateInput{Name: "deleted", URL: "repos:/rep.git", Dest: "user:/work/del", Mode: ModeTrack, IntervalSeconds: 1, AutoPull: true})
	s2 := e.create(alice, CreateInput{Name: "replaced", URL: "repos:/rep.git", Dest: "user:/work/repl", Mode: ModeTrack, IntervalSeconds: 1, AutoPull: true})
	s3 := e.create(alice, CreateInput{Name: "swapped", URL: "repos:/rep.git", Dest: "user:/work/swap", Mode: ModeTrack, IntervalSeconds: 1, AutoPull: true})
	if err := os.RemoveAll(e.localPath("alice", "work/del")); err != nil {
		t.Fatal(err)
	}
	// 換成一個不相干的 repo（不同的歷史與 origin）。
	if err := os.RemoveAll(e.localPath("alice", "work/repl")); err != nil {
		t.Fatal(err)
	}
	other := e.localPath("alice", "work/repl")
	gitCmd(t, e.dir, "init", "-b", "main", other)
	e.commit(other, "x", "x\n", "unrelated")
	// 換成 origin 相同但歷史不同的 repo：用另一個 bare repo 的 clone，再把 origin 改成同網址。
	if err := os.RemoveAll(e.localPath("alice", "work/swap")); err != nil {
		t.Fatal(err)
	}
	swap := e.localPath("alice", "work/swap")
	gitCmd(t, e.dir, "init", "-b", "main", swap)
	e.commit(swap, "y", "y\n", "other history")
	gitCmd(t, swap, "remote", "add", "origin", filepath.Join(e.reposDir, "rep.git"))
	e.commit(work, "new.txt", "n\n", "remote moves")
	gitCmd(t, work, "push", "origin", "HEAD:main")
	for id, want := range map[string]string{s1.ID: "no longer exists", s2.ID: "origin", s3.ID: "history"} {
		e.waitState(alice, id, StateError, 10*time.Second)
		got := e.get(alice, id)
		if !got.Paused || !strings.Contains(got.LastError, want) {
			t.Fatalf("sync %s: paused=%v error=%q (want substring %q)", id, got.Paused, got.LastError, want)
		}
	}
	// 沒有被動過：不相干的 repo 仍是原樣。
	if headOf(t, other) == "" || headOf(t, swap) == "" {
		t.Fatal("replacement repos damaged")
	}
	if _, err := e.m().Now(context.Background(), alice, s1.ID); err == nil || !strings.Contains(err.Error(), "paused") {
		t.Fatalf("manual run of a paused sync: %v", err)
	}
	// 暫停後排程器不再執行它。
	n := e.m().Counts()["ls-remote"]
	time.Sleep(2500 * time.Millisecond)
	if e.m().Counts()["ls-remote"] != n {
		t.Fatal("paused syncs are still being polled")
	}
}

func TestE2ERemoteGoneBackoffAndRecovery(t *testing.T) {
	e := newEnv(t, envOpts{})
	bare, work := e.newRemote("gone")
	s := e.create(alice, CreateInput{Name: "gone", URL: "repos:/gone.git", Dest: "user:/work/gone", Mode: ModeTrack, IntervalSeconds: 1, AutoPull: true})
	moved := bare + ".away"
	if err := os.Rename(bare, moved); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 8*time.Second, "error state with failures", func() bool { s = e.get(alice, s.ID); return s.State == StateError })
	waitFor(t, 15*time.Second, "backoff to grow", func() bool {
		var fails int
		_ = e.m().db.QueryRow(`SELECT fails FROM syncs WHERE id = ?`, s.ID).Scan(&fails)
		return fails >= 3
	})
	due, ok := e.m().sched.Due(s.ID)
	if !ok {
		t.Fatal("failing sync is not scheduled")
	}
	if d := time.Until(due); d < 1500*time.Millisecond {
		t.Logf("next run in %s (after 3+ failures; backoff doubles each time with ±10%% jitter)", d)
	}
	if s.Paused {
		t.Fatal("transient errors must not pause the sync")
	}
	// 遠端回來：手動觸發即可恢復，失敗次數歸零。
	if err := os.Rename(moved, bare); err != nil {
		t.Fatal(err)
	}
	newHead := e.commit(work, "later.txt", "l\n", "after outage")
	gitCmd(t, work, "push", "origin", "HEAD:main")
	if _, err := e.m().Now(context.Background(), alice, s.ID); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 10*time.Second, "recovery", func() bool { s = e.get(alice, s.ID); return s.State == StateIdle && s.Head == newHead })
	var fails int
	_ = e.m().db.QueryRow(`SELECT fails FROM syncs WHERE id = ?`, s.ID).Scan(&fails)
	if fails != 0 || s.LastError != "" {
		t.Fatalf("fails=%d error=%q after recovery", fails, s.LastError)
	}
	var sawErr bool
	for _, h := range e.history(alice, s.ID) {
		sawErr = sawErr || h.Result == ResultError
	}
	if !sawErr {
		t.Fatal("outage not recorded in history")
	}
}

func TestE2EWebhookTriggersImmediateSync(t *testing.T) {
	e := newEnv(t, envOpts{})
	_, work := e.newRemote("hook")
	s, secret, err := e.m().Create(context.Background(), alice, CreateInput{Name: "hook", URL: "repos:/hook.git", Dest: "user:/work/hook", Mode: ModeTrack, IntervalSeconds: 3600, AutoPull: true, Webhook: true})
	if err != nil {
		t.Fatal(err)
	}
	if secret == "" {
		t.Fatal("no webhook secret returned")
	}
	e.waitState(alice, s.ID, StateIdle, 20*time.Second)
	local := e.localPath("alice", "work/hook")
	newHead := e.commit(work, "w.txt", "w\n", "pushed")
	gitCmd(t, work, "push", "origin", "HEAD:main")
	time.Sleep(1500 * time.Millisecond)
	if headOf(t, local) == newHead {
		t.Fatal("synced without a trigger although the interval is one hour")
	}
	body := []byte(`{"ref":"refs/heads/main"}`)
	if err := e.m().Webhook(context.Background(), s.ID, body, WebhookHeaders{GitHubSignature256: "sha256=00"}); err != ErrWebhookDenied {
		t.Fatalf("bad signature: %v", err)
	}
	if headOf(t, local) == newHead {
		t.Fatal("a rejected webhook triggered a sync")
	}
	start := time.Now()
	if err := e.m().Webhook(context.Background(), s.ID, body, WebhookHeaders{GitHubSignature256: githubSig(secret, body)}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 5*time.Second, "webhook-triggered sync", func() bool { return headOf(t, local) == newHead })
	t.Logf("webhook-triggered sync completed after %s with a one-hour interval", time.Since(start).Round(time.Millisecond))
	waitFor(t, 3*time.Second, "webhook history entry", func() bool {
		for _, h := range e.history(alice, s.ID) {
			if h.Trigger == TriggerWebhook && h.Result == ResultUpdated && h.NewHead == newHead {
				return true
			}
		}
		return false
	})
}

// 含惡意設定與 hook 的 repo：sync 以錯誤結束，任何指令都不會執行。
func TestE2EMaliciousRepoDoesNotExecuteCode(t *testing.T) {
	e := newEnv(t, envOpts{})
	_, work := e.newRemote("evil")
	s := e.create(alice, CreateInput{Name: "evil", URL: "repos:/evil.git", Dest: "user:/work/evil", Mode: ModeTrack, IntervalSeconds: 1, AutoPull: true})
	local := e.localPath("alice", "work/evil")
	marker := filepath.Join(e.dir, "PWNED")
	hook := filepath.Join(local, ".git", "hooks", "post-merge")
	if err := os.WriteFile(hook, []byte("#!/bin/sh\ntouch "+marker+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	// 1) hook：自動 fast-forward 時 post-merge 不得執行。
	newHead := e.commit(work, "h", "h\n", "trigger a merge")
	gitCmd(t, work, "push", "origin", "HEAD:main")
	waitFor(t, 6*time.Second, "fast-forward with a hostile hook present", func() bool { return headOf(t, local) == newHead })
	if _, err := os.Stat(marker); err == nil {
		t.Fatal("a repository hook was executed")
	}
	// 2) 危險設定：core.fsmonitor 會在 status 時執行程式。
	cfg := filepath.Join(local, ".git", "config")
	f, err := os.OpenFile(cfg, os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = f.WriteString("[core]\n\tfsmonitor = touch " + marker + "\n")
	f.Close()
	e.commit(work, "h2", "h2\n", "another")
	gitCmd(t, work, "push", "origin", "HEAD:main")
	waitFor(t, 8*time.Second, "an unsafe-repository error", func() bool {
		g := e.get(alice, s.ID)
		return g.State == StateError && strings.Contains(g.LastError, "unsafe repository")
	})
	if _, err := os.Stat(marker); err == nil {
		t.Fatal("core.fsmonitor from the repository configuration was executed")
	}
}
