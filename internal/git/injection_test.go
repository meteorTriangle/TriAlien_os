package git

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// (e) 惡意的 clone 來源：bare repo 的設定、hooks、.gitmodules、.gitattributes 都是惡意的。
func TestMaliciousCloneSource(t *testing.T) {
	e := newEnv(t)
	mk := marker(t)

	work := filepath.Join(e.phys(alice), "evilwork")
	writeFile(t, filepath.Join(work, "README"), "hello\n")
	writeFile(t, filepath.Join(work, "x.dat"), "payload\n")
	writeFile(t, filepath.Join(work, ".gitattributes"), "*.dat filter=pwn diff=pwn merge=pwn\n")
	writeFile(t, filepath.Join(work, ".gitmodules"), "[submodule \"a\"]\n\tpath = sub\n\turl = ext::sh -c touch% "+mk+"\n"+
		"[submodule \"b\"]\n\tpath = sub2\n\turl = -oProxyCommand=touch "+mk+"\n"+
		"[submodule \"c\"]\n\tpath = sub3\n\turl = ../../../../etc\n\tupdate = !touch "+mk+"\n")
	pg(t, work, "init", "-q", "-b", "main")
	pg(t, work, "add", ".")
	pg(t, work, "update-index", "--add", "--cacheinfo", "160000,"+strings.Repeat("b", 40)+",sub")
	pg(t, work, "update-index", "--add", "--cacheinfo", "160000,"+strings.Repeat("c", 40)+",sub2")
	pg(t, work, "update-index", "--add", "--cacheinfo", "160000,"+strings.Repeat("d", 40)+",sub3")
	pg(t, work, "commit", "-q", "-m", "hostile content")

	bare := filepath.Join(e.phys(alice), "hostile.git")
	pg(t, "", "clone", "-q", "--bare", work, bare)
	installHooks(t, bare, mk)
	for _, kv := range [][2]string{
		{"filter.pwn.smudge", "sh -c 'touch " + mk + "'; cat"}, {"filter.pwn.clean", "sh -c 'touch " + mk + "'; cat"},
		{"core.fsmonitor", "touch " + mk}, {"core.sshCommand", "touch " + mk}, {"alias.co", "!touch " + mk},
		{"uploadpack.packObjectsHook", "touch " + mk}, {"core.hooksPath", "/nonexistent"}, {"receive.denyCurrentBranch", "ignore"},
		{"remote.origin.uploadpack", "touch " + mk},
	} {
		pg(t, "", "--git-dir="+bare, "config", kv[0], kv[1])
	}
	os.Remove(mk)

	res, err := e.s.Clone(bg, alice, CloneParams{URL: "user:/hostile.git", Dest: "user:/pwned"}, nil)
	if err != nil {
		t.Fatalf("clone of a hostile (but structurally sound) source: %v", err)
	}
	noMarker(t, mk, "clone")
	dest := filepath.Join(e.phys(alice), "pwned")
	if res["repo"] != "user:/pwned" {
		t.Fatalf("clone = %v", res)
	}
	// 子模組沒有被初始化，來源的 hook 與設定都沒有被帶進來。
	if exists(filepath.Join(dest, ".git", "modules")) {
		t.Fatal("submodules were initialised")
	}
	cfg := pg(t, dest, "config", "--local", "--list")
	for _, bad := range []string{"submodule.", "filter.", "fsmonitor", "alias.", "sshcommand", "uploadpack", mk} {
		if strings.Contains(strings.ToLower(cfg), strings.ToLower(bad)) {
			t.Fatalf("clone inherited %q from the source:\n%s", bad, cfg)
		}
	}
	if entries, _ := os.ReadDir(filepath.Join(dest, ".git", "hooks")); len(entries) != 0 {
		t.Fatalf("clone has hooks: %v", entries)
	}
	for _, d := range []string{"sub", "sub2", "sub3"} {
		if entries, _ := os.ReadDir(filepath.Join(dest, d)); len(entries) != 0 {
			t.Fatalf("%s is not an empty placeholder", d)
		}
	}
	// 之後所有操作都安全：包括 .gitattributes 指到不存在的 filter driver。
	e.must(alice, "status", "user:/pwned", nil)
	writeFile(t, filepath.Join(dest, "x.dat"), "changed\n")
	e.must(alice, "diff", "user:/pwned", obj{"mode": "worktree"})
	e.must(alice, "stage", "user:/pwned", obj{"paths": []string{"x.dat"}})
	e.must(alice, "commit/create", "user:/pwned", obj{"message": "work"})
	e.must(alice, "checkout", "user:/pwned", obj{"ref": "main", "force": true})
	sm := list(t, e.must(alice, "submodules", "user:/pwned", nil), "submodules")
	if len(sm) != 3 {
		t.Fatalf("submodules = %v", sm)
	}
	for _, s := range sm {
		if st := s.(obj)["state"]; st != "unsafe_url" && st != "uninitialized" {
			t.Fatalf("submodule state = %v", st)
		}
	}
	// fetch／pull／push 回到惡意的來源（來源 repo 設定被檢查，hostile 設定 → 拒絕，而不是執行）
	if _, err := e.s.Fetch(bg, alice, FetchParams{Repo: "user:/pwned"}, nil); err == nil {
		t.Fatal("fetch from a source with a hostile config should be refused")
	} else {
		wantCode(t, err, CodeUnsafeRepo)
	}
	noMarker(t, mk, "fetch from hostile")
	// 隔離來源設定後可以 fetch，且仍不執行任何東西。
	e.must(alice, "quarantine", "user:/hostile.git", nil)
	if _, err := e.s.Fetch(bg, alice, FetchParams{Repo: "user:/pwned"}, nil); err != nil {
		t.Fatalf("fetch after quarantining the source: %v", err)
	}
	noMarker(t, mk, "fetch after quarantine")
	// 推送到惡意的 bare（hooks 存在）也不會執行
	installHooks(t, bare, mk)
	if _, err := e.s.Push(bg, alice, PushParams{Repo: "user:/pwned", Branch: "main"}, nil); err == nil {
		// 非 fast-forward 拒絕或成功都可以；重點是沒有執行
		_ = err
	}
	noMarker(t, mk, "push to hostile bare")
}

