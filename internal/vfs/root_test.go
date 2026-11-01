package vfs

import (
	"os"
	"path/filepath"
	"testing"
)

// 寫入途中把父目錄換成指向外部的符號連結（TOCTOU）：os.Root 必須拒絕。
func TestTOCTOUParentSwappedToSymlink(t *testing.T) {
	e := newEnv(t)
	ad := e.userDir(t, alice)
	if _, err := e.v.Mkdir(bg, alice, "user:/d"); err != nil {
		t.Fatal(err)
	}
	r := &swapReader{data: "pwned", swap: func() {
		if err := os.Rename(filepath.Join(ad, "d"), filepath.Join(ad, "d-moved")); err != nil {
			t.Fatal(err)
		}
		mustSymlink(t, e.outside, filepath.Join(ad, "d"))
	}}
	if _, err := e.v.Write(bg, alice, "user:/d/secret.txt", r); err == nil {
		t.Fatal("write succeeded after parent swapped to symlink")
	}
	e.assertSecretIntact(t)
}

// 讀取前把檔案換成指向外部的符號連結：直接以 root 開啟必須失敗。
func TestTOCTOUOpenViaRoot(t *testing.T) {
	e := newEnv(t)
	ad := e.userDir(t, alice)
	e.put(t, alice, "user:/f", "mine")
	tg, err := e.v.resolve(bg, alice, "user:/f", accessRead, followFinal)
	if err != nil {
		t.Fatal(err)
	}
	defer tg.close()
	os.Remove(filepath.Join(ad, "f"))
	mustSymlink(t, filepath.Join(e.outside, "secret.txt"), filepath.Join(ad, "f"))
	if f, _, err := openRegular(tg.root, tg.rel); err == nil {
		f.Close()
		t.Fatal("opened file outside root")
	}
	if !errorsIsEscape(tg) {
		t.Fatal("expected escape classification")
	}
}

func errorsIsEscape(tg *target) bool {
	_, err := tg.root.Stat(tg.rel)
	return classify(err) == ErrEscape
}

func TestCanSee(t *testing.T) {
	e := newEnv(t)
	cases := []struct {
		p    Principal
		ev   Event
		want bool
	}{
		{alice, Event{Path: "user:/a", UserID: "alice"}, true},
		{bob, Event{Path: "user:/a", UserID: "alice"}, false}, // 他人的私人空間
		{alice, Event{Path: "shared:/a", UserID: "bob"}, true},
		{eve, Event{Path: "shared:/a", UserID: "bob"}, false}, // 無 read 權限
		{alice, Event{Path: "nope:/a", UserID: "alice"}, false},
		{alice, Event{Path: "bad", UserID: "alice"}, false},
		{Principal{UserID: "../x"}, Event{Path: "user:/a", UserID: "../x"}, false},
	}
	for i, c := range cases {
		if got := e.v.CanSee(c.p, c.ev); got != c.want {
			t.Errorf("case %d: CanSee = %v, want %v", i, got, c.want)
		}
	}
}

func TestVolumes(t *testing.T) {
	e := newEnv(t)
	got := e.v.Volumes(alice)
	if len(got) != 2 || got[0] != (VolumeInfo{Name: "shared", Writable: false, Trash: true}) || got[1] != (VolumeInfo{Name: "user", Writable: true}) {
		t.Fatalf("alice volumes = %+v", got)
	}
	if got := e.v.Volumes(bob); len(got) != 2 || !got[0].Writable || !got[0].Trash || got[1].Trash {
		t.Fatalf("bob volumes = %+v", got)
	}
	if got := e.v.Volumes(Principal{}); len(got) != 0 {
		t.Fatalf("anonymous volumes = %+v", got)
	}
}

func TestClose(t *testing.T) {
	base, _ := filepath.EvalSymlinks(t.TempDir())
	v, err := New([]VolumeConfig{{Name: "a", Root: base, Owner: "alice"}}, Options{})
	if err != nil {
		t.Fatal(err)
	}
	if err := v.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := v.Stat(bg, alice, "a:/"); err == nil {
		t.Fatal("stat after close succeeded")
	}
}
