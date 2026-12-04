package main

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"

	"webos/internal/common"
)

func TestRunErrors(t *testing.T) {
	if err := run([]string{"-bogus"}); err == nil {
		t.Fatal("expected flag error")
	}
	if err := run([]string{"-config", "/nonexistent/x.yaml"}); err == nil {
		t.Fatal("expected config error")
	}
}

func TestDiskSpecs(t *testing.T) {
	cfg, err := common.LoadConfigWithEnv("", func(k string) (string, bool) {
		if k == common.EnvDataDir {
			return "/srv/webos", true
		}
		return "", false
	})
	if err != nil {
		t.Fatal(err)
	}
	d := diskSpecs(cfg)
	if len(d) != 4 || d[0].Name != "data" || d[0].Dir != "/srv/webos" || d[1].Name != "user" || d[2].Name != "shared" || d[3].Name != common.KicadVolume {
		t.Fatalf("%+v", d)
	}
}

func TestRunStartsAndStopsOnSignal(t *testing.T) {
	dir, _ := os.MkdirTemp("", "syssvc")
	t.Cleanup(func() { os.RemoveAll(dir) })
	t.Setenv(common.EnvDataDir, dir)
	t.Setenv(common.EnvLogLevel, "error")
	done := make(chan error, 1)
	go func() { done <- run(nil) }()
	sock := filepath.Join(dir, "run", "sys.sock")
	deadline := time.Now().Add(5 * time.Second)
	for {
		if fi, err := os.Stat(sock); err == nil {
			if fi.Mode().Perm() != 0o600 {
				t.Fatalf("socket mode %v", fi.Mode().Perm())
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("socket not created")
		}
		time.Sleep(20 * time.Millisecond)
	}
	if err := syscall.Kill(os.Getpid(), syscall.SIGINT); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("did not stop")
	}
}
