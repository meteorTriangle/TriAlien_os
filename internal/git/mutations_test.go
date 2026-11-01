package git

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// buildPatch 依 diff 的一個檔案組出 unified patch（與前端相同的做法）：
// sel 回傳 true 的 add／del 行會被選取；未選取的 add 行丟掉，未選取的 del 行改成 context。
func buildPatch(f FileDiff, hunks []int, sel func(h, l int) bool) string {
	var b strings.Builder
	fmt.Fprintf(&b, "diff --git a/%s b/%s\n--- a/%s\n+++ b/%s\n", f.Path, f.Path, f.Path, f.Path)
	for _, hi := range hunks {
		h := f.Hunks[hi]
		fmt.Fprintf(&b, "@@ -%d,%d +%d,%d @@\n", h.OldStart, h.OldLines, h.NewStart, h.NewLines) // 行數故意不重算
		for li, l := range h.Lines {
			switch l.T {
			case "ctx":
				b.WriteString(" " + l.Text + "\n")
			case "add":
				if sel(hi, li) {
					b.WriteString("+" + l.Text + "\n")
				}
			case "del":
				if sel(hi, li) {
					b.WriteString("-" + l.Text + "\n")
				} else {
					b.WriteString(" " + l.Text + "\n")
				}
			case "meta":
				b.WriteString(l.Text + "\n")
			}
		}
	}
	return b.String()
}

func numbered(n int) string {
	var b strings.Builder
	for i := 1; i <= n; i++ {
		fmt.Fprintf(&b, "line %d\n", i)
	}
	return b.String()
}

func TestStageUnstageDiscard(t *testing.T) {
	e := newEnv(t)
	vp, dir := e.newRepo("s")
	writeFile(t, filepath.Join(dir, "a.txt"), "changed\n")
	writeFile(t, filepath.Join(dir, "new.txt"), "n\n")
	writeFile(t, filepath.Join(dir, "d", "x.txt"), "x\n")
	e.must(alice, "stage", vp, obj{"paths": []string{"a.txt", "new.txt"}})
	if out := pg(t, dir, "diff", "--cached", "--name-status"); !strings.Contains(out, "M\ta.txt") || !strings.Contains(out, "A\tnew.txt") {
		t.Fatalf("staged: %s", out)
	}
	e.must(alice, "unstage", vp, obj{"paths": []string{"new.txt"}})
	if out := pg(t, dir, "diff", "--cached", "--name-only"); out != "a.txt" {
		t.Fatalf("after unstage: %q", out)
	}
	// 刪除檔案也可以 stage
	os.Remove(filepath.Join(dir, "a.txt"))
	e.must(alice, "stage", vp, obj{"paths": []string{"a.txt"}})
	if out := pg(t, dir, "diff", "--cached", "--name-status"); out != "D\ta.txt" {
		t.Fatalf("staged delete: %q", out)
	}
	e.must(alice, "unstage", vp, obj{"paths": []string{"a.txt"}})

	// discard 需要 confirm；追蹤中的檔案還原、未追蹤的檔案（含目錄）刪除
	if _, err := e.call(alice, "discard", vp, obj{"paths": []string{"a.txt"}}); err == nil {
		t.Fatal("discard without confirm")
	} else {
		wantCode(t, err, CodeBadRequest)
	}
	e.must(alice, "discard", vp, obj{"paths": []string{"a.txt", "new.txt", "d"}, "confirm": true})
	if readFile(t, filepath.Join(dir, "a.txt")) != "one\ntwo\nthree\n" || exists(filepath.Join(dir, "new.txt")) || exists(filepath.Join(dir, "d")) {
		t.Fatal("discard did not restore/clean")
	}
	// 不合法路徑
	for _, bad := range []string{"../x", ".git/config", "-f", "/abs", "a/../../b", ".GIT/hooks/x", "x\ny"} {
		if _, err := e.call(alice, "stage", vp, obj{"paths": []string{bad}}); err == nil {
			t.Fatalf("stage %q accepted", bad)
		}
	}
	// 萬用字元不展開：路徑 "*" 只指檔名為 * 的檔案
	writeFile(t, filepath.Join(dir, "p.txt"), "p")
	if _, err := e.call(alice, "stage", vp, obj{"paths": []string{"*"}}); err == nil {
		t.Fatal("glob path matched something")
	}
	if out := pg(t, dir, "diff", "--cached", "--name-only"); out != "" {
		t.Fatalf("glob expanded: %q", out)
	}
	// 沒有 commit 的 repo 也能 unstage
	d2 := filepath.Join(e.phys(alice), "fresh")
	writeFile(t, filepath.Join(d2, "f"), "1")
	pg(t, d2, "init", "-q", "-b", "main")
	pg(t, d2, "add", "f")
	e.must(alice, "unstage", "user:/fresh", obj{"paths": []string{"f"}})
	if out := pg(t, d2, "status", "--porcelain"); out != "?? f" {
		t.Fatalf("unborn unstage: %q", out)
	}
}

