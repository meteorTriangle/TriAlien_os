package vfs

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

func TestNewValidation(t *testing.T) {
	base, _ := filepath.EvalSymlinks(t.TempDir())
	file := filepath.Join(base, "file")
	mustWrite(t, file, "x")
	cases := map[string][]VolumeConfig{
		"none":         nil,
		"bad name":     {{Name: "Bad", Root: base}},
		"duplicate":    {{Name: "a", Root: base}, {Name: "a", Root: base}},
		"relative":     {{Name: "a", Root: "rel/dir"}},
		"missing root": {{Name: "a", Root: filepath.Join(base, "nope")}},
		"root is file": {{Name: "a", Root: file}},
	}
	for name, cfgs := range cases {
		if _, err := New(cfgs, Options{}); err == nil {
			t.Errorf("%s: expected error", name)
		}
	}
}

func TestNewCopiesGroupSlices(t *testing.T) {
	base, _ := filepath.EvalSymlinks(t.TempDir())
	groups := []string{"staff"}
	v, err := New([]VolumeConfig{{Name: "a", Root: base, ReadGroups: groups}}, Options{})
	if err != nil {
		t.Fatal(err)
	}
	groups[0] = "evil" // 呼叫端事後修改不應影響權限
	if _, err := v.Stat(bg, Principal{UserID: "x", Groups: []string{"evil"}}, "a:/"); !errors.Is(err, ErrPermission) {
		t.Fatalf("err = %v", err)
	}
}

func TestWriteStatOpen(t *testing.T) {
	e := newEnv(t)
	info, err := e.v.Write(bg, alice, "user:/a.txt", strings.NewReader("hello"))
	if err != nil {
		t.Fatal(err)
	}
	if info.Name != "a.txt" || info.Path != "user:/a.txt" || info.Size != 5 || info.IsDir {
		t.Fatalf("info = %+v", info)
	}
	if ev := e.lastEvent(t); ev != (Event{Type: EventCreate, Path: "user:/a.txt", UserID: "alice"}) {
		t.Fatalf("event = %+v", ev)
	}
	e.put(t, alice, "user:/a.txt", "hello world")
	if ev := e.lastEvent(t); ev.Type != EventModify {
		t.Fatalf("event = %+v", ev)
	}
	st, err := e.v.Stat(bg, alice, "user:/a.txt")
	if err != nil || st.Size != 11 {
		t.Fatalf("stat = %+v, %v", st, err)
	}
	if got := e.get(t, alice, "user:/a.txt"); got != "hello world" {
		t.Fatalf("content = %q", got)
	}
	root, err := e.v.Stat(bg, alice, "user:/")
	if err != nil || !root.IsDir || root.Path != "user:/" {
		t.Fatalf("root = %+v, %v", root, err)
	}
	fi, _ := os.Stat(filepath.Join(e.home, "alice", "a.txt"))
	if fi.Mode().Perm() != filePerm {
		t.Fatalf("perm = %v", fi.Mode().Perm())
	}
}

func TestWriteErrors(t *testing.T) {
	e := newEnv(t)
	e.put(t, alice, "user:/f.txt", "x")
	if _, err := e.v.Mkdir(bg, alice, "user:/d"); err != nil {
		t.Fatal(err)
	}
	cases := map[string]error{
		"user:/":            ErrIsDir,
		"user:/d":           ErrIsDir,
		"user:/missing/x":   ErrNotFound,
		"user:/f.txt/x":     ErrNotDir,
		"user:/f.txt/x/y/z": ErrNotDir,
	}
	for p, want := range cases {
		_, err := e.v.Write(bg, alice, p, strings.NewReader("x"))
		if !errors.Is(err, want) {
			t.Errorf("Write(%q) = %v, want %v", p, err, want)
		}
	}
	ad := e.userDir(t, alice)
	if err := syscall.Mkfifo(filepath.Join(ad, "fifo"), 0o600); err != nil {
		t.Fatal(err)
	}
	_, err := e.v.Write(bg, alice, "user:/fifo", strings.NewReader("x"))
	assertErr(t, err, ErrUnsupported)
	assertNoTemps(t, e.home)
}

