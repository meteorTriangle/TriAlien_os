package git

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// seedBare 建立 bare repo 並推入 seed 的 main（含標籤 v1）。
func seedBare(t *testing.T, e *testEnv, name string) (bareV, bareDir string) {
	t.Helper()
	bareV, bareDir = e.newBare(alice, name)
	_, seedDir := e.newRepo("seed-" + name)
	commitFile(t, seedDir, "b.txt", "b\n", "second")
	pg(t, seedDir, "tag", "v1")
	pg(t, seedDir, "push", "-q", bareDir, "main", "v1")
	return bareV, bareDir
}

func (e *testEnv) clone(p Principal, url, dest string, extra CloneParams) map[string]any {
	e.t.Helper()
	extra.URL, extra.Dest = url, dest
	res, err := e.s.Clone(bg, p, extra, nil)
	if err != nil {
		e.t.Fatalf("clone: %v", err)
	}
	return res
}

func TestCloneFetchPullPushLocalBare(t *testing.T) {
	e := newEnv(t)
	bareV, bareDir := seedBare(t, e, "origin.git")
	d1 := filepath.Join(e.phys(alice), "c1")
	d2 := filepath.Join(e.phys(alice), "c2")

	var calls int
	res, err := e.s.Clone(bg, alice, CloneParams{URL: bareV, Dest: "user:/c1"}, func(float64, string) { calls++ })
	if err != nil {
		t.Fatal(err)
	}
	if res["repo"] != "user:/c1" || res["head"] != bareRev(t, bareDir, "main") {
		t.Fatalf("clone = %v", res)
	}
	// origin 的網址要改回 VFS 路徑，不能洩漏實體路徑。
	if url := pg(t, d1, "config", "remote.origin.url"); url != bareV {
		t.Fatalf("origin url = %q", url)
	}
	e.clone(alice, bareV, "user:/c2", CloneParams{})
	for _, d := range []string{d1, d2} {
		pg(t, d, "config", "user.name", "x")
	}
	// 目的地已存在
	if _, err := e.s.Clone(bg, alice, CloneParams{URL: bareV, Dest: "user:/c1"}, nil); err == nil {
		t.Fatal("clone onto an existing directory")
	} else {
		wantCode(t, err, CodeBadRequest)
	}
	// 沒有來源
	if _, err := e.s.Clone(bg, alice, CloneParams{URL: "user:/ghost.git", Dest: "user:/c9"}, nil); err == nil {
		t.Fatal("clone of a missing source")
	} else {
		wantCode(t, err, CodeNotFound)
	}
	if exists(filepath.Join(e.phys(alice), "c9")) {
		t.Fatal("failed clone left a directory")
	}

	// c1：commit + push（設定 upstream）
	commitFile(t, d1, "from1.txt", "1\n", "from c1")
	pr, err := e.s.Push(bg, alice, PushParams{Repo: "user:/c1", SetUpstream: true}, nil)
	if err != nil {
		t.Fatal(err)
	}
	pushed := pr["pushed"].([]RefChange)
	if len(pushed) != 1 || pushed[0].Ref != "refs/heads/main" || pushed[0].New != pg(t, d1, "rev-parse", "HEAD") {
		t.Fatalf("push = %v", pr)
	}
	if bareRev(t, bareDir, "main") != pg(t, d1, "rev-parse", "HEAD") || pg(t, d1, "rev-parse", "origin/main") != pg(t, d1, "rev-parse", "HEAD") {
		t.Fatal("push did not update the bare repo / tracking ref")
	}
	if pg(t, d1, "config", "branch.main.remote") != "origin" || pg(t, d1, "config", "branch.main.merge") != "refs/heads/main" {
		t.Fatal("upstream not set")
	}
	st := e.must(alice, "status", "user:/c1", nil)
	if st["upstream"] != "origin/main" || st["ahead"].(float64) != 0 {
		t.Fatalf("status = %v", st)
	}

	// c2：fetch 回報更新，pull ff-only 前進
	fr, err := e.s.Fetch(bg, alice, FetchParams{Repo: "user:/c2"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	up := fr["updated"].([]RefChange)
	if len(up) != 1 || up[0].Ref != "refs/remotes/origin/main" || up[0].New != bareRev(t, bareDir, "main") {
		t.Fatalf("fetch = %v", fr)
	}
	pl, err := e.s.Pull(bg, alice, PullParams{Repo: "user:/c2"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if pl["updated"] != true || pl["head"] != bareRev(t, bareDir, "main") || !exists(filepath.Join(d2, "from1.txt")) {
		t.Fatalf("pull = %v", pl)
	}
	if pl, _ := e.s.Pull(bg, alice, PullParams{Repo: "user:/c2"}, nil); pl["updated"] != false {
		t.Fatalf("second pull = %v", pl)
	}

	// 分歧：c2 與 c1 各自 commit，c1 先推；c2 的 push 被拒絕（non-ff）
	commitFile(t, d1, "x1.txt", "x1\n", "c1 second")
	if _, err := e.s.Push(bg, alice, PushParams{Repo: "user:/c1"}, nil); err != nil {
		t.Fatal(err)
	}
	commitFile(t, d2, "x2.txt", "x2\n", "c2 diverge")
	_, err = e.s.Push(bg, alice, PushParams{Repo: "user:/c2"}, nil)
	ge := wantCode(t, err, CodeGitFailed)
	if ge.Detail["reason"] != "non_fast_forward" {
		t.Fatalf("push rejected detail = %v", ge.Detail)
	}
	// pull ff-only 失敗；merge 成功；之後可以推
	if _, err := e.s.Pull(bg, alice, PullParams{Repo: "user:/c2", Mode: "ff-only"}, nil); err == nil {
		t.Fatal("ff-only pull of diverged history")
	}
	if _, err := e.s.Pull(bg, alice, PullParams{Repo: "user:/c2", Mode: "merge"}, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := e.s.Push(bg, alice, PushParams{Repo: "user:/c2"}, nil); err != nil {
		t.Fatal(err)
	}
	if bareRev(t, bareDir, "main") != pg(t, d2, "rev-parse", "HEAD") {
		t.Fatal("merge push")
	}

	// force_with_lease：c1 重寫歷史，沒有 fetch 前 lease 過期 → 被拒絕
	pg(t, d1, "reset", "-q", "--hard", "HEAD~1")
	commitFile(t, d1, "rewritten.txt", "r\n", "rewritten")
	_, err = e.s.Push(bg, alice, PushParams{Repo: "user:/c1", ForceWithLease: true}, nil)
	ge = wantCode(t, err, CodeGitFailed)
	if ge.Detail["reason"] != "stale_info" {
		t.Fatalf("lease detail = %v", ge.Detail)
	}
	if _, err := e.s.Push(bg, alice, PushParams{Repo: "user:/c1"}, nil); err == nil {
		t.Fatal("plain push of rewritten history must be rejected")
	}
	if _, err := e.s.Fetch(bg, alice, FetchParams{Repo: "user:/c1"}, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := e.s.Push(bg, alice, PushParams{Repo: "user:/c1", ForceWithLease: true}, nil); err != nil {
		t.Fatal(err)
	}
	if bareRev(t, bareDir, "main") != pg(t, d1, "rev-parse", "HEAD") {
		t.Fatal("force-with-lease did not update")
	}

	// 標籤與新分支
	pg(t, d1, "tag", "rel-1")
	pg(t, d1, "checkout", "-q", "-b", "feat")
	commitFile(t, d1, "feat.txt", "f\n", "feat")
	if _, err := e.s.Push(bg, alice, PushParams{Repo: "user:/c1", Tags: true, SetUpstream: true}, nil); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(pg(t, "", "--git-dir="+bareDir, "tag", "-l"), "rel-1") || bareRev(t, bareDir, "feat") != pg(t, d1, "rev-parse", "HEAD") {
		t.Fatal("tags/new branch not pushed")
	}
	pg(t, d1, "tag", "only-tag")
	if _, err := e.s.Push(bg, alice, PushParams{Repo: "user:/c1", Branch: "feat", Tags: true}, nil); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(pg(t, "", "--git-dir="+bareDir, "tag", "-l"), "only-tag") {
		t.Fatal("second tag push")
	}

	// clone 指定分支／標籤
	e.clone(alice, bareV, "user:/c3", CloneParams{Branch: "feat"})
	if pg(t, filepath.Join(e.phys(alice), "c3"), "symbolic-ref", "--short", "HEAD") != "feat" {
		t.Fatal("clone --branch")
	}
	e.clone(alice, bareV, "user:/c4", CloneParams{Tag: "v1"})
	if _, err := e.s.Status(bg, alice, "user:/c4"); err != nil {
		t.Fatal(err)
	} else if st := e.must(alice, "status", "user:/c4", nil); st["detached"] != true {
		t.Fatalf("clone --tag should be detached: %v", st)
	}
	_ = calls
}

func TestPullRebaseAndFetchPrune(t *testing.T) {
	e := newEnv(t)
	bareV, bareDir := seedBare(t, e, "o2.git")
	e.clone(alice, bareV, "user:/a", CloneParams{})
	e.clone(alice, bareV, "user:/b", CloneParams{})
	da, db := filepath.Join(e.phys(alice), "a"), filepath.Join(e.phys(alice), "b")
	commitFile(t, da, "a.txt", "a\n", "a work")
	pg(t, da, "push", "-q", bareDir, "main")
	commitFile(t, db, "b2.txt", "b\n", "b work")
	if _, err := e.s.Pull(bg, alice, PullParams{Repo: "user:/b", Mode: "rebase"}, nil); err != nil {
		t.Fatal(err)
	}
	if pg(t, db, "log", "-2", "--format=%s") != "b work\na work" {
		t.Fatalf("rebase pull: %s", pg(t, db, "log", "-3", "--format=%s"))
	}
	// prune：遠端分支被刪除後，fetch --prune 移除追蹤分支
	pg(t, "", "--git-dir="+bareDir, "branch", "gone", "main")
	if _, err := e.s.Fetch(bg, alice, FetchParams{Repo: "user:/b"}, nil); err != nil {
		t.Fatal(err)
	}
	pg(t, "", "--git-dir="+bareDir, "branch", "-D", "gone")
	fr, err := e.s.Fetch(bg, alice, FetchParams{Repo: "user:/b", Prune: true}, nil)
	if err != nil {
		t.Fatal(err)
	}
	up := fr["updated"].([]RefChange)
	if len(up) != 1 || up[0].Ref != "refs/remotes/origin/gone" || up[0].New != "" {
		t.Fatalf("prune = %v", fr)
	}
	// 遠端不存在
	if _, err := e.s.Fetch(bg, alice, FetchParams{Repo: "user:/b", Remote: "nope"}, nil); err == nil {
		t.Fatal("missing remote")
	} else {
		wantCode(t, err, CodeNotFound)
	}
}

func TestProgressWriter(t *testing.T) {
	var got []float64
	var last string
	w := newProgressWriter(func(f float64, m string) { got = append(got, f); last = m })
	in := "Cloning into 'x'...\r" +
		"remote: Counting objects: 100% (5/5), done.\n" +
		"Receiving objects:  10% (1/10)\rReceiving objects:  50% (5/10)\rReceiving objects: 100% (10/10), 1.2 MiB | 2 MiB/s, done.\n" +
		"Resolving deltas: 100% (3/3), done.\n"
	for i := 0; i < len(in); i += 7 { // 分段寫入
		w.Write([]byte(in[i:min(i+7, len(in))]))
	}
	if len(got) < 3 || got[len(got)-1] < 0.9 || !strings.Contains(last, "Resolving") {
		t.Fatalf("progress = %v %q", got, last)
	}
	for i := 1; i < len(got); i++ {
		if got[i] < got[i-1] {
			t.Fatalf("progress went backwards: %v", got)
		}
	}
}

func bareRev(t *testing.T, bareDir, rev string) string {
	t.Helper()
	return pg(t, "", "--git-dir="+bareDir, "rev-parse", rev)
}

// 逾時／取消時 git 被 SIGKILL：不能留下半成品目錄。
func TestCloneTimeoutLeavesNothing(t *testing.T) {
	e := newEnv(t)
	bareV, _ := seedBare(t, e, "slow.git")
	ctx, cancel := context.WithTimeout(bg, 2*time.Millisecond)
	defer cancel()
	_, err := e.s.Clone(ctx, alice, CloneParams{URL: bareV, Dest: "user:/killed"}, nil)
	if err == nil {
		t.Skip("clone finished before the deadline")
	}
	if ge, ok := err.(*Error); !ok || ge.Code != CodeTimeout {
		t.Fatalf("err = %v", err)
	}
	if exists(filepath.Join(e.phys(alice), "killed")) {
		t.Fatal("a killed clone left a directory behind")
	}
}