func TestHunkAndLineStagingRoundTrip(t *testing.T) {
	e := newEnv(t)
	vp, dir := e.newRepo("h")
	writeFile(t, filepath.Join(dir, "n.txt"), numbered(30))
	pg(t, dir, "add", ".")
	pg(t, dir, "commit", "-q", "-m", "numbers")
	mod := strings.Replace(numbered(30), "line 3\n", "line 3 changed\nadded A\nadded B\n", 1)
	mod = strings.Replace(mod, "line 27\n", "line 27 changed\n", 1)
	writeFile(t, filepath.Join(dir, "n.txt"), mod)

	diff := func(mode string) FileDiff {
		d, err := e.s.Diff(bg, alice, vp, DiffParams{Mode: mode, Path: "n.txt"})
		if err != nil || len(d.Files) != 1 {
			t.Fatalf("diff %s: %v %+v", mode, err, d)
		}
		return d.Files[0]
	}
	f := diff("worktree")
	if len(f.Hunks) != 2 {
		t.Fatalf("want 2 hunks, got %d", len(f.Hunks))
	}
	// 1) 只 stage 第二個 hunk
	e.must(alice, "stage-patch", vp, obj{"patch": buildPatch(f, []int{1}, func(int, int) bool { return true })})
	staged := pg(t, dir, "diff", "--cached", "-U0")
	if !strings.Contains(staged, "+line 27 changed") || strings.Contains(staged, "added A") {
		t.Fatalf("hunk staging: %s", staged)
	}
	if rest := diff("worktree"); len(rest.Hunks) != 1 {
		t.Fatalf("worktree should keep the first hunk: %+v", rest)
	}
	// 2) 第一個 hunk 只 stage 「added A」一行，以及把 line 3 的修改留在工作目錄
	f = diff("worktree")
	var addA int
	for li, l := range f.Hunks[0].Lines {
		if l.T == "add" && l.Text == "added A" {
			addA = li
		}
	}
	e.must(alice, "stage-patch", vp, obj{"patch": buildPatch(f, []int{0}, func(_, l int) bool { return l == addA })})
	cached := pg(t, dir, "diff", "--cached", "-U0")
	if !strings.Contains(cached, "+added A") || strings.Contains(cached, "+added B") || strings.Contains(cached, "line 3 changed") {
		t.Fatalf("line staging: %s", cached)
	}
	// 3) 反向：把剛剛 stage 的那一行取消
	sf := diff("staged")
	var idx int
	for hi, h := range sf.Hunks {
		for li, l := range h.Lines {
			if l.T == "add" && l.Text == "added A" {
				idx = hi*1000 + li
			}
		}
	}
	e.must(alice, "stage-patch", vp, obj{"reverse": true, "patch": buildPatch(sf, []int{idx / 1000}, func(h, l int) bool { return h*1000+l == idx })})
	if cached := pg(t, dir, "diff", "--cached", "-U0"); strings.Contains(cached, "added A") || !strings.Contains(cached, "line 27 changed") {
		t.Fatalf("after reverse: %s", cached)
	}
	// 4) 全部 stage 後，工作目錄沒有差異；整份 commit 與直接 add 的結果一致
	f = diff("worktree")
	e.must(alice, "stage-patch", vp, obj{"patch": buildPatch(f, []int{0}, func(int, int) bool { return true })})
	if out := pg(t, dir, "diff", "--name-only"); out != "" {
		t.Fatalf("worktree still differs: %q", out)
	}
	if got := pg(t, dir, "show", ":n.txt"); got+"\n" != mod {
		t.Fatalf("index content differs from working tree")
	}
}