func TestOpenErrors(t *testing.T) {
	e := newEnv(t)
	ad := e.userDir(t, alice)
	mustMkdir(t, filepath.Join(ad, "d"))
	if err := syscall.Mkfifo(filepath.Join(ad, "fifo"), 0o600); err != nil {
		t.Fatal(err)
	}
	_, _, err := e.v.Open(bg, alice, "user:/d")
	assertErr(t, err, ErrIsDir)
	_, _, err = e.v.Open(bg, alice, "user:/fifo") // 不可阻塞
	assertErr(t, err, ErrUnsupported)
	_, _, err = e.v.Open(bg, alice, "user:/missing")
	assertErr(t, err, ErrNotFound)
}

func TestFileSeekReadAt(t *testing.T) {
	e := newEnv(t)
	e.put(t, alice, "user:/f", "0123456789")
	f, info, err := e.v.Open(bg, alice, "user:/f")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if info.Size != 10 {
		t.Fatalf("size = %d", info.Size)
	}
	if _, err := f.Seek(7, io.SeekStart); err != nil {
		t.Fatal(err)
	}
	if got := readAll(t, f); got != "789" {
		t.Fatalf("after seek: %q", got)
	}
	buf := make([]byte, 3)
	if _, err := f.ReadAt(buf, 2); err != nil || string(buf) != "234" {
		t.Fatalf("ReadAt = %q, %v", buf, err)
	}
	if _, err := f.ReadAt(buf, 9); err != io.EOF {
		t.Fatalf("ReadAt past end err = %v, want io.EOF", err)
	}
	if _, err := f.Seek(-1, io.SeekStart); err == nil {
		t.Fatal("negative seek should fail")
	}
}

func TestReadRange(t *testing.T) {
	e := newEnv(t)
	e.put(t, alice, "user:/f", "0123456789")
	cases := []struct {
		off, n int64
		want   string
	}{
		{0, -1, "0123456789"}, {2, 3, "234"}, {5, -1, "56789"},
		{8, 100, "89"}, {10, 0, ""}, {10, -1, ""}, {0, 0, ""},
	}
	for _, c := range cases {
		r, info, err := e.v.ReadRange(bg, alice, "user:/f", c.off, c.n)
		if err != nil {
			t.Fatalf("ReadRange(%d,%d): %v", c.off, c.n, err)
		}
		if got := readAll(t, r); got != c.want || info.Size != 10 {
			t.Errorf("ReadRange(%d,%d) = %q, want %q", c.off, c.n, got, c.want)
		}
		r.Close()
	}
	for _, off := range []int64{-1, 11} {
		_, _, err := e.v.ReadRange(bg, alice, "user:/f", off, 1)
		assertErr(t, err, ErrInvalidArgument)
	}
	_, _, err := e.v.ReadRange(bg, alice, "user:/", 0, 1)
	assertErr(t, err, ErrIsDir)
}

func TestMkdirAndList(t *testing.T) {
	e := newEnv(t)
	info, err := e.v.Mkdir(bg, alice, "user:/b")
	if err != nil || !info.IsDir || info.Path != "user:/b" {
		t.Fatalf("mkdir = %+v, %v", info, err)
	}
	if ev := e.lastEvent(t); ev.Type != EventCreate || ev.Path != "user:/b" {
		t.Fatalf("event = %+v", ev)
	}
	e.put(t, alice, "user:/a.txt", "abc")
	e.put(t, alice, "user:/b/c.txt", "c")

	_, err = e.v.Mkdir(bg, alice, "user:/b")
	assertErr(t, err, ErrExist)
	_, err = e.v.Mkdir(bg, alice, "user:/")
	assertErr(t, err, ErrExist)
	_, err = e.v.Mkdir(bg, alice, "user:/x/y")
	assertErr(t, err, ErrNotFound)

	list, err := e.v.List(bg, alice, "user:/")
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 || list[0].Name != "a.txt" || list[0].Size != 3 || list[1].Name != "b" || !list[1].IsDir {
		t.Fatalf("list = %+v", list)
	}
	sub, err := e.v.List(bg, alice, "user:/b")
	if err != nil || len(sub) != 1 || sub[0].Path != "user:/b/c.txt" {
		t.Fatalf("sub = %+v, %v", sub, err)
	}
	_, err = e.v.List(bg, alice, "user:/a.txt")
	assertErr(t, err, ErrNotDir)
	_, err = e.v.List(bg, alice, "user:/nope")
	assertErr(t, err, ErrNotFound)
}

