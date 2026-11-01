package vfs

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// allOps 對 vpath 執行每一種操作，回傳各自的錯誤（以操作名稱為鍵）。
// vpath 會同時被當作來源與目的地測試。
func allOps(v *VFS, p Principal, vpath, okSrc, okDst string) map[string]error {
	errs := map[string]error{}
	_, errs["stat"] = v.Stat(bg, p, vpath)
	_, errs["list"] = v.List(bg, p, vpath)
	if f, _, err := v.Open(bg, p, vpath); err == nil {
		f.Close()
	} else {
		errs["open"] = err
	}
	if r, _, err := v.ReadRange(bg, p, vpath, 0, -1); err == nil {
		r.Close()
	} else {
		errs["readrange"] = err
	}
	_, errs["write"] = v.Write(bg, p, vpath, strings.NewReader("pwned"))
	_, errs["mkdir"] = v.Mkdir(bg, p, vpath)
	errs["delete"] = v.Delete(bg, p, vpath)
	errs["move-src"] = v.Move(bg, p, vpath, okDst)
	errs["move-dst"] = v.Move(bg, p, okSrc, vpath)
	errs["copy-src"] = v.Copy(bg, p, vpath, okDst)
	errs["copy-dst"] = v.Copy(bg, p, okSrc, vpath)
	_, errs["search"] = v.Search(bg, p, vpath, "secret", 0)
	return errs
}

func TestTraversalRejectedByAllOps(t *testing.T) {
	e := newEnv(t)
	e.put(t, alice, "user:/ok.txt", "ok")
	for _, bad := range badPaths {
		for op, err := range allOps(e.v, alice, bad, "user:/ok.txt", "user:/dst.txt") {
			if !errors.Is(err, ErrInvalidPath) {
				t.Errorf("%s(%q) err = %v, want ErrInvalidPath", op, bad, err)
			}
		}
	}
	e.assertSecretIntact(t)
	if got := e.get(t, alice, "user:/ok.txt"); got != "ok" {
		t.Fatalf("ok.txt changed: %q", got)
	}
}

func TestSymlinkEscape(t *testing.T) {
	e := newEnv(t)
	ad := e.userDir(t, alice)
	bd := e.userDir(t, bob)
	e.put(t, alice, "user:/ok.txt", "ok")
	mustWrite(t, filepath.Join(bd, "bob.txt"), "bob private")

	links := map[string]string{
		"abs-dir":     e.outside,                              // 絕對路徑 → 外部目錄
		"abs-file":    filepath.Join(e.outside, "secret.txt"), // 絕對路徑 → 外部檔案
		"rel-file":    "../../outside/secret.txt",             // 相對路徑穿越
		"rel-dir":     "../..",                                // 指到 base
		"dangling":    filepath.Join(e.outside, "new.txt"),    // 懸空連結 → 外部（寫入會建立外部檔案）
		"dangling-in": "does-not-exist",                       // volume 內的懸空連結
		"to-bob":      bd,                                     // 其他使用者的 per-user 根目錄
		"to-shared":   e.shared,                               // 其他 volume
		"to-root":     "/",                                    // 系統根目錄
		"chain1":      "chain2",                               // 連結鏈…
		"chain2":      filepath.Join(e.outside, "secret.txt"), // …最終逃逸
		"loop":        "loop",                                 // 連結迴圈
	}
	for name, target := range links {
		mustSymlink(t, target, filepath.Join(ad, name))
	}

	for name := range links {
		for _, vpath := range []string{"user:/" + name, "user:/" + name + "/secret.txt", "user:/" + name + "/bob.txt"} {
			t.Run(vpath, func(t *testing.T) {
				_, err := e.v.Stat(bg, alice, vpath)
				assertErr(t, err, ErrEscape)
				if f, _, err := e.v.Open(bg, alice, vpath); err == nil {
					f.Close()
					t.Error("open succeeded through escaping link")
				}
				if _, err := e.v.Write(bg, alice, vpath, strings.NewReader("pwned")); err == nil {
					t.Error("write succeeded through escaping link")
				}
				if _, err := e.v.List(bg, alice, vpath); err == nil {
					t.Error("list succeeded through escaping link")
				}
				if err := e.v.Copy(bg, alice, vpath, "user:/copied"); err == nil {
					t.Error("copy succeeded through escaping link")
				}
				if _, err := e.v.Search(bg, alice, vpath, "secret", 0); err == nil {
					t.Error("search succeeded through escaping link")
				}
			})
		}
		// 中間片段是逃逸連結時，建立目錄或搬入都必須失敗。
		if _, err := e.v.Mkdir(bg, alice, "user:/"+name+"/newdir"); err == nil {
			t.Errorf("mkdir through %s succeeded", name)
		}
		if err := e.v.Move(bg, alice, "user:/ok.txt", "user:/"+name+"/moved.txt"); err == nil {
			t.Errorf("move into %s succeeded", name)
		}
	}

	e.assertSecretIntact(t)
	if b, _ := os.ReadFile(filepath.Join(bd, "bob.txt")); string(b) != "bob private" {
		t.Fatal("bob's file modified")
	}
	if _, err := os.Lstat(filepath.Join(e.outside, "new.txt")); err == nil {
		t.Fatal("file created outside through dangling link")
	}
	if _, err := os.Lstat(filepath.Join(ad, "copied")); err == nil {
		t.Fatal("copy destination created")
	}
}

