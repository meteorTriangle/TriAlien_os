package git

import (
	"path/filepath"
	"strings"
	"testing"
)

func commitFile(t *testing.T, dir, name, content, msg string) {
	t.Helper()
	writeFile(t, filepath.Join(dir, name), content)
	pg(t, dir, "add", name)
	pg(t, dir, "commit", "-q", "-m", msg)
}

func TestInitCheckoutBranchTag(t *testing.T) {
	e := newEnv(t)
	// init：目錄不存在時建立；已是 repo 時不重新初始化
	r := e.must(alice, "init", "user:/fresh/proj", obj{"branch": "trunk"})
	if r["created"] != true {
		t.Fatalf("init = %v", r)
	}
	dir := filepath.Join(e.phys(alice), "fresh", "proj")
	if got := pg(t, dir, "symbolic-ref", "--short", "HEAD"); got != "trunk" {
		t.Fatalf("branch = %s", got)
	}
	if r := e.must(alice, "init", "user:/fresh/proj", nil); r["created"] != false {
		t.Fatalf("second init = %v", r)
	}
	if exists(filepath.Join(dir, ".git", "hooks", "pre-commit.sample")) {
		t.Fatal("init must not copy template hooks")
	}
	if _, err := e.call(alice, "init", "user:/x", obj{"branch": "--bad"}); err == nil {
		t.Fatal("bad initial branch accepted")
	}

	vp, rdir := e.newRepo("w")
	e.must(alice, "branch/create", vp, obj{"name": "dev"})
	e.must(alice, "branch/create", vp, obj{"name": "topic/x", "start": "HEAD", "checkout": true})
	if pg(t, rdir, "symbolic-ref", "--short", "HEAD") != "topic/x" {
		t.Fatal("create+checkout")
	}
	commitFile(t, rdir, "t.txt", "t\n", "topic commit")
	e.must(alice, "tag/create", vp, obj{"name": "light"})
	e.must(alice, "tag/create", vp, obj{"name": "ann", "message": "annotated msg", "rev": "main"})
	if pg(t, rdir, "cat-file", "-t", "ann") != "tag" || pg(t, rdir, "cat-file", "-t", "light") != "commit" {
		t.Fatal("tag kinds")
	}
	if got := pg(t, rdir, "tag", "-l", "--format=%(taggername)", "ann"); got != "alice" {
		t.Fatalf("tagger = %q", got)
	}
	// checkout tag / sha → detached
	e.must(alice, "checkout", vp, obj{"tag": "ann"})
	if st := e.must(alice, "status", vp, nil); st["detached"] != true || st["head"] != pg(t, rdir, "rev-parse", "main") {
		t.Fatalf("status = %v", st)
	}
	sha := pg(t, rdir, "rev-parse", "topic/x")
	e.must(alice, "checkout", vp, obj{"sha": sha[:10]})
	if pg(t, rdir, "rev-parse", "HEAD") != sha {
		t.Fatal("checkout sha")
	}
	e.must(alice, "checkout", vp, obj{"ref": "dev"})
	e.must(alice, "checkout", vp, obj{"ref": "newb", "create": true, "tag": "light"})
	if pg(t, rdir, "rev-parse", "newb") != pg(t, rdir, "rev-parse", "light") {
		t.Fatal("create from tag")
	}
	e.must(alice, "branch/rename", vp, obj{"old": "newb", "new": "renamed"})
	e.must(alice, "checkout", vp, obj{"ref": "main"})
	e.must(alice, "branch/delete", vp, obj{"name": "renamed", "force": true})
	if _, err := e.call(alice, "branch/delete", vp, obj{"name": "topic/x"}); err == nil { // 未合併
		t.Fatal("delete unmerged without force")
	}
	e.must(alice, "branch/delete", vp, obj{"name": "topic/x", "force": true})
	e.must(alice, "tag/delete", vp, obj{"name": "light"})
	if strings.Contains(pg(t, rdir, "tag", "-l"), "light") {
		t.Fatal("tag not deleted")
	}
	if _, err := e.call(alice, "checkout", vp, obj{"ref": "ghost"}); err == nil {
		t.Fatal("missing branch")
	} else {
		wantCode(t, err, CodeNotFound)
	}
	// dirty：未提交的修改會被覆寫
	pg(t, rdir, "checkout", "-q", "-b", "other")
	commitFile(t, rdir, "a.txt", "other\n", "other change")
	pg(t, rdir, "checkout", "-q", "main")
	writeFile(t, filepath.Join(rdir, "a.txt"), "local edit\n")
	if _, err := e.call(alice, "checkout", vp, obj{"ref": "other"}); err == nil {
		t.Fatal("expected dirty")
	} else {
		wantCode(t, err, CodeDirty)
	}
	e.must(alice, "checkout", vp, obj{"ref": "other", "force": true})
	for _, bad := range []obj{{"ref": "-f"}, {"ref": "a..b"}, {"tag": "-x"}, {"sha": "--detach"}, {"ref": "x", "create": true, "sha": "--orphan"}} {
		if _, err := e.call(alice, "checkout", vp, bad); err == nil {
			t.Fatalf("checkout %v accepted", bad)
		}
	}
}

