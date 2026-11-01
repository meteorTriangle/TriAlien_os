package gitsync

import (
	"context"
	"net/http"
	"net/http/cgi"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"webos/internal/git/cred"
	"webos/internal/git/safe"
)

const httpBackend = "/usr/lib/git-core/git-http-backend"

type gitHTTPServer struct {
	URL       string
	authOK    atomic.Int64 // 帶正確權杖的請求
	authFail  atomic.Int64 // 401 回應
	srv       *httptest.Server
	repoBare  string
	gotCreds  atomic.Value // 最後一次收到的 user:token（供斷言）
	wantToken string
}

// startGitHTTP 以 git http-backend（CGI）提供 root 下的 bare repo，所有請求都要求 Basic 驗證（帳號 ci，密碼＝token）。
func startGitHTTP(t *testing.T, root, token string) *gitHTTPServer {
	t.Helper()
	if _, err := os.Stat(httpBackend); err != nil {
		t.Skip("git-http-backend is not installed")
	}
	g := &gitHTTPServer{wantToken: token}
	cgiH := &cgi.Handler{Path: httpBackend, Env: []string{"GIT_PROJECT_ROOT=" + root, "GIT_HTTP_EXPORT_ALL=1", "REMOTE_USER=ci",
		"GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=/dev/null", "HOME=" + root}}
	g.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u, p, ok := r.BasicAuth()
		if !ok || u != "ci" || p != g.wantToken {
			g.authFail.Add(1)
			w.Header().Set("WWW-Authenticate", `Basic realm="git"`)
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		g.authOK.Add(1)
		cgiH.ServeHTTP(w, r)
	}))
	t.Cleanup(g.srv.Close)
	g.URL = g.srv.URL
	return g
}