func TestSymlinkListAndSearchDoNotFollow(t *testing.T) {
	e := newEnv(t)
	ad := e.userDir(t, alice)
	mustSymlink(t, e.outside, filepath.Join(ad, "secret-link"))

	list, err := e.v.List(bg, alice, "user:/")
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 || !list[0].IsSymlink || list[0].Size != 0 || list[0].IsDir {
		t.Fatalf("unexpected list: %+v", list)
	}
	res, err := e.v.Search(bg, alice, "user:/", "secret", 0)
	if err != nil {
		t.Fatal(err)
	}
	// 只能找到連結本身，不能找到外部的 secret.txt。
	if len(res) != 1 || res[0].Path != "user:/secret-link" {
		t.Fatalf("unexpected search: %+v", res)
	}
}

func TestDeleteAndMoveEscapingLinkAffectLinkOnly(t *testing.T) {
	e := newEnv(t)
	ad := e.userDir(t, alice)
	mustSymlink(t, filepath.Join(e.outside, "secret.txt"), filepath.Join(ad, "l1"))
	mustSymlink(t, e.outside, filepath.Join(ad, "l2"))

	if err := e.v.Move(bg, alice, "user:/l1", "user:/l1-moved"); err != nil {
		t.Fatal(err)
	}
	if err := e.v.Delete(bg, alice, "user:/l1-moved"); err != nil {
		t.Fatal(err)
	}
	if err := e.v.Delete(bg, alice, "user:/l2"); err != nil {
		t.Fatal(err)
	}
	e.assertSecretIntact(t)
	if entries, _ := os.ReadDir(ad); len(entries) != 0 {
		t.Fatalf("links not removed: %v", entries)
	}
}

func TestSymlinkInsideVolumeAllowed(t *testing.T) {
	e := newEnv(t)
	ad := e.userDir(t, alice)
	if _, err := e.v.Mkdir(bg, alice, "user:/docs"); err != nil {
		t.Fatal(err)
	}
	e.put(t, alice, "user:/docs/a.txt", "inside")
	mustSymlink(t, "docs", filepath.Join(ad, "dlink"))
	mustSymlink(t, filepath.Join(ad, "docs", "a.txt"), filepath.Join(ad, "flink"))

	if got := e.get(t, alice, "user:/dlink/a.txt"); got != "inside" {
		t.Fatalf("via dir link: %q", got)
	}
	if got := e.get(t, alice, "user:/flink"); got != "inside" {
		t.Fatalf("via file link: %q", got)
	}
	// 經由 volume 內的連結寫入會更新目標檔，連結本身保留。
	e.put(t, alice, "user:/flink", "updated")
	if got := e.get(t, alice, "user:/docs/a.txt"); got != "updated" {
		t.Fatalf("target not updated: %q", got)
	}
	if fi, err := os.Lstat(filepath.Join(ad, "flink")); err != nil || fi.Mode()&os.ModeSymlink == 0 {
		t.Fatal("link replaced")
	}
}