func TestMove(t *testing.T) {
	e := newEnv(t)
	e.put(t, alice, "user:/a.txt", "A")
	for _, d := range []string{"user:/d", "user:/d/sub"} {
		if _, err := e.v.Mkdir(bg, alice, d); err != nil {
			t.Fatal(err)
		}
	}
	e.put(t, alice, "user:/d/sub/x.txt", "X")

	if err := e.v.Move(bg, alice, "user:/a.txt", "user:/d/b.txt"); err != nil {
		t.Fatal(err)
	}
	if ev := e.lastEvent(t); ev != (Event{Type: EventMove, Path: "user:/d/b.txt", OldPath: "user:/a.txt", UserID: "alice"}) {
		t.Fatalf("event = %+v", ev)
	}
	if got := e.get(t, alice, "user:/d/b.txt"); got != "A" {
		t.Fatalf("moved content = %q", got)
	}
	_, err := e.v.Stat(bg, alice, "user:/a.txt")
	assertErr(t, err, ErrNotFound)

	if err := e.v.Move(bg, alice, "user:/d", "user:/e"); err != nil {
		t.Fatal(err)
	}
	if got := e.get(t, alice, "user:/e/sub/x.txt"); got != "X" {
		t.Fatalf("dir move content = %q", got)
	}

	cases := []struct {
		src, dst string
		want     error
	}{
		{"user:/e/b.txt", "user:/e/sub/x.txt", ErrExist},     // 不覆寫
		{"user:/e/b.txt", "user:/e/sub", ErrExist},           // 不覆寫目錄
		{"user:/e", "user:/e/sub/inner", ErrInvalidArgument}, // 搬進自己的子目錄
		{"user:/e", "user:/e", ErrExist},
		{"user:/", "user:/x", ErrInvalidArgument},
		{"user:/missing", "user:/x", ErrNotFound},
		{"user:/e/b.txt", "user:/missing/b.txt", ErrNotFound},
	}
	for _, c := range cases {
		if err := e.v.Move(bg, alice, c.src, c.dst); !errors.Is(err, c.want) {
			t.Errorf("Move(%s, %s) = %v, want %v", c.src, c.dst, err, c.want)
		}
	}
}

func TestMoveAcrossVolumes(t *testing.T) {
	e := newEnv(t)
	e.put(t, bob, "user:/r.txt", "report")
	if err := e.v.Move(bg, bob, "user:/r.txt", "shared:/r.txt"); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(e.shared, "r.txt")); string(b) != "report" {
		t.Fatalf("content = %q", b)
	}
	if ev := e.lastEvent(t); ev.Path != "shared:/r.txt" || ev.OldPath != "user:/r.txt" {
		t.Fatalf("event = %+v", ev)
	}
}