// argLogGit 回傳一個會把全部參數記錄下來、再執行真正 git 的包裝腳本（用來證明密鑰不在命令列）。
func argLogGit(t *testing.T) (script, argLog string) {
	t.Helper()
	dir := t.TempDir()
	argLog = filepath.Join(dir, "args.log")
	script = filepath.Join(dir, "git-argsink")
	body := "#!/bin/sh\nprintf '%s\\n' \"$*\" >> " + argLog + "\nexec /usr/bin/git \"$@\"\n"
	if err := os.WriteFile(script, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	return script, argLog
}

func TestHTTPSTokenViaAskpass(t *testing.T) {
	const token = "CANARY-https-token-9d41c2aa"
	script, argLog := argLogGit(t)
	e := newEnv(t, envOpts{gitPath: script})
	ctx := context.Background()

	srvRoot := filepath.Join(e.dir, "srv")
	if err := os.MkdirAll(srvRoot, 0o755); err != nil {
		t.Fatal(err)
	}
	bare := filepath.Join(srvRoot, "proj.git")
	work := filepath.Join(e.dir, "httpwork")
	gitCmd(t, e.dir, "init", "--bare", "-b", "main", bare)
	gitCmd(t, e.dir, "clone", bare, work)
	first := e.commit(work, "README", "http\n", "first")
	gitCmd(t, work, "push", "origin", "HEAD:main")
	g := startGitHTTP(t, srvRoot, token)
	url := g.URL + "/proj.git"

	good, err := e.sys.Store.Create(ctx, "alice", cred.New{Kind: cred.KindHTTPSToken, Label: "ci", Host: "127.0.0.1", Username: "ci", Secret: token})
	if err != nil {
		t.Fatal(err)
	}
	// 沒有憑證時被拒絕（證明伺服器真的要求驗證）。
	if _, _, err := e.m().Create(ctx, alice, CreateInput{Name: "anon", URL: url, Dest: "user:/work/anon", Mode: ModeTrack, IntervalSeconds: 1}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 15*time.Second, "an anonymous clone to be refused", func() bool { return g.authFail.Load() > 0 })

	s := e.create(alice, CreateInput{Name: "https", URL: url, Dest: "user:/work/https", Mode: ModeTrack, IntervalSeconds: 1, AutoPull: true, CredentialID: good.ID})
	local := e.localPath("alice", "work/https")
	if headOf(t, local) != first || s.Head != first {
		t.Fatalf("clone over https: head %s", headOf(t, local))
	}
	if g.authOK.Load() == 0 {
		t.Fatal("the server never saw the token")
	}
	// 新 commit：偵測 → fetch → fast-forward。
	second := e.commit(work, "two", "2\n", "second")
	gitCmd(t, work, "push", "origin", "HEAD:main")
	waitFor(t, 8*time.Second, "fetch over https with the stored token", func() bool { return headOf(t, local) == second })

	// 用儲存的權杖 push（經 safe.Runner，askpass 提供帳密）。
	third := e.commit(local, "three", "3\n", "third from the synced clone")
	auth, err := e.sys.Store.Resolve(ctx, "alice", good.ID, "127.0.0.1", "http")
	if err != nil {
		t.Fatal(err)
	}
	_, err = e.runner.Run(ctx, safe.Opts{Dir: local, Root: e.userDir, Network: true, Cred: auth.Cred}, "push", url, "HEAD:refs/heads/main")
	auth.Cleanup()
	if err != nil {
		t.Fatalf("push over https: %v", err)
	}
	if got := gitCmd(t, bare, "rev-parse", "refs/heads/main"); got != third {
		t.Fatalf("server main = %s want %s", got, third)
	}

	// 錯誤的權杖：失敗、且不洩漏任何權杖內容。
	const wrong = "CANARY-wrong-token-77aa10ff"
	bad, err := e.sys.Store.Create(ctx, "alice", cred.New{Kind: cred.KindHTTPSToken, Label: "bad", Host: "127.0.0.1", Username: "ci", Secret: wrong})
	if err != nil {
		t.Fatal(err)
	}
	fails := g.authFail.Load()
	bs, _, err := e.m().Create(ctx, alice, CreateInput{Name: "badtoken", URL: url, Dest: "user:/work/badtoken", Mode: ModeTrack, IntervalSeconds: 1, CredentialID: bad.ID})
	if err != nil {
		t.Fatal(err)
	}
	e.waitState(alice, bs.ID, StateError, 20*time.Second)
	bs = e.get(alice, bs.ID)
	if g.authFail.Load() <= fails {
		t.Fatal("the server did not see the wrong token")
	}
	if _, err := os.Stat(e.localPath("alice", "work/badtoken")); !os.IsNotExist(err) {
		t.Fatalf("failed clone left a directory behind: %v", err)
	}
	// 憑證 host 不符：根本不會送出。
	other, _ := e.sys.Store.Create(ctx, "alice", cred.New{Kind: cred.KindHTTPSToken, Label: "other host", Host: "git.example.org", Username: "ci", Secret: token})
	if _, _, err := e.m().Create(ctx, alice, CreateInput{Name: "mismatch", URL: url, Dest: "user:/work/mismatch", Mode: ModeTrack, IntervalSeconds: 60, CredentialID: other.ID}); err == nil ||
		!strings.Contains(err.Error(), "for host") {
		t.Fatalf("host-mismatched credential: %v", err)
	}

	// 兩個權杖都不得出現在：日誌、錯誤訊息、歷史、事件、git 的命令列。
	var all strings.Builder
	all.WriteString(e.logs.String())
	for _, id := range []string{s.ID, bs.ID} {
		all.WriteString(e.get(alice, id).LastError)
		for _, h := range e.history(alice, id) {
			all.WriteString(h.Message)
		}
	}
	for _, ev := range e.allEvents() {
		all.WriteString(ev.Error)
	}
	if args, err := os.ReadFile(argLog); err != nil || len(args) == 0 {
		t.Fatalf("argument log missing: %v", err)
	} else {
		all.WriteString("\nARGS\n" + string(args))
	}
	for _, secret := range []string{token, wrong} {
		if strings.Contains(all.String(), secret) {
			t.Fatalf("secret %q leaked into logs, errors, history, events or command lines", secret)
		}
	}
	t.Logf("server auth: ok=%d rejected=%d; last error of the bad-token sync: %q", g.authOK.Load(), g.authFail.Load(), bs.LastError)
}

// 額外資料點：真實的公開 repo（網路不可用時略過）。
func TestRealGitHubPublicRepo(t *testing.T) {
	if testing.Short() || os.Getenv("WEBOS_TEST_NO_NETWORK") != "" {
		t.Skip("network test disabled")
	}
	cfg := fastConfig()
	cfg.AllowHTTP, cfg.AllowPrivateHosts = false, false
	e := newEnv(t, envOpts{cfg: cfg})
	s, _, err := e.m().Create(context.Background(), alice, CreateInput{Name: "hello", URL: "https://github.com/octocat/Hello-World.git", Dest: "user:/work/hello", Mode: ModeTrack, IntervalSeconds: 60})
	if err != nil {
		t.Skipf("cannot reach github.com from this environment: %v", err)
	}
	var got Sync
	waitFor(t, 120*time.Second, "the real clone to finish", func() bool {
		got = e.get(alice, s.ID)
		return got.State == StateIdle || (got.State == StateError && got.Head == "")
	})
	if got.State != StateIdle {
		t.Skipf("real clone did not complete: %s", got.LastError)
	}
	n := gitCmd(t, e.localPath("alice", "work/hello"), "rev-list", "--count", "HEAD")
	t.Logf("cloned https://github.com/octocat/Hello-World.git: branch=%s head=%s commits=%s", got.Branch, got.Head, n)
	if got.Head == "" || got.Branch == "" {
		t.Fatalf("record: %+v", got)
	}
}

// 憑證只屬於它登記的主機：伺服器把請求導向別的主機時，權杖不得被送過去。
func TestHTTPSCredentialNotSentToRedirectTarget(t *testing.T) {
	const token = "CANARY-redirect-token-31337"
	var leaked, hits atomic.Int64
	b := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if _, p, ok := r.BasicAuth(); ok && p == token {
			leaked.Add(1)
		}
		w.Header().Set("WWW-Authenticate", `Basic realm="b"`)
		http.Error(w, "unauthorized", http.StatusUnauthorized)
	}))
	defer b.Close()
	target := strings.Replace(b.URL, "127.0.0.1", "localhost", 1)
	a := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target+r.URL.RequestURI(), http.StatusFound)
	}))
	defer a.Close()

	e := newEnv(t, envOpts{})
	ctx := context.Background()
	c, err := e.sys.Store.Create(ctx, "alice", cred.New{Kind: cred.KindHTTPSToken, Label: "t", Host: "127.0.0.1", Username: "ci", Secret: token})
	if err != nil {
		t.Fatal(err)
	}
	s, _, err := e.m().Create(ctx, alice, CreateInput{Name: "redir", URL: a.URL + "/x.git", Dest: "user:/work/redir", Mode: ModeTrack, IntervalSeconds: 60, CredentialID: c.ID})
	if err != nil {
		t.Fatal(err)
	}
	e.waitState(alice, s.ID, StateError, 20*time.Second)
	if hits.Load() == 0 {
		t.Fatal("the redirect target was never contacted; the test does not exercise redirects")
	}
	if leaked.Load() != 0 {
		t.Fatalf("the token was sent to a different host after a redirect (%d times)", leaked.Load())
	}
}
