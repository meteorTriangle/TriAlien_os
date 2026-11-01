package vfs

import (
	"bytes"
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

var (
	alice = Principal{UserID: "alice", Groups: []string{"staff"}}
	bob   = Principal{UserID: "bob", Groups: []string{"editors"}}
	carol = Principal{UserID: "carol", Groups: []string{"admins"}}
	boss  = Principal{UserID: "boss"}
	eve   = Principal{UserID: "eve"}
)

const secret = "TOP SECRET"

type env struct {
	v       *VFS
	base    string // 所有實體目錄的共同上層（用來檢查錯誤訊息是否洩漏）
	home    string // user volume 根目錄（per-user）
	shared  string // shared volume 根目錄
	outside string // 任何 volume 之外

	mu     sync.Mutex
	events []Event
}

var bg = context.Background()

func newEnv(t *testing.T) *env {
	t.Helper()
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	e := &env{
		base:    base,
		home:    filepath.Join(base, "home"),
		shared:  filepath.Join(base, "shared"),
		outside: filepath.Join(base, "outside"),
	}
	for _, d := range []string{e.home, e.shared, e.outside} {
		mustMkdir(t, d)
	}
	mustWrite(t, filepath.Join(e.outside, "secret.txt"), secret)

	e.v, err = New([]VolumeConfig{
		{Name: "user", Root: e.home, PerUser: true},
		{
			Name: "shared", Root: e.shared, Owner: "boss", Trash: true,
			ReadGroups: []string{"staff"}, WriteGroups: []string{"editors"}, AdminGroups: []string{"admins"},
		},
	}, Options{OnEvent: func(ev Event) {
		e.mu.Lock()
		e.events = append(e.events, ev)
		e.mu.Unlock()
	}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { e.v.Close() })
	return e
}

// userDir 回傳使用者在 user volume 的實體根目錄（並確保已建立）。
func (e *env) userDir(t *testing.T, p Principal) string {
	t.Helper()
	if _, err := e.v.Stat(bg, p, "user:/"); err != nil {
		t.Fatal(err)
	}
	return filepath.Join(e.home, p.UserID)
}

func (e *env) put(t *testing.T, p Principal, vpath, content string) {
	t.Helper()
	if _, err := e.v.Write(bg, p, vpath, strings.NewReader(content)); err != nil {
		t.Fatalf("put %s: %v", vpath, err)
	}
}

func (e *env) get(t *testing.T, p Principal, vpath string) string {
	t.Helper()
	f, _, err := e.v.Open(bg, p, vpath)
	if err != nil {
		t.Fatalf("open %s: %v", vpath, err)
	}
	defer f.Close()
	b, err := io.ReadAll(f)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func (e *env) lastEvent(t *testing.T) Event {
	t.Helper()
	e.mu.Lock()
	defer e.mu.Unlock()
	if len(e.events) == 0 {
		t.Fatal("no events")
	}
	return e.events[len(e.events)-1]
}

func (e *env) eventCount() int {
	e.mu.Lock()
	defer e.mu.Unlock()
	return len(e.events)
}

// assertSecretIntact 確認 volume 外的檔案未被改動，且外部目錄未新增任何檔案。
func (e *env) assertSecretIntact(t *testing.T) {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(e.outside, "secret.txt"))
	if err != nil || string(b) != secret {
		t.Fatalf("outside secret modified: %q, %v", b, err)
	}
	entries, _ := os.ReadDir(e.outside)
	if len(entries) != 1 {
		t.Fatalf("outside dir was modified: %d entries", len(entries))
	}
}

func assertErr(t *testing.T, err, want error) {
	t.Helper()
	if !errors.Is(err, want) {
		t.Fatalf("err = %v, want %v", err, want)
	}
}

// assertNoTemps 確認目錄樹中沒有殘留暫存檔。
func assertNoTemps(t *testing.T, root string) {
	t.Helper()
	_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err == nil && strings.HasPrefix(d.Name(), tempPrefix) {
			t.Errorf("leftover temp file: %s", p)
		}
		return nil
	})
}

func mustMkdir(t *testing.T, p string) {
	t.Helper()
	if err := os.MkdirAll(p, 0o755); err != nil {
		t.Fatal(err)
	}
}

func mustWrite(t *testing.T, p, content string) {
	t.Helper()
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func mustSymlink(t *testing.T, target, link string) {
	t.Helper()
	if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}
}

func readAll(t *testing.T, r io.Reader) string {
	t.Helper()
	var buf bytes.Buffer
	if _, err := io.Copy(&buf, r); err != nil {
		t.Fatal(err)
	}
	return buf.String()
}