func TestCopy(t *testing.T) {
	e := newEnv(t)
	ad := e.userDir(t, alice)
	e.put(t, alice, "user:/a.txt", "A")
	for _, d := range []string{"user:/d", "user:/d/sub"} {
		if _, err := e.v.Mkdir(bg, alice, d); err != nil {
			t.Fatal(err)
		}
	}
	e.put(t, alice, "user:/d/sub/x.txt", "X")
	mustSymlink(t, e.outside, filepath.Join(ad, "d", "evil"))    // 目錄內的符號連結會被略過
	mustSymlink(t, "a.txt", filepath.Join(ad, "alink"))          // 頂層 volume 內連結會被跟隨
	mustWrite(t, filepath.Join(ad, "d", tempPrefix+"junk"), "j") // 暫存檔會被略過

	if err := e.v.Copy(bg, alice, "user:/a.txt", "user:/b.txt"); err != nil {
		t.Fatal(err)
	}
	if ev := e.lastEvent(t); ev.Type != EventCreate || ev.Path != "user:/b.txt" {
		t.Fatalf("event = %+v", ev)
	}
	if e.get(t, alice, "user:/b.txt") != "A" || e.get(t, alice, "user:/a.txt") != "A" {
		t.Fatal("file copy wrong")
	}
	if err := e.v.Copy(bg, alice, "user:/d", "user:/d2"); err != nil {
		t.Fatal(err)
	}
	if e.get(t, alice, "user:/d2/sub/x.txt") != "X" {
		t.Fatal("tree copy wrong")
	}
	if _, err := os.Lstat(filepath.Join(ad, "d2", "evil")); err == nil {
		t.Fatal("symlink copied")
	}
	if _, err := os.Lstat(filepath.Join(ad, "d2", tempPrefix+"junk")); err == nil {
		t.Fatal("temp file copied")
	}
	if err := e.v.Copy(bg, alice, "user:/alink", "user:/c.txt"); err != nil {
		t.Fatal(err)
	}
	if fi, _ := os.Lstat(filepath.Join(ad, "c.txt")); !fi.Mode().IsRegular() || e.get(t, alice, "user:/c.txt") != "A" {
		t.Fatal("top-level link not followed into regular file")
	}

	cases := []struct {
		src, dst string
		want     error
	}{
		{"user:/a.txt", "user:/b.txt", ErrExist},
		{"user:/d", "user:/d/sub/copy", ErrInvalidArgument},
		{"user:/d", "user:/d/copy", ErrInvalidArgument},
		{"user:/missing", "user:/x", ErrNotFound},
		{"user:/a.txt", "user:/missing/x", ErrNotFound},
	}
	for _, c := range cases {
		if err := e.v.Copy(bg, alice, c.src, c.dst); !errors.Is(err, c.want) {
			t.Errorf("Copy(%s, %s) = %v, want %v", c.src, c.dst, err, c.want)
		}
	}
	if err := syscall.Mkfifo(filepath.Join(ad, "fifo"), 0o600); err != nil {
		t.Fatal(err)
	}
	assertErr(t, e.v.Copy(bg, alice, "user:/fifo", "user:/fifo2"), ErrUnsupported)
	os.Remove(filepath.Join(ad, "d", tempPrefix+"junk")) // 測試刻意放置的，非 VFS 殘留
	assertNoTemps(t, e.home)
}

func TestCopyCanceledLeavesNothing(t *testing.T) {
	e := newEnv(t)
	for _, d := range []string{"user:/d", "user:/d/a", "user:/d/b"} {
		if _, err := e.v.Mkdir(bg, alice, d); err != nil {
			t.Fatal(err)
		}
	}
	e.put(t, alice, "user:/d/a/1.txt", "1")
	e.put(t, alice, "user:/d/b/2.txt", strings.Repeat("x", 1<<20))

	// 讓 ctx 在 resolve 之後、複製途中被取消：直接呼叫 copyCommit。
	ctx, cancel := context.WithCancel(bg)
	cancel()
	ad := filepath.Join(e.home, "alice")
	src, err := e.v.resolve(bg, alice, "user:/d", accessRead, followFinal)
	if err != nil {
		t.Fatal(err)
	}
	defer src.close()
	dst, err := e.v.resolve(bg, alice, "user:/d2", accessWrite, noFollowFinal)
	if err != nil {
		t.Fatal(err)
	}
	defer dst.close()
	err = e.v.copyCommit(ctx, src, dst)
	assertErr(t, err, context.Canceled)
	if _, err := os.Lstat(filepath.Join(ad, "d2")); err == nil {
		t.Fatal("partial copy left at destination")
	}
	assertNoTemps(t, e.home)
}