func TestMergeConflictResolveContinue(t *testing.T) {
	e := newEnv(t)
	vp, dir := e.newRepo("m")
	pg(t, dir, "checkout", "-q", "-b", "feature")
	commitFile(t, dir, "a.txt", "one\ntwo FEATURE\nthree\n", "feature edit")
	commitFile(t, dir, "only.txt", "feature only\n", "feature file")
	pg(t, dir, "checkout", "-q", "main")
	commitFile(t, dir, "a.txt", "one\ntwo MAIN\nthree\n", "main edit")

	_, err := e.call(alice, "merge", vp, obj{"rev": "feature", "mode": "no-ff"})
	ge := wantCode(t, err, CodeConflict)
	if files, _ := ge.Detail["files"].([]string); len(files) != 1 || files[0] != "a.txt" {
		t.Fatalf("conflict detail = %v", ge.Detail)
	}
	st := e.must(alice, "status", vp, nil)
	if st["state"] != "merge" {
		t.Fatalf("state = %v", st["state"])
	}
	var conflicted bool
	for _, f := range list(t, st, "files") {
		if f.(obj)["path"] == "a.txt" && f.(obj)["conflicted"] == true {
			conflicted = true
		}
	}
	if !conflicted {
		t.Fatalf("a.txt not reported as conflicted: %v", st["files"])
	}
	c := e.must(alice, "conflict", vp, obj{"path": "a.txt"})
	if !strings.Contains(c["ours"].(string), "MAIN") || !strings.Contains(c["theirs"].(string), "FEATURE") || !strings.Contains(c["base"].(string), "two\n") || !strings.Contains(c["merged"].(string), "<<<<<<<") {
		t.Fatalf("conflict stages = %v", c)
	}
	// 沒解決就 continue 會失敗
	if _, err := e.call(alice, "continue", vp, obj{"op": "merge"}); err == nil {
		t.Fatal("continue with unresolved conflicts")
	}
	e.must(alice, "resolve/write", vp, obj{"path": "a.txt", "content": "one\ntwo BOTH\nthree\n"})
	e.must(alice, "continue", vp, obj{"op": "merge"})
	if st := e.must(alice, "status", vp, nil); st["state"] != nil || len(list(t, st, "files")) != 0 {
		t.Fatalf("after continue: %v", st)
	}
	if pg(t, dir, "log", "-1", "--format=%s%n%P") == "" || len(strings.Fields(pg(t, dir, "log", "-1", "--format=%P"))) != 2 {
		t.Fatal("merge commit missing")
	}
	if readFile(t, filepath.Join(dir, "a.txt")) != "one\ntwo BOTH\nthree\n" || !exists(filepath.Join(dir, "only.txt")) {
		t.Fatal("resolved content")
	}

	// abort
	pg(t, dir, "reset", "-q", "--hard", "HEAD~1")
	_, err = e.call(alice, "merge", vp, obj{"rev": "feature"})
	wantCode(t, err, CodeConflict)
	e.must(alice, "abort", vp, obj{"op": "merge"})
	if st := e.must(alice, "status", vp, nil); st["state"] != nil {
		t.Fatalf("after abort: %v", st)
	}
	if _, err := e.call(alice, "skip", vp, obj{"op": "merge"}); err == nil {
		t.Fatal("merge skip")
	}
	if _, err := e.call(alice, "merge", vp, obj{"rev": "--abort"}); err == nil {
		t.Fatal("option as rev")
	}
	// ff-only 在分歧時失敗
	if _, err := e.call(alice, "merge", vp, obj{"rev": "feature", "mode": "ff-only"}); err == nil {
		t.Fatal("ff-only should fail")
	}
	// 簡單的 ff 合併
	pg(t, dir, "checkout", "-q", "-b", "ahead")
	commitFile(t, dir, "ahead.txt", "x", "ahead")
	pg(t, dir, "checkout", "-q", "main")
	r := e.must(alice, "merge", vp, obj{"rev": "ahead", "mode": "ff-only"})
	if r["head"] != pg(t, dir, "rev-parse", "ahead") {
		t.Fatalf("ff merge head = %v", r)
	}
}

