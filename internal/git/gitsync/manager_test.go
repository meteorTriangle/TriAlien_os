package gitsync

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"webos/internal/git/cred"
	"webos/internal/vfs"
)

func TestCreateRejectsBadInput(t *testing.T) {
	cfg := fastConfig()
	cfg.AllowPrivateHosts = false
	cfg.AllowHTTP = false
	e := newEnv(t, envOpts{cfg: cfg, noStart: true})
	e.newRemote("ok")
	ctx := context.Background()
	base := CreateInput{Name: "x", URL: "repos:/ok.git", Dest: "user:/work/x", Mode: ModeTrack, IntervalSeconds: 60}
	with := func(f func(*CreateInput)) CreateInput { in := base; f(&in); return in }

	rejected := map[string]CreateInput{
		"ext transport":        with(func(c *CreateInput) { c.URL = "ext::sh -c 'touch /tmp/pwn'" }),
		"ext in https":         with(func(c *CreateInput) { c.URL = "https://example.com/a::b" }),
		"fd transport":         with(func(c *CreateInput) { c.URL = "fd::3" }),
		"file scheme":          with(func(c *CreateInput) { c.URL = "file:///etc" }),
		"absolute path":        with(func(c *CreateInput) { c.URL = "/etc/passwd" }),
		"git protocol":         with(func(c *CreateInput) { c.URL = "git://example.com/x.git" }),
		"option injection":     with(func(c *CreateInput) { c.URL = "--upload-pack=touch /tmp/x" }),
		"embedded password":    with(func(c *CreateInput) { c.URL = "https://user:hunter2@example.com/x.git" }),
		"embedded user (http)": with(func(c *CreateInput) { c.URL = "https://user@example.com/x.git" }),
		"plain http":           with(func(c *CreateInput) { c.URL = "http://example.com/x.git" }),
		"loopback":             with(func(c *CreateInput) { c.URL = "https://127.0.0.1/x.git" }),
		"private v4":           with(func(c *CreateInput) { c.URL = "https://192.168.1.10/x.git" }),
		"link local metadata":  with(func(c *CreateInput) { c.URL = "https://169.254.169.254/latest" }),
		"localhost name":       with(func(c *CreateInput) { c.URL = "https://localhost/x.git" }),
		"ipv6 loopback":        with(func(c *CreateInput) { c.URL = "https://[::1]/x.git" }),
		"scp private":          with(func(c *CreateInput) { c.URL = "git@10.0.0.5:org/x.git" }),
		"local dotdot":         with(func(c *CreateInput) { c.URL = "repos:/../etc" }),
		"local missing":        with(func(c *CreateInput) { c.URL = "repos:/does-not-exist.git" }),
		"local unknown volume": with(func(c *CreateInput) { c.URL = "nope:/x.git" }),
		"empty name":           with(func(c *CreateInput) { c.Name = "" }),
		"bad mode":             with(func(c *CreateInput) { c.Mode = "push" }),
		"interval negative":    with(func(c *CreateInput) { c.IntervalSeconds = -5 }),
		"interval too large":   with(func(c *CreateInput) { c.IntervalSeconds = 30 * 24 * 3600 }),
		"bad branch":           with(func(c *CreateInput) { c.Branch = "-evil" }),
		"branch with ..":       with(func(c *CreateInput) { c.Branch = "a..b" }),
		"dest not a volume":    with(func(c *CreateInput) { c.Dest = "/tmp/x" }),
		"dest volume root":     with(func(c *CreateInput) { c.Dest = "user:/" }),
		"dest dotgit":          with(func(c *CreateInput) { c.Dest = "user:/work/.git" }),
		"dest parent missing":  with(func(c *CreateInput) { c.Dest = "user:/nonexistent/x" }),
		"dest exists":          with(func(c *CreateInput) { c.Dest = "user:/work" }),
		"dest read-only vol":   with(func(c *CreateInput) { c.Dest = "ro:/x" }),
		"credential missing":   with(func(c *CreateInput) { c.CredentialID = "nope" }),
	}
	for name, in := range rejected {
		if _, _, err := e.m().Create(ctx, alice, in); err == nil {
			t.Errorf("%s: accepted %+v", name, in)
		}
	}
	// 嵌入密碼的錯誤訊息不可回顯密碼。
	_, _, err := e.m().Create(ctx, alice, with(func(c *CreateInput) { c.URL = "https://user:hunter2@example.com/x.git" }))
	if err == nil || strings.Contains(err.Error(), "hunter2") {
		t.Fatalf("embedded password echoed or accepted: %v", err)
	}
	if l, _ := e.m().List(ctx, alice); len(l) != 0 {
		t.Fatalf("rejected requests left %d syncs behind", len(l))
	}
	// 預設的最小間隔是 30 秒。
	e2 := newEnv(t, envOpts{cfg: Config{AllowHTTP: true, AllowPrivateHosts: true}, noStart: true})
	e2.newRemote("ok")
	if _, _, err := e2.m().Create(ctx, alice, with(func(c *CreateInput) { c.IntervalSeconds = 29 })); !errors.Is(err, ErrInvalid) {
		t.Fatalf("29s accepted with the default minimum: %v", err)
	}
	s, _, err := e2.m().Create(ctx, alice, with(func(c *CreateInput) { c.IntervalSeconds = 30 }))
	if err != nil {
		t.Fatalf("30s rejected: %v", err)
	}
	if s.IntervalSeconds != 30 {
		t.Fatal("interval not kept")
	}
	s2, _, err := e2.m().Create(ctx, alice, with(func(c *CreateInput) { c.IntervalSeconds = 0; c.Dest = "user:/work/y" }))
	if err != nil || s2.IntervalSeconds != 300 {
		t.Fatalf("default interval: %+v %v", s2, err)
	}
}