func TestDeleteWithoutTrash(t *testing.T) {
	e := newEnv(t)
	e.put(t, alice, "user:/a.txt", "A")
	if _, err := e.v.Mkdir(bg, alice, "user:/d"); err != nil {
		t.Fatal(err)
	}
	e.put(t, alice, "user:/d/x", "X")

	for _, p := range []string{"user:/a.txt", "user:/d"} {
		if err := e.v.Delete(bg, alice, p); err != nil {
			t.Fatal(err)
		}
		if ev := e.lastEvent(t); ev.Type != EventDelete || ev.Path != p {
			t.Fatalf("event = %+v", ev)
		}
	}
	if entries, _ := os.ReadDir(filepath.Join(e.home, "alice")); len(entries) != 0 {
		t.Fatalf("not deleted: %v", entries)
	}
	assertErr(t, e.v.Delete(bg, alice, "user:/a.txt"), ErrNotFound)
	assertErr(t, e.v.Delete(bg, alice, "user:/"), ErrInvalidArgument)
}

func TestDeleteWithTrash(t *testing.T) {
	e := newEnv(t)
	e.put(t, bob, "shared:/f.txt", "F")
	if err := e.v.Delete(bg, bob, "shared:/f.txt"); err != nil {
		t.Fatal(err)
	}
	trash, err := e.v.List(bg, bob, "shared:/.trash")
	if err != nil || len(trash) != 1 || !strings.HasPrefix(trash[0].Name, "f.txt.") {
		t.Fatalf("trash = %+v, %v", trash, err)
	}
	if e.get(t, bob, trash[0].Path) != "F" {
		t.Fatal("trashed content wrong")
	}
	// 回收桶內的項目永久刪除。
	if err := e.v.Delete(bg, bob, trash[0].Path); err != nil {
		t.Fatal(err)
	}
	if trash, _ = e.v.List(bg, bob, "shared:/.trash"); len(trash) != 0 {
		t.Fatalf("not purged: %+v", trash)
	}
	assertErr(t, e.v.Move(bg, bob, "shared:/.trash", "shared:/t"), ErrInvalidArgument)
	if err := e.v.Delete(bg, bob, "shared:/.trash"); err != nil {
		t.Fatal(err)
	}

	// 長檔名在回收桶中會被截斷但仍為合法名稱。
	long := strings.Repeat("長", 80) // 240 bytes
	e.put(t, bob, "shared:/"+long, "L")
	if err := e.v.Delete(bg, bob, "shared:/"+long); err != nil {
		t.Fatal(err)
	}
	if trash, err = e.v.List(bg, bob, "shared:/.trash"); err != nil || len(trash) != 1 {
		t.Fatalf("trash = %+v, %v", trash, err)
	}
}

func TestTrashSymlinkRejected(t *testing.T) {
	e := newEnv(t)
	e.put(t, bob, "shared:/f.txt", "F")
	mustSymlink(t, e.outside, filepath.Join(e.shared, trashDirName))
	assertErr(t, e.v.Delete(bg, bob, "shared:/f.txt"), ErrEscape)
	e.assertSecretIntact(t)
	if e.get(t, bob, "shared:/f.txt") != "F" {
		t.Fatal("file lost")
	}
}

func TestSearch(t *testing.T) {
	e := newEnv(t)
	for _, d := range []string{"user:/Docs", "user:/Docs/Deep"} {
		if _, err := e.v.Mkdir(bg, alice, d); err != nil {
			t.Fatal(err)
		}
	}
	e.put(t, alice, "user:/Report.txt", "")
	e.put(t, alice, "user:/Docs/report-2.md", "")
	e.put(t, alice, "user:/Docs/Deep/old_REPORT", "")
	e.put(t, alice, "user:/Docs/other.txt", "")

	res, err := e.v.Search(bg, alice, "user:/", "report", 0)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]bool{}
	for _, r := range res {
		got[r.Path] = true
	}
	for _, want := range []string{"user:/Report.txt", "user:/Docs/report-2.md", "user:/Docs/Deep/old_REPORT"} {
		if !got[want] {
			t.Errorf("missing %s in %+v", want, res)
		}
	}
	if len(res) != 3 {
		t.Fatalf("got %d results", len(res))
	}

	sub, err := e.v.Search(bg, alice, "user:/Docs", "REPORT", 0)
	if err != nil || len(sub) != 2 {
		t.Fatalf("sub = %+v, %v", sub, err)
	}
	limited, err := e.v.Search(bg, alice, "user:/", "report", 1)
	if err != nil || len(limited) != 1 {
		t.Fatalf("limited = %+v, %v", limited, err)
	}
	_, err = e.v.Search(bg, alice, "user:/", "  ", 0)
	assertErr(t, err, ErrInvalidArgument)
	_, err = e.v.Search(bg, alice, "user:/nope", "x", 0)
	assertErr(t, err, ErrNotFound)

	ctx, cancel := context.WithCancel(bg)
	cancel()
	_, err = e.v.Search(ctx, alice, "user:/", "report", 0)
	assertErr(t, err, context.Canceled)
}