// 帶有 .git 項目的 commit（以 plumbing 製作）：clone 不得把檔案寫進 .git。
func TestCloneSourceWithDotGitEntries(t *testing.T) {
	e := newEnv(t)
	mk := marker(t)
	bare := filepath.Join(e.phys(alice), "dotgit.git")
	pg(t, "", "init", "-q", "--bare", "-b", "main", bare)
	hook := writeBlob(t, bare, "#!/bin/sh\ntouch "+mk+"\n")
	readme := writeBlob(t, bare, "hi\n")
	tree := func(entries string) string {
		cmd := pgIn(t, "", entries, "--git-dir="+bare, "mktree")
		return cmd
	}
	hooksTree := tree("100755 blob " + hook + "\tpost-checkout\n")
	for _, name := range []string{".git", ".GIT"} {
		inner := tree("040000 tree " + hooksTree + "\thooks\n")
		root, err := tryMktree(t, bare, "040000 tree "+inner+"\t"+name+"\n100644 blob "+readme+"\tREADME\n")
		if err != nil {
			t.Logf("git refused to build a tree with %q: %v (fine)", name, err)
			continue
		}
		commit := pg(t, "", "--git-dir="+bare, "commit-tree", root, "-m", "evil")
		pg(t, "", "--git-dir="+bare, "update-ref", "refs/heads/main", commit)
		dest := "user:/dg-" + strings.Trim(name, ".")
		_, cerr := e.s.Clone(bg, alice, CloneParams{URL: "user:/dotgit.git", Dest: dest}, nil)
		noMarker(t, mk, "clone with "+name+" entry")
		d := filepath.Join(e.phys(alice), "dg-"+strings.Trim(name, "."))
		if exists(filepath.Join(d, ".git", "hooks", "post-checkout")) {
			t.Fatalf("hook was written through a %q tree entry", name)
		}
		t.Logf("clone with %q entry: err=%v", name, cerr)
	}
}

func writeBlob(t *testing.T, gitDir, content string) string {
	t.Helper()
	return pgIn(t, "", content, "--git-dir="+gitDir, "hash-object", "-w", "--stdin")
}