func TestQuotaPerUser(t *testing.T) {
	cfg := fastConfig()
	cfg.MaxSyncsPerUser = 3
	e := newEnv(t, envOpts{cfg: cfg, noStart: true})
	e.newRemote("q")
	ctx := context.Background()
	for i := range 3 {
		if _, _, err := e.m().Create(ctx, alice, CreateInput{Name: "q", URL: "repos:/q.git", Dest: fmt.Sprintf("user:/work/q%d", i), Mode: ModeMirror, IntervalSeconds: 60}); err != nil {
			t.Fatalf("create %d: %v", i, err)
		}
	}
	if _, _, err := e.m().Create(ctx, alice, CreateInput{Name: "q", URL: "repos:/q.git", Dest: "user:/work/q3", Mode: ModeMirror, IntervalSeconds: 60}); !errors.Is(err, ErrQuota) {
		t.Fatalf("4th sync: %v", err)
	}
	if _, _, err := e.m().Create(ctx, bob, CreateInput{Name: "q", URL: "repos:/q.git", Dest: "user:/work/q0", Mode: ModeMirror, IntervalSeconds: 60}); err != nil {
		t.Fatalf("bob blocked by alice's quota: %v", err)
	}
	// 同一個目的地不能登錄兩次。
	if _, _, err := e.m().Create(ctx, alice, CreateInput{Name: "dup", URL: "repos:/q.git", Dest: "user:/work/q0/", Mode: ModeMirror, IntervalSeconds: 60}); err == nil {
		t.Fatal("duplicate destination accepted")
	}
}

