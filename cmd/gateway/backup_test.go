package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"webos/internal/auth"
	"webos/internal/common"
)

func backupCfg(t *testing.T, dataDir, extRoot string) common.Config {
	t.Helper()
	env := map[string]string{common.EnvDataDir: dataDir}
	cfg, err := common.LoadConfigWithEnv("", func(k string) (string, bool) { v, ok := env[k]; return v, ok })
	if err != nil {
		t.Fatal(err)
	}
	cfg.Volumes = append(cfg.Volumes, common.VolumeConfig{Name: "ext", Root: extRoot})
	return cfg
}

func writeTestFile(t *testing.T, p, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(p), 0o750); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(content), 0o640); err != nil {
		t.Fatal(err)
	}
}

func TestBackupRestoreRoundTrip(t *testing.T) {
	ctx := context.Background()
	src, ext := filepath.Join(t.TempDir(), "data"), filepath.Join(t.TempDir(), "ext")
	cfg := backupCfg(t, src, ext)
	svc, err := auth.Open(ctx, authDBPath(cfg), cfg.Auth) // 服務持續開著：備份要能在執行中進行
	if err != nil {
		t.Fatal(err)
	}
	defer svc.Close()
	if err := svc.CreateUser(ctx, "alice", "correct horse battery", []string{"admin", "users"}); err != nil {
		t.Fatal(err)
	}
	writeTestFile(t, filepath.Join(src, "home", "alice", "doc.md"), "hello")
	writeTestFile(t, filepath.Join(src, "shared", "big.bin"), strings.Repeat("x", 100000))
	writeTestFile(t, filepath.Join(src, "run", "fs.sock"), "socket")
	writeTestFile(t, filepath.Join(src, ".webos-cache", "glb", "a"), "cache")
	writeTestFile(t, filepath.Join(src, "backups", "old.tar.gz.partial"), "earlier backup")
	writeTestFile(t, filepath.Join(src, "kicad", "symbols", "Device.kicad_sym"), "official library")
	writeTestFile(t, filepath.Join(ext, "note.txt"), "external")

	arch := filepath.Join(t.TempDir(), "b.tar.gz")
	var out bytes.Buffer
	if err := backupTo(ctx, cfg, arch, &out); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(arch + ".partial"); err == nil {
		t.Fatal("partial file left behind")
	}

	// 還原到另一個全新的位置（外部 volume 也換路徑）。
	dst, ext2 := filepath.Join(t.TempDir(), "data2"), filepath.Join(t.TempDir(), "ext2")
	cfg2 := backupCfg(t, dst, ext2)
	if err := restoreFrom(ctx, cfg2, arch, false, &out); err != nil {
		t.Fatal(err)
	}
	for p, want := range map[string]string{
		filepath.Join(dst, "home", "alice", "doc.md"): "hello",
		filepath.Join(ext2, "note.txt"):               "external",
	} {
		if got, err := os.ReadFile(p); err != nil || string(got) != want {
			t.Fatalf("%s: %q %v", p, got, err)
		}
	}
	if st, err := os.Stat(filepath.Join(dst, "shared", "big.bin")); err != nil || st.Size() != 100000 {
		t.Fatalf("big file: %v", err)
	}
	for _, skipped := range []string{"run", ".webos-cache", "backups", "kicad"} {
		if _, err := os.Stat(filepath.Join(dst, skipped)); err == nil {
			t.Fatalf("%s should not be backed up", skipped)
		}
	}
	// 還原後的帳號資料庫可用，密碼仍然正確。
	svc2, err := auth.Open(ctx, authDBPath(cfg2), cfg2.Auth)
	if err != nil {
		t.Fatal(err)
	}
	defer svc2.Close()
	users, err := svc2.ListUsers(ctx)
	if err != nil || len(users) != 1 || users[0].ID != "alice" {
		t.Fatalf("%+v %v", users, err)
	}

	// 目標已有資料：沒有 -force 要拒絕；有 -force 才覆寫。
	if err := restoreFrom(ctx, cfg2, arch, false, &out); err == nil || !strings.Contains(err.Error(), "-force") {
		t.Fatalf("expected refusal, got %v", err)
	}
	if err := restoreFrom(ctx, cfg2, arch, true, &out); err != nil {
		t.Fatal(err)
	}
}

func TestRestoreRejectsMaliciousArchives(t *testing.T) {
	ctx := context.Background()
	mk := func(entries func(tw *tar.Writer)) string {
		var buf bytes.Buffer
		gz := gzip.NewWriter(&buf)
		tw := tar.NewWriter(gz)
		entries(tw)
		tw.Close()
		gz.Close()
		p := filepath.Join(t.TempDir(), "evil.tar.gz")
		os.WriteFile(p, buf.Bytes(), 0o600)
		return p
	}
	file := func(tw *tar.Writer, name, body string) {
		tw.WriteHeader(&tar.Header{Name: name, Mode: 0o600, Size: int64(len(body))})
		tw.Write([]byte(body))
	}
	manifest := func(tw *tar.Writer) { file(tw, "manifest.json", `{"format":1}`) }
	for name, entries := range map[string]func(*tar.Writer){
		"dotdot":   func(tw *tar.Writer) { manifest(tw); file(tw, "data/../../escape", "x") },
		"absolute": func(tw *tar.Writer) { manifest(tw); file(tw, "data//etc/passwd", "x") },
		"symlink": func(tw *tar.Writer) {
			manifest(tw)
			tw.WriteHeader(&tar.Header{Typeflag: tar.TypeSymlink, Name: "data/link", Linkname: "/etc"})
		},
		"no-manifest":  func(tw *tar.Writer) { file(tw, "data/a", "x") },
		"unknown-vol":  func(tw *tar.Writer) { manifest(tw); file(tw, "volume/nope/a", "x") },
		"nested-db":    func(tw *tar.Writer) { manifest(tw); file(tw, "db/sub/x.db", "x") },
		"wrong-format": func(tw *tar.Writer) { file(tw, "manifest.json", `{"format":99}`) },
	} {
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			cfg := backupCfg(t, filepath.Join(root, "data"), filepath.Join(root, "ext"))
			if err := restoreFrom(ctx, cfg, mk(entries), false, &bytes.Buffer{}); err == nil {
				t.Fatal("malicious archive accepted")
			}
			if _, err := os.Stat(filepath.Join(root, "escape")); err == nil {
				t.Fatal("file escaped the target directory")
			}
		})
	}
}