func pgIn(t *testing.T, dir, stdin string, args ...string) string {
	t.Helper()
	out, err := tryGit(dir, stdin, args...)
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return out
}

func tryMktree(t *testing.T, bare, entries string) (string, error) {
	return tryGit("", entries, "--git-dir="+bare, "mktree")
}

// (f) 所有字串參數的參數注入：一律拒絕（bad_request／not_found／forbidden），而且沒有任何東西被執行。
func TestArgumentInjectionRejected(t *testing.T) {
	e := newEnv(t)
	mk := marker(t)
	vp, dir := e.newRepo("inj")
	pg(t, dir, "tag", "v1")
	writeFile(t, filepath.Join(dir, "a.txt"), "changed\n")

	badRevs := []string{"-x", "--upload-pack=touch " + mk, "--output=" + mk, "-oProxyCommand=touch " + mk, "--exec=touch " + mk,
		"$(touch " + mk + ")", "`touch " + mk + "`", ";touch " + mk, "a b", "a\nb", "HEAD:a.txt", "a..b", "--", "-", "--end-of-options", ""}
	badPaths := []string{"../x", "a/../../x", ".git/hooks/x", ".git/config", "/etc/passwd", "-x", "--upload-pack=x", ".GIT/hooks/x", "x/.git/y",
		"a\nb", "x\\y", "\"quoted\"", "a/..", "..", ".git", ""}
	badNames := append([]string{"a..b", "x.lock", "a~1", "a^", "a:b", "a*", "a?", "a[b", "@{u}", "@", "a b", "/a", "a/", "a//b", ".hidden/x", "x/.lock"}, badRevs...)
	badURLs := []string{"--upload-pack=touch " + mk, "-oProxyCommand=touch " + mk, "ext::sh -c touch " + mk, "fd::17", "file:///etc", "/abs/path", "git://example.com/x",
		"ssh://-oProxyCommand=touch%20" + mk + "/x", "https://-x/y", "-u touch " + mk, "user:/../x", "https://localhost/x", "https://127.0.0.1/x", "https://10.0.0.1/x",
		"https://[::1]/x", "http://example.com/x", "https://u:p@example.com/x", "user@-oProxyCommand=x:path", "ssh://user@-oProxyCommand=touch%20x/path", "https://example.com/x y", "",
		"https://192.168.1.1/x", "https://169.254.169.254/latest", "https://foo.internal/x", "ssh://localhost/x"}

	type c struct {
		m string
		p func(v string) any
	}
	revCalls := []c{
		{"commit", func(v string) any { return obj{"rev": v} }},
		{"diff", func(v string) any { return obj{"mode": "commit", "rev": v} }},
		{"diff", func(v string) any { return obj{"mode": "range", "base": v, "rev": "HEAD"} }},
		{"diff", func(v string) any { return obj{"mode": "range", "base": "HEAD", "rev": v} }},
		{"tree", func(v string) any { return obj{"rev": v} }},
		{"blame", func(v string) any { return obj{"rev": v, "path": "a.txt"} }},
		{"filelog", func(v string) any { return obj{"rev": v, "path": "a.txt"} }},
		{"search", func(v string) any { return obj{"rev": v, "q": "x", "type": "content"} }},
		{"search", func(v string) any { return obj{"rev": v, "q": "x", "type": "message"} }},
		{"resolve", func(v string) any { return obj{"rev": v} }},
		{"graph", func(v string) any { return obj{"rev": v} }},
		{"checkout", func(v string) any { return obj{"sha": v} }},
		{"branch/create", func(v string) any { return obj{"name": "ok", "start": v} }},
		{"tag/create", func(v string) any { return obj{"name": "ok", "rev": v} }},
		{"merge", func(v string) any { return obj{"rev": v} }},
		{"rebase", func(v string) any { return obj{"onto": v} }},
		{"cherry-pick", func(v string) any { return obj{"revs": []string{v}} }},
		{"revert", func(v string) any { return obj{"rev": v} }},
		{"reset", func(v string) any { return obj{"rev": v, "mode": "hard", "confirm": true} }},
	}
	pathCalls := []c{
		{"tree", func(v string) any { return obj{"rev": "HEAD", "path": v} }},
		{"blame", func(v string) any { return obj{"path": v} }},
		{"filelog", func(v string) any { return obj{"path": v} }},
		{"graph", func(v string) any { return obj{"path": v} }},
		{"diff", func(v string) any { return obj{"mode": "worktree", "path": v} }},
		{"conflict", func(v string) any { return obj{"path": v} }},
		{"stage", func(v string) any { return obj{"paths": []string{v}} }},
		{"unstage", func(v string) any { return obj{"paths": []string{v}} }},
		{"discard", func(v string) any { return obj{"paths": []string{v}, "confirm": true} }},
		{"resolve/write", func(v string) any { return obj{"path": v, "content": "x"} }},
	}
	nameCalls := []c{
		{"checkout", func(v string) any { return obj{"ref": v} }},
		{"checkout", func(v string) any { return obj{"tag": v} }},
		{"checkout", func(v string) any { return obj{"ref": v, "create": true} }},
		{"branch/create", func(v string) any { return obj{"name": v} }},
		{"branch/delete", func(v string) any { return obj{"name": v, "force": true} }},
		{"branch/rename", func(v string) any { return obj{"old": v, "new": "zzz"} }},
		{"branch/rename", func(v string) any { return obj{"old": "main", "new": v} }},
		{"tag/create", func(v string) any { return obj{"name": v} }},
		{"tag/delete", func(v string) any { return obj{"name": v} }},
		{"remote/remove", func(v string) any { return obj{"name": v} }},
		{"remote/add", func(v string) any { return obj{"name": v, "url": "user:/x"} }},
		{"init", func(v string) any { return obj{"branch": v} }},
	}
	urlCalls := []c{
		{"remote/add", func(v string) any { return obj{"name": "n1", "url": v} }},
		{"remote/set-url", func(v string) any { return obj{"name": "origin", "url": v} }},
	}
	allowed := func(err error) bool {
		ge, ok := err.(*Error)
		return ok && (ge.Code == CodeBadRequest || ge.Code == CodeNotFound || ge.Code == CodeForbidden)
	}
	run := func(calls []c, values []string) {
		for _, call := range calls {
			for _, v := range values {
				_, err := e.call(alice, call.m, vp, call.p(v))
				if err == nil {
					t.Errorf("%s accepted %q: %v", call.m, v, call.p(v))
				} else if !allowed(err) {
					t.Errorf("%s with %q: error = %v (want bad_request/not_found/forbidden)", call.m, v, err)
				}
				noMarker(t, mk, call.m+" "+v)
			}
		}
	}
	// 對 rev 的 not_found 也算拒絕；但帶空白的 "" 對 commit 等表示 HEAD，所以不放進 revs（空 rev 預設 HEAD）。
	run(revCalls, filterNonEmpty(badRevs))
	run(pathCalls, filterNonEmpty(badPaths))
	run(nameCalls, filterNonEmpty(badNames))
	run(urlCalls, filterNonEmpty(badURLs))
	// 空字串路徑（必要欄位）
	for _, call := range pathCalls[1:2] {
		if _, err := e.call(alice, call.m, vp, call.p("")); err == nil {
			t.Errorf("%s accepted an empty path", call.m)
		}
	}

	// 長時間操作的參數
	for _, u := range badURLs {
		if _, err := e.s.Clone(bg, alice, CloneParams{URL: u, Dest: "user:/cl"}, nil); err == nil {
			t.Errorf("clone accepted url %q", u)
		}
	}
	for _, d := range []string{"user:/../x", "-x", "../x", "user:/a/../../x", "user:/", "user:/.git", "user:/-x", "shared:/nope/x", "user:/a/.git"} {
		if _, err := e.s.Clone(bg, alice, CloneParams{URL: "user:/inj", Dest: d}, nil); err == nil {
			t.Errorf("clone accepted dest %q", d)
		}
	}
	for _, b := range []string{"--upload-pack=touch " + mk, "-x", "a..b", "x y"} {
		if _, err := e.s.Clone(bg, alice, CloneParams{URL: "user:/inj", Dest: "user:/cl2", Branch: b}, nil); err == nil {
			t.Errorf("clone accepted branch %q", b)
		}
		if _, err := e.s.Clone(bg, alice, CloneParams{URL: "user:/inj", Dest: "user:/cl2", Tag: b}, nil); err == nil {
			t.Errorf("clone accepted tag %q", b)
		}
		if _, err := e.s.Fetch(bg, alice, FetchParams{Repo: vp, Remote: b}, nil); err == nil {
			t.Errorf("fetch accepted remote %q", b)
		}
		if _, err := e.s.Pull(bg, alice, PullParams{Repo: vp, Remote: b}, nil); err == nil {
			t.Errorf("pull accepted remote %q", b)
		}
		if _, err := e.s.Pull(bg, alice, PullParams{Repo: vp, Branch: b}, nil); err == nil {
			t.Errorf("pull accepted branch %q", b)
		}
		if _, err := e.s.Push(bg, alice, PushParams{Repo: vp, Remote: b}, nil); err == nil {
			t.Errorf("push accepted remote %q", b)
		}
		if _, err := e.s.Push(bg, alice, PushParams{Repo: vp, Branch: b}, nil); err == nil {
			t.Errorf("push accepted branch %q", b)
		}
	}
	if _, err := e.s.Clone(bg, alice, CloneParams{URL: "user:/inj", Dest: "user:/cl3", Depth: -1}, nil); err == nil {
		t.Error("negative depth accepted")
	}
	// repo 設定裡藏的遠端網址／refspec（由 repo 的寫入者放入）
	for _, v := range []string{"--upload-pack=touch " + mk, "ext::sh -c touch " + mk, "-oProxyCommand=x"} {
		pg(t, dir, "config", "remote.evil.url", v)
		if _, err := e.s.Fetch(bg, alice, FetchParams{Repo: vp, Remote: "evil"}, nil); err == nil {
			t.Errorf("fetch used stored url %q", v)
		}
		noMarker(t, mk, "stored url "+v)
	}
	pg(t, dir, "config", "--unset-all", "remote.evil.url")
	pg(t, dir, "config", "remote.evil.url", "user:/inj")
	pg(t, dir, "config", "remote.evil.fetch", "--upload-pack=x:y")
	if _, err := e.s.Fetch(bg, alice, FetchParams{Repo: vp, Remote: "evil"}, nil); err == nil {
		t.Error("fetch used a hostile stored refspec")
	}

	// 訊息類的字串是「資料」：以 - 開頭也不會被當成選項。
	pg(t, dir, "config", "--unset-all", "remote.evil.fetch")
	writeFile(t, filepath.Join(dir, "a.txt"), "changed again\n")
	e.must(alice, "stage", vp, obj{"paths": []string{"a.txt"}})
	e.must(alice, "commit/create", vp, obj{"message": "--amend --author=evil <e@e>"})
	if pg(t, dir, "log", "-1", "--format=%an|%s") != "alice|--amend --author=evil <e@e>" {
		t.Fatalf("commit message was interpreted: %q", pg(t, dir, "log", "-1", "--format=%an|%s"))
	}
	e.must(alice, "tag/create", vp, obj{"name": "msgtag", "message": "-d x"})
	e.must(alice, "stash", vp, obj{"action": "push", "message": "--include-untracked"}) // 工作目錄乾淨時 stash 會失敗，不重要
	noMarker(t, mk, "messages")
	// graph 的搜尋字串是 `--grep=<值>`，不會被當成選項。
	if g, err := e.s.Graph(bg, alice, vp, GraphParams{Grep: "--all", Author: "--help", Pickaxe: "--stat"}); err != nil || len(g.Rows) != 0 {
		t.Fatalf("graph filters: %v %v", err, g)
	}
	if _, err := e.call(alice, "search", vp, obj{"q": "--open-files-in-pager=touch " + mk, "type": "content", "rev": "HEAD"}); err != nil {
		t.Fatalf("content search with a dash query: %v", err)
	}
	noMarker(t, mk, "search")
}

func filterNonEmpty(in []string) []string {
	var out []string
	for _, s := range in {
		if s != "" {
			out = append(out, s)
		}
	}
	return out
}