func TestOwnershipIsolationOfSyncs(t *testing.T) {
	e := newEnv(t, envOpts{})
	e.newRemote("iso")
	ctx := context.Background()
	s, secret, err := e.m().Create(ctx, alice, CreateInput{Name: "a", URL: "repos:/iso.git", Dest: "user:/work/iso", Mode: ModeTrack, IntervalSeconds: 60, Webhook: true})
	if err != nil {
		t.Fatal(err)
	}
	e.waitState(alice, s.ID, StateIdle, 20*time.Second)
	if l, _ := e.m().List(ctx, bob); len(l) != 0 {
		t.Fatalf("bob sees %d syncs", len(l))
	}
	name := "hijacked"
	if _, err := e.m().Update(ctx, bob, s.ID, Patch{Name: &name}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("bob update: %v", err)
	}
	if _, err := e.m().Now(ctx, bob, s.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("bob now: %v", err)
	}
	if _, err := e.m().History(ctx, bob, s.ID, 10); !errors.Is(err, ErrNotFound) {
		t.Fatalf("bob history: %v", err)
	}
	if err := e.m().Delete(ctx, bob, s.ID, true); !errors.Is(err, ErrNotFound) {
		t.Fatalf("bob delete: %v", err)
	}
	// 不存在與別人的 id 的錯誤完全相同。
	_, err1 := e.m().Now(ctx, bob, s.ID)
	_, err2 := e.m().Now(ctx, bob, "ffffffffffffffff")
	if err1.Error() != err2.Error() {
		t.Fatalf("existence leak: %q vs %q", err1, err2)
	}
	if got := e.get(alice, s.ID); got.Name != "a" {
		t.Fatal("name changed by another user")
	}
	if _, err := os.Stat(e.localPath("alice", "work/iso/.git")); err != nil {
		t.Fatal("alice's files were deleted by bob")
	}
	// bob 不能把 credential_id 指到別人的憑證。
	m, err := e.sys.Store.Create(ctx, "alice", cred.New{Kind: cred.KindHTTPSToken, Label: "t", Host: "example.com", Username: "u", Secret: "s"})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := e.m().Create(ctx, bob, CreateInput{Name: "b", URL: "https://example.com/x.git", Dest: "user:/work/bx", Mode: ModeTrack, IntervalSeconds: 60, CredentialID: m.ID}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("bob used alice's credential: %v", err)
	}
	_ = secret
}

func TestOwnerRemovedPausesAndDropsCredentials(t *testing.T) {
	e := newEnv(t, envOpts{})
	e.newRemote("gone2")
	ctx := context.Background()
	s := e.create(alice, CreateInput{Name: "a", URL: "repos:/gone2.git", Dest: "user:/work/gone2", Mode: ModeTrack, IntervalSeconds: 1})
	if _, err := e.sys.Store.GenerateSSH(ctx, "alice", "k"); err != nil {
		t.Fatal(err)
	}
	if err := e.m().OwnerRemoved(ctx, "alice"); err != nil {
		t.Fatal(err)
	}
	got := e.get(alice, s.ID)
	if !got.Paused || got.State != StateError || !strings.Contains(got.LastError, "no longer exists") {
		t.Fatalf("after owner removal: %+v", got)
	}
	if l, _ := e.sys.Store.List(ctx, "alice"); len(l) != 0 {
		t.Fatal("credentials survived owner removal")
	}
	n := e.m().Counts()["ls-remote"]
	time.Sleep(2200 * time.Millisecond)
	if e.m().Counts()["ls-remote"] != n {
		t.Fatal("removed owner's sync is still polled")
	}
}

func TestPermissionRevokedPausesSync(t *testing.T) {
	e := newEnv(t, envOpts{})
	e.newRemote("perm")
	ctx := context.Background()
	s := e.create(alice, CreateInput{Name: "p", URL: "repos:/perm.git", Dest: "user:/work/perm", Mode: ModeTrack, IntervalSeconds: 1})
	// 擁有者的 ID 之後不再合法（等同帳號消失）：VFS 對無效 ID 回傳無權限。
	if _, err := e.m().db.ExecContext(ctx, `UPDATE syncs SET owner = 'al ice' WHERE id = ?`, s.ID); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 8*time.Second, "paused after permission loss", func() bool {
		var paused int
		var state, msg string
		_ = e.m().db.QueryRow(`SELECT paused, state, last_error FROM syncs WHERE id = ?`, s.ID).Scan(&paused, &state, &msg)
		return paused == 1 && state == StateError && strings.Contains(msg, "write permission")
	})
	_ = vfs.Principal{}
}

