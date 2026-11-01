package git

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"webos/internal/common"
)

// 這個檔案是 Phase 21 的安全驗收：經過 Service 層（真實的 VFS 與真實的 git），
// 惡意的 hook、設定、符號連結、遠端與參數都不得讓任何程式碼執行或讓使用者越過權限。

var hookNames = []string{"pre-commit", "prepare-commit-msg", "commit-msg", "post-commit", "post-checkout", "post-merge", "pre-rebase",
	"post-rewrite", "pre-push", "pre-auto-gc", "reference-transaction", "applypatch-msg", "pre-applypatch", "post-applypatch",
	"fsmonitor-watchman", "push-to-checkout", "update", "post-update", "pre-receive", "post-receive", "proc-receive", "pre-merge-commit",
	"post-index-change", "sendemail-validate", "pre-merge", "post-fetch"}

func marker(t *testing.T) string { return filepath.Join(t.TempDir(), "PWNED") }

func installHooks(t *testing.T, gitDir, mk string) {
	t.Helper()
	for _, h := range hookNames {
		p := filepath.Join(gitDir, "hooks", h)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte("#!/bin/sh\ntouch "+mk+"\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
}

func noMarker(t *testing.T, mk, when string) {
	t.Helper()
	if exists(mk) {
		t.Fatalf("CODE EXECUTED (%s): marker file was created", when)
	}
}

// (a) 所有種類的 hook × 我們實作的每一個操作 → 不得執行。
func TestHooksNeverRunThroughService(t *testing.T) {
	e := newEnv(t)
	mk := marker(t)

	// 對照組：沒有防護時 hook 真的會執行（證明測試有鑑別力）。
	ctl := filepath.Join(e.phys(alice), "control")
	writeFile(t, filepath.Join(ctl, "x"), "1")
	pg(t, ctl, "init", "-q", "-b", "main")
	installHooks(t, filepath.Join(ctl, ".git"), mk)
	pg(t, ctl, "add", ".")
	pg(t, ctl, "commit", "-q", "-m", "c")
	if !exists(mk) {
		t.Fatal("control: hooks did not run with plain git; the test would prove nothing")
	}
	os.Remove(mk)

	vp, dir := e.newRepo("victim")
	bareV, bareDir := e.newBare(alice, "remote.git")
	pg(t, dir, "push", "-q", bareDir, "main")
	e.clone(alice, bareV, "user:/peer", CloneParams{}) // 推送／拉取的對象
	peerDir := filepath.Join(e.phys(alice), "peer")
	pg(t, dir, "remote", "add", "origin", bareV)
	pg(t, dir, "config", "branch.main.remote", "origin")
	pg(t, dir, "config", "branch.main.merge", "refs/heads/main")
	pg(t, dir, "fetch", "-q", bareDir, "+refs/heads/*:refs/remotes/origin/*")
	installHooks(t, filepath.Join(dir, ".git"), mk)
	installHooks(t, filepath.Join(peerDir, ".git"), mk)
	installHooks(t, bareDir, mk) // receive-pack 類的 hook 在遠端 bare repo 內

	// 這一輪的每一步都必須成功（失敗代表測試沒有真的跑到該操作）。
	step := func(method string, params any) {
		t.Helper()
		e.must(alice, method, vp, params)
		noMarker(t, mk, method)
	}
	writeFile(t, filepath.Join(dir, "a.txt"), "one\ntwo\nthree\nfour\n")
	writeFile(t, filepath.Join(dir, "new.txt"), "n\n")
	step("status", nil)
	step("refs", nil)
	step("graph", obj{"all": true})
	step("commit", obj{"rev": "HEAD"})
	for _, m := range []string{"worktree", "staged"} {
		step("diff", obj{"mode": m})
	}
	step("diff", obj{"mode": "commit", "rev": "HEAD"})
	step("tree", obj{"rev": "HEAD"})
	step("blame", obj{"path": "a.txt"})
	step("filelog", obj{"path": "a.txt"})
	step("search", obj{"q": "one", "type": "content", "rev": "HEAD"})
	step("search", obj{"q": "first", "type": "message"})
	step("resolve", obj{"rev": "HEAD"})
	step("remotes", nil)
	step("submodules", nil)
	step("gitignore", nil)
	step("gitignore/put", obj{"content": "*.tmp\n"})
	step("stage", obj{"paths": []string{"a.txt", "new.txt"}})
	step("unstage", obj{"paths": []string{"new.txt"}})
	step("stage-patch", obj{"patch": "diff --git a/new.txt b/new.txt\nnew file mode 100644\n--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1 @@\n+n\n"})
	step("commit/create", obj{"message": "second"})
	step("commit/create", obj{"message": "amended", "amend": true})
	step("branch/create", obj{"name": "feature", "checkout": true})
	writeFile(t, filepath.Join(dir, "f.txt"), "f\n")
	step("stage", obj{"paths": []string{"f.txt"}})
	step("commit/create", obj{"message": "feature work"})
	step("checkout", obj{"ref": "main"})
	step("tag/create", obj{"name": "t1", "message": "annotated"})
	step("merge", obj{"rev": "feature", "mode": "no-ff"})
	step("checkout", obj{"tag": "t1"})
	step("checkout", obj{"ref": "main"})
	pg(t, dir, "checkout", "-q", "-b", "pickme", "HEAD~2")
	commitFile(t, dir, "pick.txt", "p\n", "pick me")
	pg(t, dir, "checkout", "-q", "main")
	os.Remove(mk) // 上面三行用的是沒有防護的 git，會觸發 hook；只驗證接下來由 Service 執行的步驟
	step("cherry-pick", obj{"revs": []string{"pickme"}})
	step("revert", obj{"rev": "HEAD"})
	step("branch/create", obj{"name": "rb", "start": "HEAD~2"})
	step("rebase", obj{"onto": "rb"})
	writeFile(t, filepath.Join(dir, "a.txt"), "stash me\n")
	step("stash", obj{"action": "push"})
	step("stash", obj{"action": "pop"})
	step("discard", obj{"paths": []string{"a.txt"}, "confirm": true})
	step("reset", obj{"rev": "HEAD~1", "mode": "hard", "confirm": true})
	step("branch/rename", obj{"old": "rb", "new": "rb2"})
	step("branch/delete", obj{"name": "rb2", "force": true})
	step("tag/delete", obj{"name": "t1"})
	step("remote/add", obj{"name": "second", "url": "user:/remote.git"})
	step("remote/set-url", obj{"name": "second", "url": "user:/remote.git"})
	step("remote/remove", obj{"name": "second"})
	step("init", nil)

	// 衝突流程
	pg(t, dir, "checkout", "-q", "-b", "c1")
	commitFile(t, dir, "z.txt", "c1\n", "c1")
	pg(t, dir, "checkout", "-q", "main")
	commitFile(t, dir, "z.txt", "main\n", "main z")
	os.Remove(mk)
	if _, err := e.call(alice, "merge", vp, obj{"rev": "c1"}); err == nil {
		t.Fatal("expected conflict")
	}
	step("conflict", obj{"path": "z.txt"})
	step("resolve/write", obj{"path": "z.txt", "content": "ok\n"})
	step("continue", obj{"op": "merge"})
	if _, err := e.call(alice, "merge", vp, obj{"rev": "c1"}); err != nil {
		t.Fatal(err)
	}
	noMarker(t, mk, "merge")

	// 長時間操作：fetch／pull／push（含遠端 bare repo 的 receive 類 hook）與 clone（來源有 hook）
	if _, err := e.s.Push(bg, alice, PushParams{Repo: vp, SetUpstream: true}, nil); err != nil {
		t.Fatal(err)
	}
	noMarker(t, mk, "push")
	if _, err := e.s.Push(bg, alice, PushParams{Repo: vp, Tags: true}, nil); err != nil {
		t.Fatal(err)
	}
	commitFile(t, peerDir, "peer.txt", "p\n", "peer")
	os.Remove(mk)
	if _, err := e.s.Push(bg, alice, PushParams{Repo: "user:/peer"}, nil); err == nil {
		t.Fatal("peer push should be rejected (non fast-forward)")
	}
	if _, err := e.s.Fetch(bg, alice, FetchParams{Repo: "user:/peer"}, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := e.s.Pull(bg, alice, PullParams{Repo: "user:/peer", Mode: "merge"}, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := e.s.Push(bg, alice, PushParams{Repo: "user:/peer"}, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := e.s.Pull(bg, alice, PullParams{Repo: vp, Mode: "rebase"}, nil); err != nil {
		t.Fatal(err)
	}
	e.clone(alice, bareV, "user:/cloned", CloneParams{})
	noMarker(t, mk, "fetch/pull/push/clone")
	if exists(filepath.Join(e.phys(alice), "cloned", ".git", "hooks", "pre-commit")) {
		t.Fatal("clone copied a hook from the source")
	}
	// clone 之後的 repo 繼續操作
	writeFile(t, filepath.Join(e.phys(alice), "cloned", "q.txt"), "q\n")
	e.must(alice, "stage", "user:/cloned", obj{"paths": []string{"q.txt"}})
	e.must(alice, "commit/create", "user:/cloned", obj{"message": "after clone"})
	noMarker(t, mk, "post-clone commit")
}

type hostileKey struct{ key, value string }

var hostileConfigs = []hostileKey{
	{"filter.pwn.clean", "sh -c 'touch MARK'; cat"},
	{"filter.pwn.smudge", "sh -c 'touch MARK'; cat"},
	{"filter.pwn.process", "sh -c 'touch MARK'"},
	{"diff.pwn.command", "sh -c 'touch MARK'"},
	{"diff.pwn.textconv", "sh -c 'touch MARK; cat' #"},
	{"diff.external", "sh -c 'touch MARK' #"},
	{"merge.pwn.driver", "sh -c 'touch MARK' %O %A %B"},
	{"alias.status", "!touch MARK"},
	{"alias.pwn", "!touch MARK"},
	{"core.fsmonitor", "touch MARK"},
	{"core.sshCommand", "touch MARK"},
	{"core.pager", "touch MARK"},
	{"core.editor", "touch MARK"},
	{"core.askPass", "touch MARK"},
	{"core.gitProxy", "touch MARK"},
	{"core.hooksPath", "/tmp/hooks"},
	{"core.worktree", "/"},
	{"core.attributesFile", "/etc/passwd"},
	{"remote.origin.uploadpack", "touch MARK #"},
	{"remote.origin.receivepack", "touch MARK #"},
	{"remote.origin.vcs", "pwn"},
	{"remote.origin.proxy", "touch MARK"},
	{"url.ext::sh -c touch MARK %S.insteadOf", "https://example.com/"},
	{"url.ssh://evil/.insteadOf", "https://example.com/"},
	{"include.path", "/tmp/evil"},
	{"includeIf.gitdir:/.path", "/tmp/evil"},
	{"credential.helper", "!touch MARK"},
	{"gpg.program", "touch MARK"},
	{"gpg.ssh.program", "touch MARK"},
	{"sequence.editor", "touch MARK"},
	{"receive.fsckObjects", "false"},
	{"uploadpack.packObjectsHook", "touch MARK"},
	{"http.proxy", "http://evil/"},
	{"ssh.variant", "ssh"},
	{"remote.origin.url", "ext::sh -c touch% MARK"},
	{"remote.origin.pushurl", "--upload-pack=touch MARK"},
	{"submodule.x.url", "ext::sh -c touch% MARK"},
	{"submodule.x.update", "!touch MARK"},
}

// (b) 設定檔中任何會執行程式的項目 → unsafe_repo；marker 不得出現；隔離之後可用，marker 仍不得出現。
func TestHostileConfigRefusedThenQuarantined(t *testing.T) {
	e := newEnv(t)
	mk := marker(t)

	// 對照：沒有防護時 filter 會執行。
	ctl := filepath.Join(e.phys(alice), "ctl")
	writeFile(t, filepath.Join(ctl, "x.dat"), "1")
	writeFile(t, filepath.Join(ctl, ".gitattributes"), "*.dat filter=pwn\n")
	pg(t, ctl, "init", "-q", "-b", "main")
	pg(t, ctl, "config", "filter.pwn.clean", "sh -c 'touch "+mk+"'; cat")
	pg(t, ctl, "add", ".")
	if !exists(mk) {
		t.Fatal("control: the filter did not run with plain git")
	}
	os.Remove(mk)

	for _, h := range hostileConfigs {
		name := "r-" + strings.NewReplacer(".", "-", ":", "-", " ", "", "/", "-").Replace(h.key)
		vp, dir := e.newRepo(name)
		writeFile(t, filepath.Join(dir, ".gitattributes"), "*.dat filter=pwn diff=pwn merge=pwn\n")
		writeFile(t, filepath.Join(dir, "x.dat"), "data\n")
		pg(t, dir, "add", ".")
		pg(t, dir, "commit", "-q", "-m", "attrs")
		writeFile(t, filepath.Join(dir, "x.dat"), "data changed\n")

		// 用 `git config --file` 寫入（不執行任何東西）。
		val := strings.ReplaceAll(h.value, "MARK", mk)
		key := strings.ReplaceAll(h.key, "MARK", mk)
		if out, err := exec.Command("git", "config", "--file", filepath.Join(dir, ".git", "config"), key, val).CombinedOutput(); err != nil {
			t.Fatalf("%s: %v %s", h.key, err, out)
		}

		for _, op := range []struct {
			m string
			p any
		}{
			{"status", nil}, {"refs", nil}, {"diff", obj{"mode": "worktree"}}, {"stage", obj{"paths": []string{"x.dat"}}},
			{"commit/create", obj{"message": "x"}}, {"checkout", obj{"ref": "main", "force": true}}, {"merge", obj{"rev": "main"}},
			{"graph", nil}, {"blame", obj{"path": "x.dat"}},
		} {
			_, err := e.call(alice, op.m, vp, op.p)
			ge, ok := err.(*Error)
			if !ok || ge.Code != CodeUnsafeRepo {
				t.Fatalf("%s via %s: error = %v, want unsafe_repo", h.key, op.m, err)
			}
			if ge.Detail["file"] == "" || ge.Detail["reason"] == "" {
				t.Fatalf("%s: unsafe_repo detail incomplete: %v", h.key, ge.Detail)
			}
			noMarker(t, mk, h.key+" via "+op.m)
		}
		if _, err := e.s.Fetch(bg, alice, FetchParams{Repo: vp}, nil); err == nil {
			t.Fatalf("%s: fetch allowed", h.key)
		}
		if _, err := e.s.Push(bg, alice, PushParams{Repo: vp}, nil); err == nil {
			t.Fatalf("%s: push allowed", h.key)
		}
		noMarker(t, mk, h.key+" fetch/push")

		// 隔離：移除危險設定、保存原值；之後 repo 可用。
		q := e.must(alice, "quarantine", vp, nil)
		removed := list(t, q, "removed")
		if len(removed) == 0 {
			t.Fatalf("%s: quarantine removed nothing", h.key)
		}
		if _, still := q["still_unsafe"]; still {
			t.Fatalf("%s: still unsafe after quarantine: %v", h.key, q["still_unsafe"])
		}
		if !exists(filepath.Join(dir, ".git", "webos-quarantined-config.txt")) {
			t.Fatalf("%s: quarantine file missing", h.key)
		}
		e.must(alice, "status", vp, nil)
		e.must(alice, "stage", vp, obj{"paths": []string{"x.dat"}})
		e.must(alice, "commit/create", vp, obj{"message": "after quarantine"})
		noMarker(t, mk, h.key+" after quarantine")
	}
}

// (c) .git 符號連結／gitfile／alternates 指向其他使用者的 volume 或 volume 之外 → 拒絕。
func TestRepoStructureEscapesRefused(t *testing.T) {
	e := newEnv(t)
	bobRepo := filepath.Join(e.phys(bob), "secret")
	writeFile(t, filepath.Join(bobRepo, "s.txt"), "bob's secret\n")
	pg(t, bobRepo, "init", "-q", "-b", "main")
	pg(t, bobRepo, "add", ".")
	pg(t, bobRepo, "commit", "-q", "-m", "bob private")
	outside := filepath.Join(e.base, "outside")
	writeFile(t, filepath.Join(outside, "x"), "1")
	pg(t, outside, "init", "-q", "-b", "main")

	cases := map[string]func(dir string){
		"symlinked .git to another user": func(dir string) { os.Symlink(filepath.Join(bobRepo, ".git"), filepath.Join(dir, ".git")) },
		"symlinked .git outside volumes": func(dir string) { os.Symlink(filepath.Join(outside, ".git"), filepath.Join(dir, ".git")) },
		"gitfile to another user": func(dir string) {
			writeFile(t, filepath.Join(dir, ".git"), "gitdir: "+filepath.Join(bobRepo, ".git")+"\n")
		},
		"gitfile relative escape": func(dir string) {
			writeFile(t, filepath.Join(dir, ".git"), "gitdir: ../../bob/secret/.git\n")
		},
		"alternates to another user": func(dir string) {
			pg(t, dir, "init", "-q", "-b", "main")
			writeFile(t, filepath.Join(dir, ".git", "objects", "info", "alternates"), filepath.Join(bobRepo, ".git", "objects")+"\n")
		},
		"alternates relative escape": func(dir string) {
			pg(t, dir, "init", "-q", "-b", "main")
			writeFile(t, filepath.Join(dir, ".git", "objects", "info", "alternates"), "../../../../bob/secret/.git/objects\n")
		},
		"commondir (worktree)": func(dir string) {
			pg(t, dir, "init", "-q", "-b", "main")
			writeFile(t, filepath.Join(dir, ".git", "commondir"), filepath.Join(bobRepo, ".git")+"\n")
		},
	}
	for name, setup := range cases {
		dir := filepath.Join(e.phys(alice), "esc-"+strings.ReplaceAll(name, " ", "-"))
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		setup(dir)
		vp := "user:/" + filepath.Base(dir)
		for _, m := range []string{"status", "refs", "graph", "tree"} {
			p := any(nil)
			if m == "tree" {
				p = obj{"rev": "HEAD"}
			}
			_, err := e.call(alice, m, vp, p)
			if ge, ok := err.(*Error); !ok || ge.Code != CodeUnsafeRepo {
				t.Fatalf("%s via %s: error = %v, want unsafe_repo", name, m, err)
			}
		}
		if _, err := e.call(alice, "quarantine", vp, nil); err != nil {
			if ge, ok := err.(*Error); !ok || ge.Code != CodeUnsafeRepo {
				t.Fatalf("%s: quarantine error = %v", name, err)
			}
		}
		// quarantine 不能修復結構問題：仍然拒絕。
		if _, err := e.call(alice, "status", vp, nil); err == nil {
			t.Fatalf("%s: usable after quarantine", name)
		}
	}
	// clone 來源的結構檢查：alternates 指向別人的 volume
	bare := filepath.Join(e.phys(alice), "evil.git")
	pg(t, "", "init", "-q", "--bare", bare)
	writeFile(t, filepath.Join(bare, "objects", "info", "alternates"), filepath.Join(bobRepo, ".git", "objects")+"\n")
	if _, err := e.s.Clone(bg, alice, CloneParams{URL: "user:/evil.git", Dest: "user:/stolen"}, nil); err == nil {
		t.Fatal("cloned a source whose alternates point into another volume")
	} else {
		wantCode(t, err, CodeUnsafeRepo)
	}
	if exists(filepath.Join(e.phys(alice), "stolen")) {
		t.Fatal("clone left files")
	}
	// 路徑穿越
	for _, p := range []string{"user:/../bob/secret", "user:/x/../../bob/secret", "../bob/secret", "user:/./..", "/etc"} {
		if _, err := e.call(alice, "status", p, nil); err == nil {
			t.Fatalf("repo path %q accepted", p)
		}
	}
}

// (d) 權限：沒有權限的人不能讀或改別人的 repo；唯讀權限只允許讀取類操作。
func TestVFSPermissions(t *testing.T) {
	e := newEnv(t)
	if _, err := e.v.Stat(bg, alice, "shared:/"); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(e.shared, "team", "repo")
	writeFile(t, filepath.Join(dir, "a.txt"), "shared\n")
	pg(t, dir, "init", "-q", "-b", "main")
	pg(t, dir, "add", ".")
	pg(t, dir, "commit", "-q", "-m", "shared")
	bareDir := filepath.Join(e.shared, "team", "bare.git")
	pg(t, "", "init", "-q", "--bare", "-b", "main", bareDir)
	pg(t, dir, "push", "-q", bareDir, "main")
	pg(t, dir, "remote", "add", "origin", "shared:/team/bare.git")
	vp := "shared:/team/repo"
	eve := common.Principal{UserID: "eve"}

	readCalls := []struct {
		m string
		p any
	}{
		{"status", nil}, {"refs", nil}, {"graph", nil}, {"commit", obj{"rev": "HEAD"}}, {"diff", obj{"mode": "staged"}},
		{"tree", obj{"rev": "HEAD"}}, {"blame", obj{"path": "a.txt"}}, {"filelog", obj{"path": "a.txt"}},
		{"search", obj{"q": "shared", "type": "message"}}, {"resolve", obj{"rev": "HEAD"}}, {"remotes", nil}, {"submodules", nil}, {"gitignore", nil},
	}
	writeCalls := []struct {
		m string
		p any
	}{
		{"stage", obj{"paths": []string{"a.txt"}}}, {"unstage", obj{"paths": []string{"a.txt"}}}, {"discard", obj{"paths": []string{"a.txt"}, "confirm": true}},
		{"stage-patch", obj{"patch": "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-shared\n+x\n"}},
		{"commit/create", obj{"message": "m"}}, {"checkout", obj{"ref": "main"}}, {"branch/create", obj{"name": "b"}}, {"branch/delete", obj{"name": "b"}},
		{"branch/rename", obj{"old": "a", "new": "b"}}, {"tag/create", obj{"name": "t"}}, {"tag/delete", obj{"name": "t"}}, {"merge", obj{"rev": "main"}},
		{"rebase", obj{"onto": "main"}}, {"cherry-pick", obj{"revs": []string{"HEAD"}}}, {"revert", obj{"rev": "HEAD"}},
		{"reset", obj{"rev": "HEAD", "mode": "hard", "confirm": true}}, {"stash", obj{"action": "push"}}, {"continue", obj{"op": "merge"}},
		{"abort", obj{"op": "merge"}}, {"skip", obj{"op": "rebase"}}, {"resolve/write", obj{"path": "a.txt", "content": "x"}},
		{"gitignore/put", obj{"content": "x"}}, {"remote/add", obj{"name": "n", "url": "user:/x"}}, {"remote/remove", obj{"name": "origin"}},
		{"remote/set-url", obj{"name": "origin", "url": "user:/x"}}, {"quarantine", nil}, {"init", nil},
	}
	// viewers（bob）只有讀取權限；沒有任何群組的 eve 什麼都不行。
	for _, c := range readCalls {
		if _, err := e.call(bob, c.m, vp, c.p); err != nil {
			t.Errorf("bob read %s: %v", c.m, err)
		}
		if _, err := e.call(eve, c.m, vp, c.p); err == nil {
			t.Errorf("eve read %s allowed", c.m)
		}
	}
	for _, c := range writeCalls {
		if _, err := e.call(bob, c.m, vp, c.p); err == nil {
			t.Errorf("bob (read-only) %s allowed", c.m)
		} else if ge, ok := err.(*Error); !ok || ge.Code != CodeForbidden {
			t.Errorf("bob %s: error = %v, want forbidden", c.m, err)
		}
	}
	if pg(t, dir, "status", "--porcelain") != "" || pg(t, dir, "branch", "--list") != "* main" {
		t.Fatal("a read-only user changed the repository")
	}
	// 長時間操作
	if _, err := e.s.Fetch(bg, bob, FetchParams{Repo: vp}, nil); err == nil {
		t.Error("read-only fetch allowed")
	}
	if _, err := e.s.Pull(bg, bob, PullParams{Repo: vp}, nil); err == nil {
		t.Error("read-only pull allowed")
	}
	if _, err := e.s.Push(bg, bob, PushParams{Repo: vp}, nil); err == nil {
		t.Error("read-only push allowed")
	}
	if _, err := e.s.Clone(bg, bob, CloneParams{URL: "shared:/team/bare.git", Dest: "shared:/team/bobclone"}, nil); err == nil {
		t.Error("clone into a read-only volume allowed")
	}
	if _, err := e.s.Clone(bg, eve, CloneParams{URL: "shared:/team/bare.git", Dest: "user:/evesclone"}, nil); err == nil {
		t.Error("clone from an unreadable source allowed")
	}
	// 推到唯讀的遠端（alice 對 shared 只有讀取權限）：拒絕
	own := filepath.Join(e.phys(alice), "mine")
	writeFile(t, filepath.Join(own, "z"), "1")
	pg(t, own, "init", "-q", "-b", "main")
	pg(t, own, "add", ".")
	pg(t, own, "commit", "-q", "-m", "z")
	pg(t, own, "remote", "add", "origin", "shared:/team/bare.git")
	if _, err := e.s.Push(bg, alice, PushParams{Repo: "user:/mine"}, nil); err == nil {
		t.Error("push to a read-only remote allowed")
	} else {
		wantCode(t, err, CodeForbidden)
	}
	// 有寫入權限（carol：staff＋editors）可以操作；alice 讀取可、寫入不行。
	if _, err := e.call(carol, "stage", vp, obj{"paths": []string{"a.txt"}}); err != nil {
		t.Errorf("carol (editor) stage: %v", err)
	}
	if _, err := e.call(alice, "stage", vp, obj{"paths": []string{"a.txt"}}); err == nil {
		t.Error("alice (read-only on shared) stage allowed")
	}
	// 其他使用者的 user: volume 無法定址：bob 的 user:/ 是他自己的目錄。
	writeFile(t, filepath.Join(e.phys(alice), "private", "p"), "1")
	pg(t, filepath.Join(e.phys(alice), "private"), "init", "-q")
	if _, err := e.call(bob, "status", "user:/private", nil); err == nil {
		t.Error("bob can see alice's private repo")
	}
	if _, err := e.call(bob, "init", "user:/private", nil); err != nil {
		// bob 的 init 建立的是他自己的 user:/private，不是 alice 的。
		t.Errorf("bob init in his own volume: %v", err)
	}
	if exists(filepath.Join(e.phys(alice), "private", "p")) && !exists(filepath.Join(e.phys(alice), "private", ".git")) {
		t.Error("alice's repo was modified")
	}
}