func TestRebaseCherryPickRevertResetStash(t *testing.T) {
	e := newEnv(t)
	vp, dir := e.newRepo("rb")
	pg(t, dir, "checkout", "-q", "-b", "topic")
	commitFile(t, dir, "t1.txt", "1\n", "t1")
	commitFile(t, dir, "t2.txt", "2\n", "t2")
	pg(t, dir, "checkout", "-q", "main")
	commitFile(t, dir, "m.txt", "m\n", "main work")
	pg(t, dir, "checkout", "-q", "topic")

	// 成功的 rebase
	r := e.must(alice, "rebase", vp, obj{"onto": "main"})
	if pg(t, dir, "merge-base", "main", "topic") != pg(t, dir, "rev-parse", "main") || r["head"] != pg(t, dir, "rev-parse", "HEAD") {
		t.Fatal("rebase did not move topic onto main")
	}

	// 衝突的 rebase：解決後 continue
	pg(t, dir, "checkout", "-q", "-b", "c1", "main")
	commitFile(t, dir, "x.txt", "c1 version\n", "c1 x")
	pg(t, dir, "checkout", "-q", "-b", "c2", "main")
	commitFile(t, dir, "x.txt", "c2 version\n", "c2 x")
	_, err := e.call(alice, "rebase", vp, obj{"onto": "c1"})
	wantCode(t, err, CodeConflict)
	if st := e.must(alice, "status", vp, nil); st["state"] != "rebase" {
		t.Fatalf("state = %v", st["state"])
	}
	e.must(alice, "resolve/write", vp, obj{"path": "x.txt", "content": "merged\n"})
	e.must(alice, "continue", vp, obj{"op": "rebase"})
	if st := e.must(alice, "status", vp, nil); st["state"] != nil || readFile(t, filepath.Join(dir, "x.txt")) != "merged\n" {
		t.Fatalf("after rebase continue: %v", st)
	}
	// abort 與 skip
	pg(t, dir, "checkout", "-q", "-B", "c3", "main")
	commitFile(t, dir, "x.txt", "c3 version\n", "c3 x")
	_, err = e.call(alice, "rebase", vp, obj{"onto": "c1"})
	wantCode(t, err, CodeConflict)
	e.must(alice, "abort", vp, obj{"op": "rebase"})
	if pg(t, dir, "log", "-1", "--format=%s") != "c3 x" {
		t.Fatal("rebase abort")
	}
	_, err = e.call(alice, "rebase", vp, obj{"onto": "c1"})
	wantCode(t, err, CodeConflict)
	e.must(alice, "skip", vp, obj{"op": "rebase"})
	if st := e.must(alice, "status", vp, nil); st["state"] != nil {
		t.Fatalf("after skip: %v", st)
	}

	// cherry-pick（含衝突 → skip／abort／continue）
	pg(t, dir, "checkout", "-q", "main")
	pick := pg(t, dir, "rev-parse", "c1")
	e.must(alice, "cherry-pick", vp, obj{"revs": []string{pick}})
	if pg(t, dir, "log", "-1", "--format=%s") != "c1 x" {
		t.Fatal("cherry-pick")
	}
	pg(t, dir, "checkout", "-q", "-b", "c5", "main~1")
	commitFile(t, dir, "x.txt", "c5 version\n", "c5 x")
	conflicting := pg(t, dir, "rev-parse", "c5")
	pg(t, dir, "checkout", "-q", "main")
	_, err = e.call(alice, "cherry-pick", vp, obj{"revs": []string{conflicting}})
	wantCode(t, err, CodeConflict)
	if st := e.must(alice, "status", vp, nil); st["state"] != "cherry-pick" {
		t.Fatalf("state = %v", st["state"])
	}
	e.must(alice, "abort", vp, obj{"op": "cherry-pick"})
	_, err = e.call(alice, "cherry-pick", vp, obj{"revs": []string{conflicting}})
	wantCode(t, err, CodeConflict)
	e.must(alice, "resolve/write", vp, obj{"path": "x.txt", "content": "picked\n"})
	e.must(alice, "continue", vp, obj{"op": "cherry-pick"})
	if pg(t, dir, "log", "-1", "--format=%s") != "c5 x" {
		t.Fatal("cherry-pick continue")
	}

	// revert
	head := pg(t, dir, "rev-parse", "HEAD")
	e.must(alice, "revert", vp, obj{"rev": "HEAD"})
	if !strings.HasPrefix(pg(t, dir, "log", "-1", "--format=%s"), "Revert") || pg(t, dir, "rev-parse", "HEAD~1") != head {
		t.Fatal("revert")
	}
	// reset
	if _, err := e.call(alice, "reset", vp, obj{"rev": "HEAD~1", "mode": "hard"}); err == nil {
		t.Fatal("hard reset without confirm")
	}
	e.must(alice, "reset", vp, obj{"rev": "HEAD~1", "mode": "soft"})
	if pg(t, dir, "rev-parse", "HEAD") != head {
		t.Fatal("soft reset")
	}
	e.must(alice, "reset", vp, obj{"rev": "HEAD~1", "mode": "mixed"})
	e.must(alice, "reset", vp, obj{"rev": "HEAD", "mode": "hard", "confirm": true})
	if pg(t, dir, "status", "--porcelain") != "" {
		t.Fatal("hard reset")
	}

	// stash
	writeFile(t, filepath.Join(dir, "m.txt"), "dirty\n")
	writeFile(t, filepath.Join(dir, "untracked.txt"), "u\n")
	e.must(alice, "stash", vp, obj{"action": "push", "message": "wip one", "include_untracked": true})
	if pg(t, dir, "status", "--porcelain") != "" || !strings.Contains(pg(t, dir, "stash", "list"), "wip one") {
		t.Fatal("stash push")
	}
	writeFile(t, filepath.Join(dir, "m.txt"), "dirty2\n")
	e.must(alice, "stash", vp, obj{"action": "push"})
	refs := e.must(alice, "refs", vp, nil)
	if len(list(t, refs, "stashes")) != 2 {
		t.Fatalf("stashes = %v", refs["stashes"])
	}
	e.must(alice, "stash", vp, obj{"action": "apply", "index": 1})
	if readFile(t, filepath.Join(dir, "m.txt")) != "dirty\n" || !exists(filepath.Join(dir, "untracked.txt")) {
		t.Fatal("stash apply index 1")
	}
	pg(t, dir, "checkout", "-q", "--", ".")
	pg(t, dir, "clean", "-fdq")
	e.must(alice, "stash", vp, obj{"action": "pop"})
	if readFile(t, filepath.Join(dir, "m.txt")) != "dirty2\n" {
		t.Fatal("stash pop")
	}
	e.must(alice, "stash", vp, obj{"action": "drop", "index": 0})
	if len(list(t, e.must(alice, "refs", vp, nil), "stashes")) != 0 {
		t.Fatal("stash drop")
	}
	if _, err := e.call(alice, "stash", vp, obj{"action": "apply", "index": -1}); err == nil {
		t.Fatal("negative index")
	}
	if _, err := e.call(alice, "stash", vp, obj{"action": "bogus"}); err == nil {
		t.Fatal("bad action")
	}
}