func TestUpdatePauseResumeAndInterval(t *testing.T) {
	e := newEnv(t, envOpts{})
	_, work := e.newRemote("upd")
	ctx := context.Background()
	s := e.create(alice, CreateInput{Name: "u", URL: "repos:/upd.git", Dest: "user:/work/upd", Mode: ModeTrack, IntervalSeconds: 3600, AutoPull: false})
	paused := true
	if _, err := e.m().Update(ctx, alice, s.ID, Patch{Paused: &paused}); err != nil {
		t.Fatal(err)
	}
	if _, ok := e.m().sched.Due(s.ID); ok {
		t.Fatal("paused sync still scheduled")
	}
	paused = false
	if _, err := e.m().Update(ctx, alice, s.ID, Patch{Paused: &paused}); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []int{0, -1, 31 * 24 * 3600} {
		bad := bad
		if _, err := e.m().Update(ctx, alice, s.ID, Patch{IntervalSeconds: &bad}); !errors.Is(err, ErrInvalid) {
			t.Fatalf("interval %d: %v", bad, err)
		}
	}
	iv := 2
	if _, err := e.m().Update(ctx, alice, s.ID, Patch{IntervalSeconds: &iv}); err != nil {
		t.Fatal(err)
	}
	newHead := e.commit(work, "z", "z\n", "z")
	gitCmd(t, work, "push", "origin", "HEAD:main")
	// auto_pull 先關閉：只 fetch，記錄 behind。
	waitFor(t, 8*time.Second, "behind recorded", func() bool { return e.get(alice, s.ID).Behind == 1 })
	if headOf(t, e.localPath("alice", "work/upd")) == newHead {
		t.Fatal("auto_pull off but HEAD moved")
	}
	ap := true
	if _, err := e.m().Update(ctx, alice, s.ID, Patch{AutoPull: &ap}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, 8*time.Second, "fast-forward after enabling auto_pull", func() bool { return headOf(t, e.localPath("alice", "work/upd")) == newHead })
	// 刪除：只刪設定，檔案保留；delete_files 才刪目錄。
	if err := e.m().Delete(ctx, alice, s.ID, false); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(e.localPath("alice", "work/upd/.git")); err != nil {
		t.Fatal("files removed without delete_files")
	}
	s2 := e.create(alice, CreateInput{Name: "u2", URL: "repos:/upd.git", Dest: "user:/work/upd2", Mode: ModeMirror, IntervalSeconds: 60})
	if err := e.m().Delete(ctx, alice, s2.ID, true); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(e.localPath("alice", "work/upd2")); !os.IsNotExist(err) {
		t.Fatalf("delete_files left the directory: %v", err)
	}
	// delete_files 不會刪掉被換成別的東西的目錄。
	s3 := e.create(alice, CreateInput{Name: "u3", URL: "repos:/upd.git", Dest: "user:/work/upd3", Mode: ModeTrack, IntervalSeconds: 60})
	if err := os.RemoveAll(e.localPath("alice", "work/upd3")); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(e.localPath("alice", "work/upd3"), 0o755); err != nil {
		t.Fatal(err)
	}
	precious := filepath.Join(e.localPath("alice", "work/upd3"), "precious.txt")
	if err := os.WriteFile(precious, []byte("keep"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := e.m().Delete(ctx, alice, s3.ID, true); err == nil {
		t.Fatal("delete_files removed a directory that is no longer the sync's repository")
	}
	if _, err := os.Stat(precious); err != nil {
		t.Fatal("precious file deleted")
	}
}

// 以包裝 git 的腳本讓指令睡很久，驗證關閉時進行中的 git 行程會被殺掉。
func TestShutdownKillsInFlightGit(t *testing.T) {
	scriptDir := t.TempDir()
	flag := filepath.Join(scriptDir, "slow")
	pidFile := filepath.Join(scriptDir, "pid")
	script := filepath.Join(scriptDir, "git-wrapper")
	body := "#!/bin/sh\nif [ -f " + flag + " ]; then echo $$ > " + pidFile + "; exec sleep 120; fi\nexec /usr/bin/git \"$@\"\n"
	if err := os.WriteFile(script, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	e := newEnv(t, envOpts{gitPath: script})
	e.newRemote("slow")
	s := e.create(alice, CreateInput{Name: "slow", URL: "repos:/slow.git", Dest: "user:/work/slow", Mode: ModeTrack, IntervalSeconds: 1})
	if err := os.WriteFile(flag, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	var pid int
	waitFor(t, 6*time.Second, "an in-flight git process", func() bool {
		b, err := os.ReadFile(pidFile)
		if err != nil {
			return false
		}
		_, err = fmt.Sscanf(strings.TrimSpace(string(b)), "%d", &pid)
		return err == nil && pid > 0
	})
	if err := syscall.Kill(pid, 0); err != nil {
		t.Fatalf("in-flight process not alive: %v", err)
	}
	start := time.Now()
	e.sys.stop()
	took := time.Since(start)
	if took > 5*time.Second {
		t.Fatalf("shutdown took %s with work in flight", took)
	}
	waitFor(t, 3*time.Second, "the git process to be killed", func() bool {
		return syscall.Kill(pid, 0) != nil
	})
	t.Logf("shutdown with an in-flight git process took %s; process %d is gone", took.Round(time.Millisecond), pid)
	_ = s
}

func TestHistoryCoalescesIdlePolls(t *testing.T) {
	e := newEnv(t, envOpts{})
	e.newRemote("hist")
	s := e.create(alice, CreateInput{Name: "h", URL: "repos:/hist.git", Dest: "user:/work/hist", Mode: ModeTrack, IntervalSeconds: 1})
	time.Sleep(4 * time.Second)
	h := e.history(alice, s.ID)
	if len(h) != 2 {
		t.Fatalf("expected the clone entry plus one coalesced up_to_date entry, got %d: %+v", len(h), h)
	}
	if h[0].Result != ResultUpToDate || h[1].Result != ResultUpdated || h[1].Message != "initial clone" {
		t.Fatalf("history: %+v", h)
	}
	if h[0].Time.Sub(h[1].Time) < 2*time.Second {
		t.Fatalf("coalesced entry time was not refreshed: %v vs %v", h[0].Time, h[1].Time)
	}
}

func TestResumeAfterRestartKeepsStateAndPolls(t *testing.T) {
	e := newEnv(t, envOpts{})
	_, work := e.newRemote("restart")
	s := e.create(alice, CreateInput{Name: "r", URL: "repos:/restart.git", Dest: "user:/work/restart", Mode: ModeTrack, IntervalSeconds: 1, AutoPull: true})
	e.m().Stop()
	// 以同一個資料目錄開新的 Manager（模擬服務重新啟動）。
	m2, err := NewManager(context.Background(), Options{DataDir: e.dataDir, Config: fastConfig(), VFS: e.vfs, Runner: e.runner, Creds: e.sys.Store, Admin: e.sys.Store, Box: e.sys.Store.Box()})
	if err != nil {
		t.Fatal(err)
	}
	if err := m2.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	defer m2.Stop()
	newHead := e.commit(work, "after", "x\n", "after restart")
	gitCmd(t, work, "push", "origin", "HEAD:main")
	waitFor(t, 8*time.Second, "polling to resume after restart", func() bool { return headOf(t, e.localPath("alice", "work/restart")) == newHead })
	l, _ := m2.List(context.Background(), alice)
	if len(l) != 1 || l[0].ID != s.ID {
		t.Fatalf("syncs after restart: %+v", l)
	}
}
