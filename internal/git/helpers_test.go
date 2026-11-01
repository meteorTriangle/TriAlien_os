package git

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"webos/internal/common"
	"webos/internal/vfs"
)

var bg = context.Background()

var (
	alice = common.Principal{UserID: "alice", Groups: []string{"staff"}}
	bob   = common.Principal{UserID: "bob", Groups: []string{"viewers"}}
	carol = common.Principal{UserID: "carol", Groups: []string{"staff", "editors"}}
)

type testEnv struct {
	t      *testing.T
	base   string
	home   string
	shared string
	v      *vfs.VFS
	s      *Service
}

// newEnv 建立真實的 VFS（user: 每人一個目錄；shared: 群組權限）與 Service。
func newEnv(t *testing.T) *testEnv {
	t.Helper()
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	e := &testEnv{t: t, base: base, home: filepath.Join(base, "home"), shared: filepath.Join(base, "shared")}
	for _, d := range []string{e.home, e.shared} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	e.v, err = vfs.New([]common.VolumeConfig{
		{Name: "user", Root: e.home, PerUser: true},
		{Name: "shared", Root: e.shared, Owner: "boss", ReadGroups: []string{"viewers", "staff"}, WriteGroups: []string{"editors"}, AdminGroups: []string{"admins"}},
	}, vfs.Options{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { e.v.Close() })
	e.s, err = New(e.v, Config{
		Binary: "git", MaxOutput: 64 << 20, OpTimeout: 30 * time.Second, NetworkTimeout: 60 * time.Second,
		Home: filepath.Join(base, "githome"), KnownHosts: filepath.Join(base, "known_hosts"),
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	return e
}

// phys 回傳使用者在 user volume 的實體目錄（並確保已建立）。
func (e *testEnv) phys(p common.Principal) string {
	e.t.Helper()
	if _, err := e.v.Stat(bg, p, "user:/"); err != nil {
		e.t.Fatal(err)
	}
	return filepath.Join(e.home, p.UserID)
}

// pg 以「沒有任何防護」的 git 建立測試資料（只用在準備階段）。
func pg(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_CONFIG_GLOBAL=/dev/null", "GIT_CONFIG_NOSYSTEM=1", "GIT_TERMINAL_PROMPT=0",
		"GIT_AUTHOR_NAME=Pat", "GIT_AUTHOR_EMAIL=pat@example.com", "GIT_COMMITTER_NAME=Pat", "GIT_COMMITTER_EMAIL=pat@example.com")
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errb
	if err := cmd.Run(); err != nil {
		t.Fatalf("git %v: %v\n%s%s", args, err, out.String(), errb.String())
	}
	return strings.TrimSpace(out.String())
}

func writeFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func exists(p string) bool { _, err := os.Lstat(p); return err == nil }

// newRepo 在 alice 的 user volume 建立 <name> repo，含一個 commit（a.txt）；回傳 VFS 路徑與實體目錄。
func (e *testEnv) newRepo(name string) (vpath, dir string) {
	e.t.Helper()
	dir = filepath.Join(e.phys(alice), name)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		e.t.Fatal(err)
	}
	pg(e.t, dir, "init", "-q", "-b", "main")
	writeFile(e.t, filepath.Join(dir, "a.txt"), "one\ntwo\nthree\n")
	pg(e.t, dir, "add", ".")
	pg(e.t, dir, "commit", "-q", "-m", "first")
	return "user:/" + name, dir
}

// newBare 建立 bare repo（內含一個 main 分支的 commit）。
func (e *testEnv) newBare(p common.Principal, name string) (vpath, dir string) {
	e.t.Helper()
	dir = filepath.Join(e.phys(p), name)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		e.t.Fatal(err)
	}
	pg(e.t, dir, "init", "-q", "--bare", "-b", "main")
	return "user:/" + name, dir
}

// call 呼叫 Service.Call 並把結果轉成 map（走一次 JSON，與 gRPC 路徑相同）。
func (e *testEnv) call(p common.Principal, method, repo string, params any) (map[string]any, error) {
	e.t.Helper()
	raw := json.RawMessage("{}")
	if params != nil {
		b, err := json.Marshal(params)
		if err != nil {
			e.t.Fatal(err)
		}
		raw = b
	}
	res, err := e.s.Call(bg, p, method, repo, raw)
	if err != nil {
		return nil, err
	}
	b, _ := json.Marshal(res)
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		e.t.Fatalf("result is not an object: %s", b)
	}
	return m, nil
}

func (e *testEnv) must(p common.Principal, method, repo string, params any) map[string]any {
	e.t.Helper()
	m, err := e.call(p, method, repo, params)
	if err != nil {
		e.t.Fatalf("%s: %v", method, err)
	}
	return m
}

func wantCode(t *testing.T, err error, code Code) *Error {
	t.Helper()
	ge, ok := err.(*Error)
	if !ok || ge.Code != code {
		t.Fatalf("error = %v, want code %s", err, code)
	}
	return ge
}

type obj = map[string]any

func list(t *testing.T, m obj, key string) []any {
	t.Helper()
	l, ok := m[key].([]any)
	if !ok {
		t.Fatalf("%s is not a list: %v", key, m[key])
	}
	return l
}

// tryGit 以沒有防護的 git 執行（準備資料用），回傳標準輸出與錯誤。
func tryGit(dir, stdin string, args ...string) (string, error) {
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_CONFIG_GLOBAL=/dev/null", "GIT_CONFIG_NOSYSTEM=1", "GIT_TERMINAL_PROMPT=0",
		"GIT_AUTHOR_NAME=Pat", "GIT_AUTHOR_EMAIL=pat@example.com", "GIT_COMMITTER_NAME=Pat", "GIT_COMMITTER_EMAIL=pat@example.com")
	cmd.Stdin = strings.NewReader(stdin)
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errb
	err := cmd.Run()
	if err != nil {
		return out.String() + errb.String(), err
	}
	return strings.TrimSpace(out.String()), nil
}