func TestPerUserRootSymlinkRejected(t *testing.T) {
	e := newEnv(t)
	mallory := Principal{UserID: "mallory"}
	mustSymlink(t, e.outside, filepath.Join(e.home, "mallory"))
	_, err := e.v.Stat(bg, mallory, "user:/secret.txt")
	assertErr(t, err, ErrEscape)
	_, err = e.v.Write(bg, mallory, "user:/x.txt", strings.NewReader("x"))
	assertErr(t, err, ErrEscape)
	e.assertSecretIntact(t)
}

func TestVolumeRootSymlinkInConfig(t *testing.T) {
	base, _ := filepath.EvalSymlinks(t.TempDir())
	real := filepath.Join(base, "real")
	mustMkdir(t, real)
	mustSymlink(t, real, filepath.Join(base, "link"))
	v, err := New([]VolumeConfig{{Name: "v", Root: filepath.Join(base, "link"), Owner: "alice"}}, Options{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := v.Write(bg, alice, "v:/a.txt", strings.NewReader("hi")); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(real, "a.txt")); string(b) != "hi" {
		t.Fatal("write did not land in real root")
	}
}

func TestPermissionMatrix(t *testing.T) {
	e := newEnv(t)
	mustWrite(t, filepath.Join(e.shared, "f.txt"), "shared")

	type want struct{ read, write bool }
	cases := map[string]struct {
		p Principal
		want
	}{
		"no groups":       {eve, want{false, false}},
		"read group":      {alice, want{true, false}},
		"write group":     {bob, want{true, true}},
		"admin group":     {carol, want{true, true}},
		"owner":           {boss, want{true, true}},
		"multi groups":    {Principal{UserID: "dan", Groups: []string{"nobody", "staff", "editors"}}, want{true, true}},
		"empty user":      {Principal{UserID: "", Groups: []string{"admins"}}, want{false, false}},
		"bad user id":     {Principal{UserID: "../boss", Groups: []string{"admins"}}, want{false, false}},
		"owner lookalike": {Principal{UserID: "Boss"}, want{false, false}},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			_, err := e.v.Stat(bg, tc.p, "shared:/f.txt")
			if (err == nil) != tc.read {
				t.Errorf("read: err = %v, want allowed=%v", err, tc.read)
			}
			if !tc.read {
				assertErr(t, err, ErrPermission)
				// 未授權者不能探測檔案是否存在。
				_, err = e.v.Stat(bg, tc.p, "shared:/nope")
				assertErr(t, err, ErrPermission)
			}
			_, err = e.v.Mkdir(bg, tc.p, "shared:/d-"+name)
			if (err == nil) != tc.write {
				t.Errorf("write: err = %v, want allowed=%v", err, tc.write)
			}
			if !tc.write {
				assertErr(t, err, ErrPermission)
			}
		})
	}
}

func TestReadOnlyUserCannotModify(t *testing.T) {
	e := newEnv(t)
	mustWrite(t, filepath.Join(e.shared, "f.txt"), "shared")
	e.put(t, alice, "user:/mine.txt", "mine")

	_, err := e.v.Write(bg, alice, "shared:/f.txt", strings.NewReader("pwned"))
	assertErr(t, err, ErrPermission)
	_, err = e.v.Mkdir(bg, alice, "shared:/d")
	assertErr(t, err, ErrPermission)
	assertErr(t, e.v.Delete(bg, alice, "shared:/f.txt"), ErrPermission)
	assertErr(t, e.v.Move(bg, alice, "shared:/f.txt", "shared:/g.txt"), ErrPermission)
	assertErr(t, e.v.Move(bg, alice, "shared:/f.txt", "user:/stolen.txt"), ErrPermission)
	assertErr(t, e.v.Move(bg, alice, "user:/mine.txt", "shared:/mine.txt"), ErrPermission)
	assertErr(t, e.v.Copy(bg, alice, "user:/mine.txt", "shared:/mine.txt"), ErrPermission)

	// 唯讀者可把共享檔案複製到自己的空間。
	if err := e.v.Copy(bg, alice, "shared:/f.txt", "user:/copy.txt"); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(e.shared, "f.txt")); string(b) != "shared" {
		t.Fatal("shared file modified")
	}
}

