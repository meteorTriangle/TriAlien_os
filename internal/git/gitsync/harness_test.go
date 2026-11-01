package gitsync

import (
	"bytes"
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"webos/internal/common"
	"webos/internal/eventbus"
	"webos/internal/git/safe"
	"webos/internal/vfs"
)

func TestMain(m *testing.M) {
	// 被 git 當成 GIT_ASKPASS 執行時只印出帳密。
	if safe.RunAskpassIfRequested(os.Args, os.Getenv, os.Stdout) {
		os.Exit(0)
	}
	os.Exit(m.Run())
}

var (
	alice = vfs.Principal{UserID: "alice", Groups: []string{"users"}}
	bob   = vfs.Principal{UserID: "bob", Groups: []string{"users"}}
)

// env 是一組測試用的 VFS、Runner 與子系統。
type env struct {
	t         *testing.T
	dir       string // 測試根目錄
	dataDir   string
	reposDir  string // volume "repos" 的實體路徑（放「遠端」bare repo）
	userDir   string // volume "user" 的實體根目錄（每位使用者 userDir/<id>）
	vfs       *vfs.VFS
	runner    *safe.Runner
	sys       *system
	logs      *syncBuffer
	events    *eventbus.Subscription
	collected []Event
}

type syncBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuffer) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

type envOpts struct {
	cfg      Config
	clock    Clock
	gitPath  string
	noStart  bool
	getenv   func(string) string
	allowSSH bool
}

func fastConfig() Config {
	return Config{AllowHTTP: true, AllowPrivateHosts: true, MinInterval: time.Second, MaxSyncsPerUser: 20, Concurrency: 2,
		WebhookRatePerMin: 30, OpTimeout: 30 * time.Second, NetworkTimeout: 60 * time.Second}
}

