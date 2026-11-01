package git

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// buildHistory 建立：main 上 c1(first)、c2、c3；feature 從 c2 分出一個 commit，再合併回 main（no-ff）；v1 標籤在 c2；v2 是 annotated。
func buildHistory(t *testing.T, e *testEnv) (vpath, dir string) {
	vpath, dir = e.newRepo("proj")
	writeFile(t, filepath.Join(dir, "a.txt"), "one\ntwo\nthree\nfour\n")
	writeFile(t, filepath.Join(dir, "src", "main.go"), "package main\n")
	pg(t, dir, "add", ".")
	pg(t, dir, "commit", "-q", "-m", "second")
	pg(t, dir, "tag", "v1")
	pg(t, dir, "checkout", "-q", "-b", "feature")
	writeFile(t, filepath.Join(dir, "f.txt"), "feature\n")
	pg(t, dir, "add", ".")
	pg(t, dir, "commit", "-q", "-m", "on feature")
	pg(t, dir, "checkout", "-q", "main")
	writeFile(t, filepath.Join(dir, "a.txt"), "ONE\ntwo\nthree\nfour\n")
	pg(t, dir, "commit", "-q", "-am", "third")
	pg(t, dir, "merge", "-q", "--no-ff", "-m", "merge feature", "feature")
	pg(t, dir, "tag", "-a", "v2", "-m", "release two")
	return vpath, dir
}

func TestStatusAndRefs(t *testing.T) {
	e := newEnv(t)
	vp, dir := buildHistory(t, e)
	writeFile(t, filepath.Join(dir, "a.txt"), "ONE\ntwo\nthree\nfour\nfive\n")
	writeFile(t, filepath.Join(dir, "new.txt"), "x\n")
	writeFile(t, filepath.Join(dir, "staged.txt"), "s\n")
	pg(t, dir, "add", "staged.txt")
	pg(t, dir, "mv", "src/main.go", "src/app.go")

	st := e.must(alice, "status", vp, nil)
	if st["branch"] != "main" || st["detached"] != false || st["state"] != nil {
		t.Fatalf("status = %v", st)
	}
	got := map[string]string{}
	for _, f := range list(t, st, "files") {
		m := f.(obj)
		got[m["path"].(string)] = m["index"].(string) + m["worktree"].(string)
		if m["path"] == "src/app.go" && m["orig_path"] != "src/main.go" {
			t.Fatalf("rename: %v", m)
		}
	}
	want := map[string]string{"a.txt": ".M", "new.txt": "??", "staged.txt": "A.", "src/app.go": "R."}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("status[%s] = %q, want %q (all: %v)", k, got[k], v, got)
		}
	}

	refs := e.must(alice, "refs", vp, nil)
	if refs["head"] != "main" {
		t.Fatalf("head = %v", refs["head"])
	}
	names := map[string]bool{}
	for _, b := range list(t, refs, "branches") {
		m := b.(obj)
		names[m["name"].(string)] = m["current"].(bool)
		if m["subject"] == "" || m["time"] == "" || len(m["sha"].(string)) != 40 {
			t.Fatalf("branch = %v", m)
		}
	}
	if !names["main"] || names["feature"] {
		t.Fatalf("branches = %v", names)
	}
	tags := map[string]obj{}
	for _, tg := range list(t, refs, "tags") {
		m := tg.(obj)
		tags[m["name"].(string)] = m
	}
	if tags["v1"]["annotated"] != false || tags["v2"]["annotated"] != true || tags["v2"]["message"] != "release two" ||
		tags["v2"]["target"] == tags["v2"]["sha"] || tags["v1"]["target"] != tags["v1"]["sha"] {
		t.Fatalf("tags = %v", tags)
	}
	pg(t, dir, "stash", "-q")
	refs = e.must(alice, "refs", vp, nil)
	if s := list(t, refs, "stashes"); len(s) != 1 || s[0].(obj)["index"].(float64) != 0 {
		t.Fatalf("stashes = %v", s)
	}
}