func TestPerUserIsolation(t *testing.T) {
	e := newEnv(t)
	e.put(t, alice, "user:/private.txt", "alice only")

	_, err := e.v.Stat(bg, bob, "user:/private.txt")
	assertErr(t, err, ErrNotFound)
	for _, p := range []string{"user:/../alice/private.txt", "user:/%2e%2e/alice/private.txt"} {
		_, err := e.v.Stat(bg, bob, p)
		assertErr(t, err, ErrInvalidPath)
	}
	if _, err := os.Stat(filepath.Join(e.home, "bob")); err != nil {
		t.Fatal("bob's root not created")
	}
}

func TestUnknownVolume(t *testing.T) {
	e := newEnv(t)
	_, err := e.v.Stat(bg, alice, "nope:/x")
	assertErr(t, err, ErrUnknownVolume)
}

func TestReservedTempNamesInaccessible(t *testing.T) {
	e := newEnv(t)
	ad := e.userDir(t, alice)
	mustWrite(t, filepath.Join(ad, tempPrefix+"abc"), "partial")
	list, err := e.v.List(bg, alice, "user:/")
	if err != nil || len(list) != 0 {
		t.Fatalf("temp file visible: %+v, %v", list, err)
	}
	_, err = e.v.Stat(bg, alice, "user:/"+tempPrefix+"abc")
	assertErr(t, err, ErrInvalidPath)
}

func TestErrorsDoNotLeakPhysicalPaths(t *testing.T) {
	e := newEnv(t)
	ad := e.userDir(t, alice)
	mustSymlink(t, e.outside, filepath.Join(ad, "evil"))
	e.put(t, alice, "user:/f.txt", "x")
	mustMkdir(t, filepath.Join(ad, "dir"))

	var errs []error
	_, err := e.v.Stat(bg, alice, "user:/missing")
	errs = append(errs, err)
	_, err = e.v.Stat(bg, alice, "user:/evil/secret.txt")
	errs = append(errs, err)
	_, err = e.v.Write(bg, alice, "user:/missing/x.txt", strings.NewReader("x"))
	errs = append(errs, err)
	_, err = e.v.Write(bg, alice, "user:/f.txt/x.txt", strings.NewReader("x"))
	errs = append(errs, err)
	_, _, err = e.v.Open(bg, alice, "user:/dir")
	errs = append(errs, err)
	_, err = e.v.Mkdir(bg, alice, "user:/dir")
	errs = append(errs, err)
	errs = append(errs, e.v.Move(bg, alice, "user:/f.txt", "user:/dir"))
	_, err = e.v.Stat(bg, eve, "shared:/x")
	errs = append(errs, err)
	f, _, _ := e.v.Open(bg, alice, "user:/f.txt")
	f.Close()
	_, err = f.Read(make([]byte, 1))
	errs = append(errs, err)

	for i, err := range errs {
		if err == nil {
			t.Errorf("case %d: expected error", i)
			continue
		}
		if strings.Contains(err.Error(), e.base) {
			t.Errorf("case %d leaks physical path: %v", i, err)
		}
		var pe *PathError
		if !errors.As(err, &pe) {
			t.Errorf("case %d: not a *PathError: %T", i, err)
		}
	}
}

func TestContextCanceled(t *testing.T) {
	e := newEnv(t)
	ctx, cancel := context.WithCancel(bg)
	cancel()
	_, err := e.v.Stat(ctx, alice, "user:/")
	assertErr(t, err, context.Canceled)
}