func newEnv(t *testing.T, o envOpts) *env {
	t.Helper()
	if o.cfg == (Config{}) {
		o.cfg = fastConfig()
	}
	root := t.TempDir()
	e := &env{t: t, dir: root, dataDir: filepath.Join(root, "data"), reposDir: filepath.Join(root, "repos"), userDir: filepath.Join(root, "user"), logs: &syncBuffer{}}
	for _, d := range []string{e.dataDir, e.reposDir, e.userDir, filepath.Join(root, "ro"), filepath.Join(root, "home")} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for _, u := range []string{"alice", "bob"} {
		if err := os.MkdirAll(filepath.Join(e.userDir, u, "work"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	v, err := vfs.New([]common.VolumeConfig{
		{Name: "user", Root: e.userDir, PerUser: true},
		{Name: "repos", Root: e.reposDir, ReadGroups: []string{"users"}, WriteGroups: []string{"admin"}},
		{Name: "ro", Root: filepath.Join(root, "ro"), ReadGroups: []string{"users"}},
	}, vfs.Options{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { v.Close() })
	e.vfs = v
	self, _ := os.Executable()
	e.runner = safe.NewRunner(filepath.Join(root, "home"))
	e.runner.KnownHosts = filepath.Join(root, "home", "known_hosts")
	e.runner.Askpass = self
	e.runner.AllowHTTPPlain = o.cfg.AllowHTTP
	if o.gitPath != "" {
		e.runner.GitPath = o.gitPath
	}
	log := slog.New(slog.NewTextHandler(e.logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	sys, err := newSystem(context.Background(), Deps{DataDir: e.dataDir, Config: o.cfg, Logger: log, VFS: v, Runner: e.runner, Clock: o.clock,
		Getenv: o.getenv, Rand: func() float64 { return 0.5 }})
	if err != nil {
		t.Fatal(err)
	}
	e.sys = sys
	e.events = sys.Bus.Subscribe(eventbus.SubscribeOptions{Topics: []string{"git.sync.*"}, Buffer: 4096})
	if !o.noStart {
		if err := sys.Manager.Start(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(sys.stop)
	return e
}

func (e *env) m() *Manager { return e.sys.Manager }

// git 以乾淨環境執行真實的 git（測試用來操作「遠端」與另一個 clone）。
func gitCmd(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-c", "user.name=Remote Dev", "-c", "user.email=dev@example.com", "-c", "init.defaultBranch=main",
		"-c", "protocol.file.allow=always", "-c", "commit.gpgsign=false"}, args...)...)
	cmd.Dir = dir
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + t.TempDir(), "GIT_CONFIG_GLOBAL=/dev/null", "GIT_CONFIG_NOSYSTEM=1", "LC_ALL=C"}
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errb
	if err := cmd.Run(); err != nil {
		t.Fatalf("git %s: %v\n%s", strings.Join(args, " "), err, errb.String())
	}
	return strings.TrimSpace(out.String())
}

// newRemote 建立 bare 遠端 repo（volume repos 下的 <name>.git）與一個工作 clone，回傳兩者的實體路徑。
func (e *env) newRemote(name string) (bare, work string) {
	e.t.Helper()
	bare = filepath.Join(e.reposDir, name+".git")
	work = filepath.Join(e.dir, "work-"+name)
	gitCmd(e.t, e.dir, "init", "--bare", "-b", "main", bare)
	gitCmd(e.t, e.dir, "clone", bare, work)
	e.commit(work, "README", "first\n", "first commit")
	gitCmd(e.t, work, "push", "origin", "HEAD:main")
	return bare, work
}

// commit 在 work 寫入檔案並提交，回傳新 commit。
func (e *env) commit(work, file, content, msg string) string {
	e.t.Helper()
	if err := os.WriteFile(filepath.Join(work, file), []byte(content), 0o644); err != nil {
		e.t.Fatal(err)
	}
	gitCmd(e.t, work, "add", file)
	gitCmd(e.t, work, "commit", "-m", msg)
	return gitCmd(e.t, work, "rev-parse", "HEAD")
}

func waitFor(t *testing.T, timeout time.Duration, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("timed out after %s waiting for %s", timeout, what)
}

func (e *env) get(p vfs.Principal, id string) Sync {
	e.t.Helper()
	l, err := e.m().List(context.Background(), p)
	if err != nil {
		e.t.Fatal(err)
	}
	for _, s := range l {
		if s.ID == id {
			return s
		}
	}
	e.t.Fatalf("sync %s not found", id)
	return Sync{}
}

func (e *env) waitState(p vfs.Principal, id, state string, timeout time.Duration) Sync {
	e.t.Helper()
	var s Sync
	waitFor(e.t, timeout, fmt.Sprintf("sync %s to reach state %q (last: %q %q)", id, state, s.State, s.LastError), func() bool {
		s = e.get(p, id)
		return s.State == state
	})
	return s
}

// create 建立 sync 並等到初次 clone 完成。
func (e *env) create(p vfs.Principal, in CreateInput) Sync {
	e.t.Helper()
	s, _, err := e.m().Create(context.Background(), p, in)
	if err != nil {
		e.t.Fatalf("create: %v", err)
	}
	return e.waitState(p, s.ID, StateIdle, 30*time.Second)
}

// localPath 是 alice 的 "user:/<rel>" 對應的實體路徑。
func (e *env) localPath(user, rel string) string {
	return filepath.Join(e.userDir, user, rel)
}

func (e *env) history(p vfs.Principal, id string) []HistoryEntry {
	e.t.Helper()
	h, err := e.m().History(context.Background(), p, id, 100)
	if err != nil {
		e.t.Fatal(err)
	}
	return h
}

// allEvents 回傳至今收到的全部事件（累積）。
func (e *env) allEvents() []Event {
	for {
		select {
		case m := <-e.events.C():
			e.collected = append(e.collected, m.Data.(Event))
		default:
			return append([]Event(nil), e.collected...)
		}
	}
}