func TestStagePatchRejectsUnsafePatches(t *testing.T) {
	e := newEnv(t)
	vp, dir := e.newRepo("p")
	good := "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1,3 +1,3 @@\n-one\n+ONE\n two\n three\n"
	e.must(alice, "stage-patch", vp, obj{"patch": good})

	cases := map[string]string{
		"parent path":   "diff --git a/../x b/../x\n--- a/../x\n+++ b/../x\n@@ -1 +1 @@\n-a\n+b\n",
		"dotgit":        "diff --git a/.git/config b/.git/config\n--- a/.git/config\n+++ b/.git/config\n@@ -1 +1 @@\n-a\n+b\n",
		"nested dotgit": "diff --git a/x/.GIT/hooks/pre-commit b/x/.GIT/hooks/pre-commit\nnew file mode 100755\n--- /dev/null\n+++ b/x/.GIT/hooks/pre-commit\n@@ -0,0 +1 @@\n+touch /tmp/x\n",
		"rename out":    "diff --git a/a.txt b/b.txt\nsimilarity index 100%\nrename from a.txt\nrename to ../outside\n",
		"rename dotgit": "diff --git a/a.txt b/b.txt\nsimilarity index 100%\nrename from a.txt\nrename to .git/HEAD\n",
		"quoted":        "diff --git \"a/x\\057..\\057y\" \"b/x\"\n--- \"a/x\\057..\\057y\"\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n",
		"absolute":      "diff --git a//etc/passwd b//etc/passwd\n--- a//etc/passwd\n+++ b//etc/passwd\n@@ -1 +1 @@\n-a\n+b\n",
		"binary":        "diff --git a/a.txt b/a.txt\nGIT binary patch\nliteral 0\n",
		"no header":     "--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-a\n+b\n",
		"garbage":       "diff --git a/a.txt b/a.txt\nrandom: x\n",
		"split path":    "diff --git a/ok b/../x b/ok b/../x\n--- a/ok b/../x\n+++ b/ok b/../x\n@@ -1 +1 @@\n-a\n+b\n",
		"empty":         "",
		"nul":           "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-a\x00\n+b\n",
		"dash path":     "diff --git a/-x b/-x\n--- a/-x\n+++ b/-x\n@@ -1 +1 @@\n-a\n+b\n",
		"bad hunk line": "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n*a\n",
	}
	for name, patch := range cases {
		if _, err := e.call(alice, "stage-patch", vp, obj{"patch": patch}); err == nil {
			t.Errorf("%s: patch accepted", name)
		} else if ge, ok := err.(*Error); !ok || ge.Code != CodeBadRequest {
			t.Errorf("%s: error = %v, want bad_request", name, err)
		}
	}
	if exists(filepath.Join(dir, "..", "outside")) || exists(filepath.Join(dir, ".git", "hooks", "pre-commit")) {
		t.Fatal("a rejected patch had an effect")
	}
}

func TestCommitAmendIdentity(t *testing.T) {
	e := newEnv(t)
	vp, dir := e.newRepo("c")
	writeFile(t, filepath.Join(dir, "b.txt"), "b\n")
	e.must(alice, "stage", vp, obj{"paths": []string{"b.txt"}})
	if _, err := e.call(alice, "commit/create", vp, obj{"message": "  "}); err == nil {
		t.Fatal("empty message accepted")
	}
	r := e.must(alice, "commit/create", vp, obj{"message": "add b\n\nbody line", "sign_off": true})
	if r["sha"] != pg(t, dir, "rev-parse", "HEAD") {
		t.Fatalf("sha = %v", r)
	}
	if got := pg(t, dir, "log", "-1", "--format=%an <%ae>|%cn|%B"); !strings.HasPrefix(got, "alice <alice@webos.local>|alice|add b") || !strings.Contains(got, "Signed-off-by: alice <alice@webos.local>") {
		t.Fatalf("identity/message: %q", got)
	}
	// amend：沒有 message 時沿用舊訊息
	writeFile(t, filepath.Join(dir, "c.txt"), "c\n")
	e.must(alice, "stage", vp, obj{"paths": []string{"c.txt"}})
	e.must(alice, "commit/create", vp, obj{"amend": true})
	if n := pg(t, dir, "rev-list", "--count", "HEAD"); n != "2" || pg(t, dir, "log", "-1", "--format=%s") != "add b" {
		t.Fatalf("amend: count=%s", n)
	}
	e.must(alice, "commit/create", vp, obj{"amend": true, "message": "renamed"})
	if pg(t, dir, "log", "-1", "--format=%s") != "renamed" {
		t.Fatal("amend message")
	}
	// IdentityProvider
	e.s.Identity = fixedIdentity{"Ada L", "ada@example.org"}
	writeFile(t, filepath.Join(dir, "d.txt"), "d\n")
	e.must(alice, "stage", vp, obj{"paths": []string{"d.txt"}})
	e.must(alice, "commit/create", vp, obj{"message": "as ada"})
	if got := pg(t, dir, "log", "-1", "--format=%an <%ae>|%cn <%ce>"); got != "Ada L <ada@example.org>|Ada L <ada@example.org>" {
		t.Fatalf("provider identity: %q", got)
	}
	// 環境變數注入的身分不被採用：名稱含換行時退回預設
	e.s.Identity = fixedIdentity{"bad\nname", "x@y"}
	writeFile(t, filepath.Join(dir, "e.txt"), "e\n")
	e.must(alice, "stage", vp, obj{"paths": []string{"e.txt"}})
	e.must(alice, "commit/create", vp, obj{"message": "fallback"})
	if got := pg(t, dir, "log", "-1", "--format=%an"); got != "alice" {
		t.Fatalf("fallback identity: %q", got)
	}
}

type fixedIdentity struct{ name, email string }

func (f fixedIdentity) Identity(_ context.Context, _ string) (string, string, error) {
	return f.name, f.email, nil
}
