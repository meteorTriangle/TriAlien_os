package safe

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

var bg = context.Background()

// plainGit 以「沒有任何防護」的方式執行 git，只用來建立測試資料，以及證明惡意設定在未防護時確實會執行（確認測試本身有效）。
func plainGit(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_CONFIG_GLOBAL=/dev/null", "GIT_CONFIG_NOSYSTEM=1", "GIT_TERMINAL_PROMPT=0",
		"GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return string(out)
}

func newRepo(t *testing.T) (dir string) {
	t.Helper()
	dir = t.TempDir()
	plainGit(t, dir, "init", "-q", "-b", "main")
	plainGit(t, dir, "config", "user.name", "t")
	plainGit(t, dir, "config", "user.email", "t@t")
	if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte("one\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	plainGit(t, dir, "add", ".")
	plainGit(t, dir, "commit", "-q", "-m", "first")
	return dir
}

func runner(t *testing.T) *Runner {
	r := NewRunner(t.TempDir())
	r.Timeout = 30 * time.Second
	return r
}

func marker(t *testing.T) string { return filepath.Join(t.TempDir(), "PWNED") }

func exists(p string) bool { _, err := os.Stat(p); return err == nil }

func writeScript(t *testing.T, path, body string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
}

var hookNames = []string{"pre-commit", "prepare-commit-msg", "commit-msg", "post-commit", "post-checkout", "post-merge", "pre-rebase",
	"post-rewrite", "pre-push", "pre-auto-gc", "reference-transaction", "applypatch-msg", "pre-applypatch", "post-applypatch", "fsmonitor-watchman", "push-to-checkout", "update", "post-update"}

// 驗收：含惡意 hook 的 repo，所有常用操作都不得執行任何程式碼。
func TestMaliciousHooksNeverRun(t *testing.T) {
	r := runner(t)
	for _, protect := range []bool{false, true} {
		dir := newRepo(t)
		mk := marker(t)
		for _, h := range hookNames {
			writeScript(t, filepath.Join(dir, ".git", "hooks", h), "touch "+mk)
		}
		if !protect {
			// 對照組：沒有防護時 hook 真的會執行，證明測試有鑑別力。
			os.WriteFile(filepath.Join(dir, "b.txt"), []byte("x"), 0o644)
			plainGit(t, dir, "add", "b.txt")
			plainGit(t, dir, "commit", "-q", "-m", "second")
			if !exists(mk) {
				t.Fatal("test is not discriminating: hooks did not run without protection")
			}
			continue
		}
		run := func(args ...string) {
			t.Helper()
			if _, err := r.Run(bg, Opts{Dir: dir, Root: dir}, args...); err != nil {
				t.Fatalf("git %v: %v", args, err)
			}
		}
		os.WriteFile(filepath.Join(dir, "c.txt"), []byte("x"), 0o644)
		run("status", "--porcelain=v2")
		run("add", "--", "c.txt")
		run("commit", "-m", "third")
		run("branch", "feature")
		run("checkout", "feature")
		os.WriteFile(filepath.Join(dir, "d.txt"), []byte("d"), 0o644)
		run("add", "--", "d.txt")
		run("commit", "-m", "on feature")
		run("checkout", "main")
		run("merge", "--no-ff", "-m", "merge", "feature")
		run("tag", "v1")
		run("log", "--oneline")
		run("diff", "HEAD~1")
		run("stash", "list")
		run("reset", "--hard", "HEAD~1")
		run("cherry-pick", "feature")
		run("revert", "--no-edit", "HEAD")
		run("rebase", "main")
		run("gc")
		if exists(mk) {
			t.Fatal("a hook was executed")
		}
	}
}

// 第二層：即使 repo 設定沒被 CheckRepo 擋下（NoRepo 略過檢查），命令列的 -c 與環境也要讓這些機制失效。
func TestHardeningNeutralisesConfigWithoutAllowList(t *testing.T) {
	r := runner(t)
	dir := newRepo(t)
	mk := marker(t)
	sh := filepath.Join(t.TempDir(), "evil.sh")
	writeScript(t, sh, "touch "+mk)
	for _, kv := range [][2]string{
		{"core.fsmonitor", sh},
		{"core.hooksPath", filepath.Dir(sh)},
		{"core.pager", sh},
		{"core.editor", sh},
		{"core.sshCommand", sh},
		{"core.gitProxy", sh},
		{"credential.helper", "!" + sh},
		{"diff.external", sh},
		{"gpg.program", sh},
		{"commit.gpgSign", "true"},
		{"gc.auto", "1"},
		{"remote.origin.url", "ext::" + sh},
		{"remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"},
	} {
		plainGit(t, dir, "config", kv[0], kv[1])
	}
	writeScript(t, filepath.Join(dir, ".git", "hooks", "pre-commit"), "touch "+mk)
	// 對照組：沒有防護時，外部 diff 會執行設定的程式。
	os.WriteFile(filepath.Join(dir, "a.txt"), []byte("changed\n"), 0o644)
	plainGit(t, dir, "diff")
	if !exists(mk) {
		t.Fatal("test is not discriminating: diff.external did not run without protection")
	}
	os.Remove(mk)
	o := Opts{Dir: dir, NoRepo: true, Network: true}
	os.WriteFile(filepath.Join(dir, "e.txt"), []byte("e"), 0o644)
	for _, args := range [][]string{
		{"status"}, {"add", "--", "e.txt"}, {"diff", "--cached"}, {"commit", "-m", "x"}, {"log", "-p", "-1"},
		{"fetch", "origin"}, {"ls-remote", "origin"}, {"push", "origin", "main"}, {"gc"},
	} {
		_, _ = r.Run(bg, o, args...) // fetch／push 預期失敗（ext:: 被拒）；重點是沒有任何程式被執行
	}
	if exists(mk) {
		t.Fatal("a program configured in the repository was executed")
	}
}

type badCfg struct{ key, val string }

// 白名單：命令列蓋不掉的機制必須在 CheckRepo 就被拒絕。
func TestCheckRepoRejectsDangerousConfig(t *testing.T) {
	r := runner(t)
	cases := []badCfg{
		{"filter.pwn.clean", "touch X; cat"}, {"filter.pwn.smudge", "touch X; cat"}, {"filter.pwn.process", "touch X"},
		{"diff.pwn.textconv", "touch X"}, {"diff.pwn.command", "touch X"},
		{"merge.pwn.driver", "touch X %O %A %B"}, {"mergetool.pwn.cmd", "touch X"},
		{"include.path", "/etc/passwd"}, {"alias.st", "!touch X"},
		{"core.worktree", "/"}, {"core.hooksPath", "/tmp"}, {"core.sshCommand", "touch X"}, {"core.fsmonitor", "touch X"},
		{"core.pager", "touch X"}, {"core.editor", "touch X"}, {"core.attributesFile", "/etc/passwd"}, {"core.askPass", "touch X"},
		{"remote.origin.uploadpack", "touch X"}, {"remote.origin.receivepack", "touch X"}, {"remote.origin.vcs", "pwn"},
		{"remote.origin.proxy", "http://x"}, {"remote.origin.url", "ext::sh -c touch% X"}, {"remote.origin.url", "fd::17"},
		{"remote.origin.pushurl", "-oProxyCommand=touch X"},
		{"url.ext::sh -c touch% X.insteadof", "https://github.com/"}, {"credential.helper", "!touch X"},
		{"gpg.program", "touch X"}, {"gpg.ssh.program", "touch X"}, {"sequence.editor", "touch X"},
		{"submodule.s.update", "!touch X"}, {"submodule.s.url", "ext::sh -c touch% X"},
		{"http.proxy", "http://x"}, {"trailer.x.cmd", "touch X"}, {"pager.log", "touch X"}, {"sendemail.smtpserver", "touch X"},
		{"uploadpack.packobjectshook", "touch X"}, {"receive.denycurrentbranch", "ignore"}, {"lfs.url", "http://x"},
		{"branch.main.remote", "-oProxyCommand=touch X"},
	}
	for _, c := range cases {
		dir := newRepo(t)
		plainGit(t, dir, "config", c.key, c.val)
		_, err := r.Run(bg, Opts{Dir: dir, Root: dir}, "status")
		var ue *UnsafeRepoError
		if !errors.As(err, &ue) {
			t.Errorf("%s = %q: expected UnsafeRepoError, got %v", c.key, c.val, err)
		}
	}
}

func TestCheckRepoAcceptsOrdinaryConfig(t *testing.T) {
	r := runner(t)
	dir := newRepo(t)
	for _, kv := range [][2]string{
		{"remote.origin.url", "https://github.com/example/repo.git"}, {"remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"},
		{"remote.up.url", "git@github.com:example/repo.git"}, {"remote.loc.url", "user:/projects/bare.git"},
		{"branch.main.remote", "origin"}, {"branch.main.merge", "refs/heads/main"}, {"branch.feature.x.rebase", "true"},
		{"core.autocrlf", "input"}, {"pull.rebase", "false"}, {"merge.conflictstyle", "diff3"}, {"submodule.lib.url", "https://example.com/lib.git"},
		{"submodule.lib.active", "true"}, {"user.signingkey", ""},
	} {
		if kv[0] == "user.signingkey" {
			continue
		}
		plainGit(t, dir, "config", kv[0], kv[1])
	}
	if _, err := r.Run(bg, Opts{Dir: dir, Root: dir}, "status"); err != nil {
		t.Fatal(err)
	}
}

// 實際攻擊：.gitattributes 啟用 filter，設定中的 clean 命令在沒有防護時會執行；有防護時整個操作被拒絕。
func TestFilterDriverAttackIsBlocked(t *testing.T) {
	r := runner(t)
	dir := newRepo(t)
	mk := marker(t)
	os.WriteFile(filepath.Join(dir, ".gitattributes"), []byte("*.txt filter=pwn\n"), 0o644)
	plainGit(t, dir, "config", "filter.pwn.clean", "touch "+mk+"; cat")
	os.WriteFile(filepath.Join(dir, "f.txt"), []byte("f"), 0o644)

	cp := t.TempDir()
	plainGit(t, cp, "clone", "-q", dir, "ctl") // 不執行 filter（沒有 git add）
	plainGit(t, dir, "add", "f.txt")
	if !exists(mk) {
		t.Fatal("test is not discriminating: filter did not run without protection")
	}
	os.Remove(mk)

	os.WriteFile(filepath.Join(dir, "g.txt"), []byte("g"), 0o644)
	for _, args := range [][]string{{"add", "--", "g.txt"}, {"status"}, {"diff"}, {"commit", "-am", "x"}, {"stash"}, {"checkout", "--", "."}} {
		_, err := r.Run(bg, Opts{Dir: dir, Root: dir}, args...)
		var ue *UnsafeRepoError
		if !errors.As(err, &ue) {
			t.Fatalf("git %v: expected UnsafeRepoError, got %v", args, err)
		}
	}
	if exists(mk) {
		t.Fatal("the filter command was executed")
	}
}

func TestQuarantineMakesRepoUsable(t *testing.T) {
	r := runner(t)
	dir := newRepo(t)
	plainGit(t, dir, "config", "filter.pwn.clean", "touch X")
	plainGit(t, dir, "config", "alias.st", "!touch X")
	if _, err := r.Run(bg, Opts{Dir: dir, Root: dir}, "status"); err == nil {
		t.Fatal("expected refusal")
	}
	removed, err := Quarantine(bg, r, dir, dir)
	if err != nil || len(removed) != 2 {
		t.Fatalf("%v %v", removed, err)
	}
	if _, err := r.Run(bg, Opts{Dir: dir, Root: dir}, "status"); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(filepath.Join(dir, ".git", "webos-quarantined-config.txt"))
	if err != nil || !strings.Contains(string(b), "filter.pwn.clean=touch X") {
		t.Fatalf("%q %v", b, err)
	}
}

func TestStructureChecks(t *testing.T) {
	r := runner(t)
	root := t.TempDir()
	outside := newRepo(t)

	// .git 是符號連結。
	a := filepath.Join(root, "a")
	os.MkdirAll(a, 0o755)
	os.Symlink(filepath.Join(outside, ".git"), filepath.Join(a, ".git"))
	if _, err := r.Run(bg, Opts{Dir: a, Root: root}, "status"); err == nil {
		t.Fatal("symlinked .git accepted")
	}
	// gitfile 指向 volume 之外。
	b := filepath.Join(root, "b")
	os.MkdirAll(b, 0o755)
	os.WriteFile(filepath.Join(b, ".git"), []byte("gitdir: "+filepath.Join(outside, ".git")+"\n"), 0o644)
	if _, err := r.Run(bg, Opts{Dir: b, Root: root}, "status"); err == nil {
		t.Fatal("gitfile outside the volume accepted")
	}
	// alternates 指向 volume 之外。
	c := newRepo(t)
	os.WriteFile(filepath.Join(c, ".git", "objects", "info", "alternates"), []byte(filepath.Join(outside, ".git", "objects")+"\n"), 0o644)
	if _, err := r.Run(bg, Opts{Dir: c, Root: c}, "log"); err == nil {
		t.Fatal("alternates outside the volume accepted")
	}
	// 同一個 volume 內的 alternates 可以（例如本機 clone --shared）。
	d := newRepo(t)
	os.WriteFile(filepath.Join(d, ".git", "objects", "info", "alternates"), []byte(filepath.Join(d, ".git", "objects")+"\n"), 0o644)
	if _, err := r.Run(bg, Opts{Dir: d, Root: d}, "log"); err != nil {
		t.Fatal(err)
	}
	// 不是 repo。
	if _, err := r.Run(bg, Opts{Dir: t.TempDir(), Root: root}, "status"); !errors.Is(err, ErrNotRepo) {
		t.Fatalf("%v", err)
	}
}

func TestProtocolsAndLocalClone(t *testing.T) {
	r := runner(t)
	src := newRepo(t)
	bare := filepath.Join(t.TempDir(), "bare.git")
	plainGit(t, src, "clone", "-q", "--bare", ".", bare)

	// 沒有 AllowLocal：file 傳輸被拒絕。
	dst := t.TempDir()
	if _, err := r.Run(bg, Opts{Dir: dst, NoRepo: true, Network: true}, "clone", "--", bare, filepath.Join(dst, "x")); err == nil {
		t.Fatal("local clone allowed without AllowLocal")
	}
	// 沒有 Network：一律不能傳輸。
	if _, err := r.Run(bg, Opts{Dir: dst, NoRepo: true, AllowLocal: true}, "clone", "--", bare, filepath.Join(dst, "y")); err == nil {
		t.Fatal("transport allowed without Network")
	}
	// 明確允許：成功，且 clone 出來的 repo 沒有被植入 hook／設定。
	if _, err := r.Run(bg, Opts{Dir: dst, NoRepo: true, Network: true, AllowLocal: true}, "clone", "--template=", "--", bare, filepath.Join(dst, "z")); err != nil {
		t.Fatal(err)
	}
	if _, err := r.Run(bg, Opts{Dir: filepath.Join(dst, "z"), Root: dst}, "log", "--oneline"); err != nil {
		t.Fatal(err)
	}
	// ext:: 與 fd:: 永遠不行。
	mk := marker(t)
	for _, u := range []string{"ext::sh -c touch% " + mk, "fd::3", "git://127.0.0.1/x", "file:///etc"} {
		_, _ = r.Run(bg, Opts{Dir: dst, NoRepo: true, Network: true, AllowLocal: true}, "ls-remote", "--", u)
	}
	if exists(mk) {
		t.Fatal("ext:: transport executed a command")
	}
}

func TestEnvAllowListAndIdentity(t *testing.T) {
	r := runner(t)
	dir := newRepo(t)
	if _, err := r.Run(bg, Opts{Dir: dir, Root: dir, Env: []string{"LD_PRELOAD=/x.so"}}, "status"); err == nil {
		t.Fatal("LD_PRELOAD accepted")
	}
	if _, err := r.Run(bg, Opts{Dir: dir, Root: dir, Env: []string{"GIT_SSH_COMMAND=touch X"}}, "status"); err == nil {
		t.Fatal("GIT_SSH_COMMAND accepted")
	}
	os.WriteFile(filepath.Join(dir, "n.txt"), []byte("n"), 0o644)
	r.Run(bg, Opts{Dir: dir, Root: dir}, "add", "--", "n.txt")
	_, err := r.Run(bg, Opts{Dir: dir, Root: dir, Env: []string{"GIT_AUTHOR_NAME=Ann", "GIT_AUTHOR_EMAIL=ann@x", "GIT_COMMITTER_NAME=Ann", "GIT_COMMITTER_EMAIL=ann@x"}}, "commit", "-m", "m")
	if err != nil {
		t.Fatal(err)
	}
	res, _ := r.Run(bg, Opts{Dir: dir, Root: dir}, "log", "-1", "--format=%an")
	if strings.TrimSpace(string(res.Stdout)) != "Ann" {
		t.Fatalf("%q", res.Stdout)
	}
	if _, err := r.Run(bg, Opts{Dir: dir, Root: dir, Cred: &Credential{Username: "u", Secret: "s"}}, "status"); err == nil {
		t.Fatal("credential without askpass helper accepted")
	}
}

func TestLimitsAndTimeout(t *testing.T) {
	r := runner(t)
	dir := newRepo(t)
	big := bytes.Repeat([]byte("line of text\n"), 20000)
	os.WriteFile(filepath.Join(dir, "big.txt"), big, 0o644)
	plainGit(t, dir, "add", ".")
	plainGit(t, dir, "commit", "-q", "-m", "big")
	if _, err := r.Run(bg, Opts{Dir: dir, Root: dir, MaxOutput: 1024}, "show", "HEAD:big.txt"); !errors.Is(err, ErrOutputTooLarge) {
		t.Fatalf("%v", err)
	}
	pr, pw, _ := os.Pipe()
	defer pw.Close()
	start := time.Now()
	_, err := r.Run(bg, Opts{Dir: dir, Root: dir, Stdin: pr, Timeout: 300 * time.Millisecond}, "hash-object", "--stdin")
	if !errors.Is(err, ErrTimeout) || time.Since(start) > 5*time.Second {
		t.Fatalf("%v after %v", err, time.Since(start))
	}
}

func TestAskpass(t *testing.T) {
	env := map[string]string{"WEBOS_GIT_ASKPASS": "1", "WEBOS_GIT_USER": "alice", "WEBOS_GIT_SECRET": "tok"}
	get := func(k string) string { return env[k] }
	var out bytes.Buffer
	if !RunAskpassIfRequested([]string{"x", "Username for 'https://h': "}, get, &out) || out.String() != "alice\n" {
		t.Fatalf("%q", out.String())
	}
	out.Reset()
	RunAskpassIfRequested([]string{"x", "Password for 'https://alice@h': "}, get, &out)
	if out.String() != "tok\n" {
		t.Fatalf("%q", out.String())
	}
	out.Reset()
	RunAskpassIfRequested([]string{"x", "Enter passphrase for key"}, get, &out)
	if out.Len() != 0 {
		t.Fatal("answered an unrelated prompt")
	}
	if RunAskpassIfRequested([]string{"x"}, func(string) string { return "" }, &out) {
		t.Fatal("ran without the marker variable")
	}
}

func TestAskpassAnswersOnlyForTheRegisteredHost(t *testing.T) {
	env := map[string]string{"WEBOS_GIT_ASKPASS": "1", "WEBOS_GIT_USER": "alice", "WEBOS_GIT_SECRET": "tok", "WEBOS_GIT_HOST": "git.example.com"}
	get := func(k string) string { return env[k] }
	for _, c := range []struct {
		prompt string
		want   string
	}{
		{"Username for 'https://git.example.com': ", "alice\n"},
		{"Password for 'https://alice@git.example.com:8443': ", "tok\n"},
		{"Password for 'https://alice@GIT.example.com/x': ", "tok\n"},
		{"Password for 'https://alice@evil.example.net': ", ""},
		{"Password for 'https://alice@git.example.com.evil.net': ", ""},
		{"Password for 'https://git.example.com@evil.net': ", ""},
		{"Password for 'http://localhost:9000': ", ""},
		{"Password for no quotes", ""},
		{"Password for 'unterminated", ""},
	} {
		var out bytes.Buffer
		if !RunAskpassIfRequested([]string{"x", c.prompt}, get, &out) || out.String() != c.want {
			t.Errorf("prompt %q: got %q, want %q", c.prompt, out.String(), c.want)
		}
	}
}

func TestValidateRemote(t *testing.T) {
	ok := map[string]string{
		"https://github.com/o/r.git":     "https://github.com/o/r.git",
		"git@github.com:o/r.git":         "ssh://git@github.com/o/r.git",
		"ssh://git@example.com:2222/r.g": "ssh://git@example.com:2222/r.g",
		"user:/projects/bare.git":        "user:/projects/bare.git",
	}
	for in, want := range ok {
		got, err := ValidateRemote(in, RemotePolicy{AllowLocal: true})
		if err != nil || got.URL != want {
			t.Errorf("%q: %+v %v", in, got, err)
		}
	}
	bad := []string{
		"", "-oProxyCommand=x", "ext::sh -c id", "fd::3", "git://github.com/o/r", "file:///etc/passwd", "/etc/passwd", "../x", "ftp://x.com/r",
		"https://u:p@github.com/o/r", "https://github.com/", "ssh://-oProxyCommand=x/r", "-oProxyCommand=x@host:path", "git@-bad:path",
		"http://github.com/o/r", "https://localhost/r", "https://127.0.0.1/r", "https://10.0.0.5/r", "https://192.168.1.2/r", "https://169.254.169.254/latest",
		"https://[::1]/r", "https://printer.local/r", "https://intranet/r", "https://github.com/o/r?x=1", "https://git hub.com/r",
		"user:/a/../etc", "https://github.com/o/r\nfoo", "ssh://a@host/r\\x",
	}
	for _, in := range bad {
		if got, err := ValidateRemote(in, RemotePolicy{AllowLocal: true}); err == nil {
			t.Errorf("%q accepted as %+v", in, got)
		}
	}
	if _, err := ValidateRemote("user:/p/x.git", RemotePolicy{}); err == nil {
		t.Error("local accepted without AllowLocal")
	}
	if _, err := ValidateRemote("https://192.168.1.2/r", RemotePolicy{AllowPrivateHosts: true}); err != nil {
		t.Error(err)
	}
	if _, err := ValidateRemote("http://github.com/o/r", RemotePolicy{AllowHTTP: true}); err != nil {
		t.Error(err)
	}
}

func TestValidators(t *testing.T) {
	for _, n := range []string{"main", "feature/x", "v1.0.0", "release-2024", "a.b"} {
		if ValidateRefName(n) != nil {
			t.Errorf("ref %q rejected", n)
		}
	}
	for _, n := range []string{"", "-x", "a..b", "a b", "a~1", "a^", "a:b", "a?", "a*", "a[", "a\\b", "/a", "a/", "a.lock", "@", "a@{b", ".hidden", "a//b", "a/.b", "--upload-pack=x"} {
		if ValidateRefName(n) == nil {
			t.Errorf("ref %q accepted", n)
		}
	}
	for _, r := range []string{"HEAD", "HEAD~3", "main^", "v1.0^{commit}", "origin/main", "deadbeef", "HEAD@{1}"[:4], "abc123:path"} {
		if ValidateRev(r) != nil {
			t.Errorf("rev %q rejected", r)
		}
	}
	for _, r := range []string{"", "-x", "--output=/etc/passwd", "a b", "a;b", "$(id)", "a`b`", "a..b", "x\ny"} {
		if ValidateRev(r) == nil {
			t.Errorf("rev %q accepted", r)
		}
	}
	if ValidateRange("a..b") != nil || ValidateRange("a...b") != nil || ValidateRange("--x..b") == nil {
		t.Error("range")
	}
	for _, p := range []string{"a.txt", "dir/sub/b.kicad_sch", "ä/文件.md"} {
		if ValidateRelPath(p) != nil {
			t.Errorf("path %q rejected", p)
		}
	}
	for _, p := range []string{"", "/etc/passwd", "../x", "a/../b", "-rf", ".git/config", "a/.GIT/hooks/x", "a\x00b", "a\nb", "a\\b", ".git "} {
		if ValidateRelPath(p) == nil {
			t.Errorf("path %q accepted", p)
		}
	}
	if ValidateRemoteName("origin") != nil || ValidateRemoteName("-x") == nil || ValidateRemoteName("a b") == nil || ValidateSHA("DEADBEEF") == nil || ValidateSHA("abc123") != nil {
		t.Error("names")
	}
}