func TestStatusUnbornAndDetached(t *testing.T) {
	e := newEnv(t)
	dir := filepath.Join(e.phys(alice), "empty")
	writeFile(t, filepath.Join(dir, "x"), "1")
	pg(t, dir, "init", "-q", "-b", "main")
	st := e.must(alice, "status", "user:/empty", nil)
	if st["branch"] != "main" || st["head"] != "" {
		t.Fatalf("%v", st)
	}
	g := e.must(alice, "graph", "user:/empty", nil)
	if len(list(t, g, "rows")) != 0 {
		t.Fatal("expected no rows")
	}
	vp, _ := e.newRepo("r2")
	if _, err := e.call(alice, "checkout", vp, obj{}); err == nil { // 沒有目標：應該失敗
		t.Fatal("checkout without target accepted")
	}
}

func TestGraphLanesAndFilters(t *testing.T) {
	e := newEnv(t)
	vp, _ := buildHistory(t, e)
	g, err := e.s.Graph(bg, alice, vp, GraphParams{All: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(g.Rows) != 5 || g.Total == nil || *g.Total != 5 {
		t.Fatalf("rows = %d total = %v", len(g.Rows), g.Total)
	}
	if g.Rows[0].Subject != "merge feature" || len(g.Rows[0].Parents) != 2 {
		t.Fatalf("row0 = %+v", g.Rows[0])
	}
	var hasHead, hasTag bool
	for _, r := range g.Rows[0].Refs {
		hasHead = hasHead || r.Type == "head"
		hasTag = hasTag || (r.Type == "tag" && r.Name == "v2")
	}
	if !hasHead || !hasTag {
		t.Fatalf("refs = %+v", g.Rows[0].Refs)
	}
	checkLanes(t, g.Rows)
	// 合併列必須有兩條往下的線（兩個 parent）。
	if len(g.Rows[0].Edges) < 2 {
		t.Fatalf("merge edges = %+v", g.Rows[0].Edges)
	}

	page, _ := e.s.Graph(bg, alice, vp, GraphParams{All: true, Skip: 1, Limit: 2})
	if len(page.Rows) != 2 || page.Rows[0].Sha != g.Rows[1].Sha || page.Total != nil {
		t.Fatalf("page = %+v", page)
	}
	if len(page.Rows[1].Edges) == 0 {
		t.Fatal("last row of a page must still carry edges")
	}
	for i := range page.Rows {
		if page.Rows[i].Lane != g.Rows[i+1].Lane || len(page.Rows[i].Edges) != len(g.Rows[i+1].Edges) {
			t.Fatalf("paged lanes differ at %d", i)
		}
	}

	f, _ := e.s.Graph(bg, alice, vp, GraphParams{Grep: "FEATURE"})
	if len(f.Rows) != 2 || f.Rows[0].Lane != 0 || len(f.Rows[0].Edges) != 0 {
		t.Fatalf("grep = %+v", f.Rows)
	}
	a, _ := e.s.Graph(bg, alice, vp, GraphParams{Author: "pat@example", Path: "src/main.go"})
	if len(a.Rows) != 1 || a.Rows[0].Subject != "second" {
		t.Fatalf("path filter = %+v", a.Rows)
	}
	px, _ := e.s.Graph(bg, alice, vp, GraphParams{Pickaxe: "feature"})
	if len(px.Rows) != 1 || px.Rows[0].Subject != "on feature" {
		t.Fatalf("pickaxe = %+v", px.Rows)
	}
	if _, err := e.s.Graph(bg, alice, vp, GraphParams{Rev: "--all"}); err == nil {
		t.Fatal("rev starting with - must be rejected")
	}
	r, _ := e.s.Graph(bg, alice, vp, GraphParams{Rev: "v1"})
	if len(r.Rows) != 2 {
		t.Fatalf("rev v1 rows = %d", len(r.Rows))
	}
}

// checkLanes 驗證不變量：每條線的欄位有效、非根 commit 有往 parent 的線、下一列的圓點有進入的線（新分支頂端除外）。
func checkLanes(t *testing.T, rows []GraphRow) {
	t.Helper()
	for i, r := range rows {
		if r.Lane < 0 {
			t.Fatalf("row %d lane %d", i, r.Lane)
		}
		if i == len(rows)-1 {
			continue
		}
		next := rows[i+1]
		incoming := false
		for _, ed := range r.Edges {
			if ed.From < 0 || ed.To < 0 || ed.Color < 0 || ed.Color >= colorCount {
				t.Fatalf("row %d bad edge %+v", i, ed)
			}
			if ed.To == next.Lane {
				incoming = true
			}
		}
		isParent := false
		for _, p := range r.Parents {
			isParent = isParent || p == next.Sha
		}
		if isParent && !incoming {
			t.Fatalf("row %d: next commit is a parent but no edge reaches lane %d: %+v", i, next.Lane, r.Edges)
		}
		fromDot := 0
		for _, ed := range r.Edges {
			if ed.From == r.Lane {
				fromDot++
			}
		}
		if len(r.Parents) > 0 && fromDot < 1 {
			t.Fatalf("row %d has parents but no edge from the dot", i)
		}
	}
}

func TestCommitDiffTreeFileBlameLogSearchResolve(t *testing.T) {
	e := newEnv(t)
	vp, dir := buildHistory(t, e)

	c := e.must(alice, "commit", vp, obj{"rev": "v1"})
	if c["message"] != "second" || len(list(t, c, "parents")) != 1 {
		t.Fatalf("commit = %v", c)
	}
	files := map[string]obj{}
	for _, f := range list(t, c, "files") {
		files[f.(obj)["path"].(string)] = f.(obj)
	}
	if files["a.txt"]["status"] != "M" || files["a.txt"]["additions"].(float64) != 1 || files["src/main.go"]["status"] != "A" {
		t.Fatalf("files = %v", files)
	}
	if st := c["stats"].(obj); st["files"].(float64) != 2 || st["additions"].(float64) != 2 {
		t.Fatalf("stats = %v", st)
	}
	root := e.must(alice, "commit", vp, obj{"rev": "HEAD~1^^"}) // 第一個 commit（merge 的 first-parent 的 parent）
	if len(list(t, root, "parents")) != 0 || len(list(t, root, "files")) != 1 {
		t.Fatalf("root = %v", root)
	}
	if _, err := e.call(alice, "commit", vp, obj{"rev": "nope"}); err == nil {
		t.Fatal("expected not found")
	} else {
		wantCode(t, err, CodeNotFound)
	}

	// diff 各模式
	d := e.must(alice, "diff", vp, obj{"mode": "commit", "rev": "v1"})
	if f := list(t, d, "files"); len(f) != 2 {
		t.Fatalf("diff commit = %v", d)
	}
	rng := e.must(alice, "diff", vp, obj{"mode": "range", "base": "v1", "rev": "v2", "path": "a.txt"})
	f0 := list(t, rng, "files")[0].(obj)
	if f0["path"] != "a.txt" || f0["additions"].(float64) != 1 || f0["deletions"].(float64) != 1 {
		t.Fatalf("range diff = %v", f0)
	}
	h := list(t, f0, "hunks")[0].(obj)
	lines := list(t, h, "lines")
	if h["old_start"].(float64) != 1 || lines[0].(obj)["t"] != "del" || lines[0].(obj)["o"].(float64) != 1 || lines[1].(obj)["t"] != "add" || lines[1].(obj)["n"].(float64) != 1 {
		t.Fatalf("hunk = %v", h)
	}
	writeFile(t, filepath.Join(dir, "a.txt"), "ONE\ntwo\nthree\nfour\nfive")
	writeFile(t, filepath.Join(dir, "u.txt"), "u1\nu2\n")
	writeFile(t, filepath.Join(dir, "bin.dat"), "a\x00b")
	wt := e.must(alice, "diff", vp, obj{"mode": "worktree", "path": "a.txt"})
	hl := list(t, list(t, list(t, wt, "files")[0].(obj), "hunks")[0].(obj), "lines")
	var meta bool
	for _, l := range hl {
		meta = meta || l.(obj)["t"] == "meta"
	}
	if !meta {
		t.Fatalf("expected no-newline meta line: %v", hl)
	}
	un := e.must(alice, "diff", vp, obj{"mode": "worktree", "path": "u.txt"})
	if f := list(t, un, "files")[0].(obj); f["status"] != "A" || f["additions"].(float64) != 2 {
		t.Fatalf("untracked diff = %v", f)
	}
	bn := e.must(alice, "diff", vp, obj{"mode": "worktree", "path": "bin.dat"})
	if f := list(t, bn, "files")[0].(obj); f["binary"] != true {
		t.Fatalf("binary diff = %v", f)
	}
	pg(t, dir, "add", "a.txt")
	sg := e.must(alice, "diff", vp, obj{"mode": "staged"})
	if len(list(t, sg, "files")) != 1 {
		t.Fatalf("staged = %v", sg)
	}
	ctx0 := 0
	if z, _ := e.s.Diff(bg, alice, vp, DiffParams{Mode: "commit", Rev: "v1", Context: &ctx0}); len(z.Files) != 2 {
		t.Fatal("context 0")
	}
	if _, err := e.call(alice, "diff", vp, obj{"mode": "commit", "rev": "-x"}); err == nil {
		t.Fatal("bad rev accepted")
	}

	// tree / file
	tr := e.must(alice, "tree", vp, obj{"rev": "v1"})
	ents := list(t, tr, "entries")
	if ents[0].(obj)["type"] != "tree" || ents[0].(obj)["name"] != "src" || ents[1].(obj)["size"].(float64) != 19 {
		t.Fatalf("tree = %v", ents)
	}
	sub := e.must(alice, "tree", vp, obj{"rev": "v1", "path": "src"})
	if list(t, sub, "entries")[0].(obj)["name"] != "main.go" || sub["path"] != "src" {
		t.Fatalf("subtree = %v", sub)
	}
	var buf bytes.Buffer
	var info BlobInfo
	if err := e.s.ReadBlob(bg, alice, vp, "v1", "a.txt", 0, func(i BlobInfo) error { info = i; return nil }, &buf); err != nil {
		t.Fatal(err)
	}
	if buf.String() != "one\ntwo\nthree\nfour\n" || info.Size != 19 || len(info.Sha) != 40 {
		t.Fatalf("blob = %q %+v", buf.String(), info)
	}
	if err := e.s.ReadBlob(bg, alice, vp, "v1", "a.txt", 5, nil, &buf); err == nil {
		t.Fatal("expected too_large")
	} else {
		wantCode(t, err, CodeTooLarge)
	}
	if err := e.s.ReadBlob(bg, alice, vp, "v1", "src", 0, nil, &buf); err == nil {
		t.Fatal("tree is not a file")
	}
	for _, bad := range []string{"../x", ".git/config", "-x", "/etc/passwd", "a/.GIT/x"} {
		if err := e.s.ReadBlob(bg, alice, vp, "v1", bad, 0, nil, &buf); err == nil {
			t.Fatalf("path %q accepted", bad)
		}
	}

	// blame / filelog
	bl := e.must(alice, "blame", vp, obj{"path": "a.txt", "rev": "v2"})
	bls := list(t, bl, "lines")
	if len(bls) != 4 || bls[0].(obj)["text"] != "ONE" || bls[1].(obj)["author"] != "Pat" {
		t.Fatalf("blame = %v", bls)
	}
	if bl["commits"].(obj)[bls[0].(obj)["sha"].(string)].(obj)["subject"] != "third" {
		t.Fatalf("blame commits = %v", bl["commits"])
	}
	pg(t, dir, "mv", "src/main.go", "src/renamed.go")
	pg(t, dir, "commit", "-q", "-m", "rename")
	fl := e.must(alice, "filelog", vp, obj{"path": "src/renamed.go"})
	if rows := list(t, fl, "rows"); len(rows) != 2 || rows[1].(obj)["subject"] != "second" {
		t.Fatalf("filelog = %v", fl)
	}

	// search
	for typ, q := range map[string]string{"message": "feature", "author": "Pat", "pickaxe": "feature"} {
		s := e.must(alice, "search", vp, obj{"q": q, "type": typ})
		if len(list(t, s, "results")) == 0 {
			t.Fatalf("search %s found nothing", typ)
		}
	}
	sc := e.must(alice, "search", vp, obj{"q": "three", "type": "content", "rev": "v1"})
	r0 := list(t, sc, "results")[0].(obj)
	if r0["path"] != "a.txt" || r0["line"].(float64) != 3 || r0["text"] != "three" {
		t.Fatalf("content search = %v", sc)
	}

	// resolve
	rs := e.must(alice, "resolve", vp, obj{"rev": "v2"})
	if rs["type"] != "tag" || rs["target"] == nil || rs["ref"] != "refs/tags/v2" {
		t.Fatalf("resolve tag = %v", rs)
	}
	if r := e.must(alice, "resolve", vp, obj{"rev": "v1"}); r["type"] != "commit" || r["ref"] != "refs/tags/v1" {
		t.Fatalf("resolve = %v", r)
	}
	if r := e.must(alice, "resolve", vp, obj{"rev": "HEAD~1^{tree}"}); r["type"] != "tree" {
		t.Fatalf("resolve tree = %v", r)
	}
	if _, err := e.call(alice, "resolve", vp, obj{"rev": "missing"}); err == nil {
		t.Fatal("expected not found")
	} else {
		wantCode(t, err, CodeNotFound)
	}
}

func TestRemotesSubmodulesGitignore(t *testing.T) {
	e := newEnv(t)
	vp, dir := e.newRepo("r")
	pg(t, dir, "remote", "add", "origin", "https://example.com/x/y.git")
	e.must(alice, "remote/add", vp, obj{"name": "up", "url": "user:/some/bare.git"})
	e.must(alice, "remote/set-url", vp, obj{"name": "up", "url": "git@github.com:a/b.git"})
	rem := list(t, e.must(alice, "remotes", vp, nil), "remotes")
	if len(rem) != 2 || rem[1].(obj)["url"] != "ssh://git@github.com/a/b.git" {
		t.Fatalf("remotes = %v", rem)
	}
	e.must(alice, "remote/remove", vp, obj{"name": "up"})
	if len(list(t, e.must(alice, "remotes", vp, nil), "remotes")) != 1 {
		t.Fatal("remove failed")
	}
	for _, bad := range []string{"ext::sh -c id", "--upload-pack=x", "file:///etc", "http://example.com/x", "https://user:pw@example.com/x.git", "-oProxyCommand=x"} {
		if _, err := e.call(alice, "remote/add", vp, obj{"name": "bad", "url": bad}); err == nil {
			t.Fatalf("remote url %q accepted", bad)
		}
	}
	if _, err := e.call(alice, "remote/add", vp, obj{"name": "--x", "url": "https://example.com/a.git"}); err == nil {
		t.Fatal("remote name accepted")
	}

	// stored credentials are stripped from the output
	pg(t, dir, "config", "remote.origin.pushurl", "ssh://deploy@example.com/x.git")
	rem = list(t, e.must(alice, "remotes", vp, nil), "remotes")
	if rem[0].(obj)["push_url"] != "ssh://deploy@example.com/x.git" {
		t.Fatalf("push_url = %v", rem[0])
	}

	// submodules（唯讀）：用 update-index 加入 gitlink
	pg(t, dir, "update-index", "--add", "--cacheinfo", "160000,"+strings.Repeat("a", 40)+",lib/dep")
	writeFile(t, filepath.Join(dir, ".gitmodules"), "[submodule \"lib/dep\"]\n\tpath = lib/dep\n\turl = https://example.com/dep.git\n")
	pg(t, dir, "add", ".gitmodules")
	sm := list(t, e.must(alice, "submodules", vp, nil), "submodules")
	if len(sm) != 1 || sm[0].(obj)["state"] != "uninitialized" || sm[0].(obj)["url"] != "https://example.com/dep.git" {
		t.Fatalf("submodules = %v", sm)
	}
	writeFile(t, filepath.Join(dir, ".gitmodules"), "[submodule \"lib/dep\"]\n\tpath = lib/dep\n\turl = ext::sh -c touch%20/tmp/x\n")
	pg(t, dir, "add", ".gitmodules")
	if sm := list(t, e.must(alice, "submodules", vp, nil), "submodules"); sm[0].(obj)["state"] != "unsafe_url" {
		t.Fatalf("submodules = %v", sm)
	}

	// gitignore 讀寫
	if g := e.must(alice, "gitignore", vp, nil); g["content"] != "" || g["path"] != ".gitignore" {
		t.Fatalf("gitignore = %v", g)
	}
	e.must(alice, "gitignore/put", vp, obj{"content": "*.log\nbuild/\n"})
	if g := e.must(alice, "gitignore", vp, nil); g["content"] != "*.log\nbuild/\n" {
		t.Fatalf("gitignore = %v", g)
	}
	if err := os.MkdirAll(filepath.Join(dir, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	e.must(alice, "gitignore/put", vp, obj{"path": "sub", "content": "x\n"})
	if readFile(t, filepath.Join(dir, "sub", ".gitignore")) != "x\n" {
		t.Fatal("nested gitignore not written")
	}
	if _, err := e.call(alice, "gitignore/put", vp, obj{"path": "../x", "content": "x"}); err == nil {
		t.Fatal("path escape accepted")
	}
	if _, err := e.call(alice, "gitignore/put", vp, obj{"path": ".git", "content": "x"}); err == nil {
		t.Fatal(".git accepted")
	}
}