func TestSearchSkipsTrash(t *testing.T) {
	e := newEnv(t)
	e.put(t, bob, "shared:/needle.txt", "")
	if err := e.v.Delete(bg, bob, "shared:/needle.txt"); err != nil {
		t.Fatal(err)
	}
	res, err := e.v.Search(bg, bob, "shared:/", "needle", 0)
	if err != nil || len(res) != 0 {
		t.Fatalf("res = %+v, %v", res, err)
	}
	res, err = e.v.Search(bg, bob, "shared:/.trash", "needle", 0)
	if err != nil || len(res) != 1 {
		t.Fatalf("search inside trash = %+v, %v", res, err)
	}
}

func TestClassifyAndPathError(t *testing.T) {
	cases := map[error]error{
		os.ErrNotExist:           ErrNotFound,
		os.ErrExist:              ErrExist,
		syscall.ENOTEMPTY:        ErrExist,
		os.ErrPermission:         ErrPermission,
		syscall.ENOTDIR:          ErrNotDir,
		syscall.EISDIR:           ErrIsDir,
		syscall.ENAMETOOLONG:     ErrInvalidPath,
		syscall.EIO:              ErrIO,
		context.DeadlineExceeded: context.DeadlineExceeded,
		ErrEscape:                ErrEscape,
	}
	for in, want := range cases {
		if got := classify(in); got != want {
			t.Errorf("classify(%v) = %v, want %v", in, got, want)
		}
	}
	if wrapErr("op", "p", nil) != nil {
		t.Fatal("wrapErr(nil) != nil")
	}
	cause := &os.PathError{Op: "open", Path: "/secret/phys", Err: syscall.ENOENT}
	err := wrapErr("stat", "user:/x", cause)
	var pe *PathError
	if !errors.As(err, &pe) || pe.Cause() != cause || !errors.Is(err, ErrNotFound) {
		t.Fatalf("unexpected %#v", err)
	}
	if err.Error() != `stat "user:/x": not found` {
		t.Fatalf("Error() = %q", err.Error())
	}
	if (&PathError{Err: ErrIO}).Cause() != ErrIO {
		t.Fatal("Cause fallback wrong")
	}
}

func TestEventsNotEmittedOnFailure(t *testing.T) {
	e := newEnv(t)
	e.put(t, alice, "user:/a", "x")
	n := e.eventCount()
	_, _ = e.v.Mkdir(bg, alice, "user:/a")
	_ = e.v.Delete(bg, alice, "user:/missing")
	_ = e.v.Move(bg, alice, "user:/missing", "user:/b")
	_ = e.v.Copy(bg, alice, "user:/a", "user:/a")
	_, _ = e.v.Write(bg, eve, "shared:/x", strings.NewReader("x"))
	if e.eventCount() != n {
		t.Fatalf("events emitted on failure: %d -> %d", n, e.eventCount())
	}
}

func TestNoEventCallback(t *testing.T) {
	base, _ := filepath.EvalSymlinks(t.TempDir())
	v, err := New([]VolumeConfig{{Name: "a", Root: base, Owner: "alice"}}, Options{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := v.Write(bg, alice, "a:/x", strings.NewReader("x")); err != nil {
		t.Fatal(err)
	}
}
