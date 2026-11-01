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
	cfgFile := filepath.Join(t.TempDir(), "c.yaml")
	os.WriteFile(cfgFile, []byte("term:\n  shell: /nonexistent/shell\n"), 0o600)
	if err := run([]string{"-config", cfgFile}); err == nil {
		t.Fatal("expected shell error")
	}
}

func TestRunStartsAndStopsOnSignal(t *testing.T) {
	dir, _ := os.MkdirTemp("", "termsvc")
	t.Cleanup(func() { os.RemoveAll(dir) })
	cfgFile := filepath.Join(dir, "c.yaml")
	os.WriteFile(cfgFile, []byte("term:\n  shell: /bin/sh\n"), 0o600)
	t.Setenv(common.EnvDataDir, dir)
	t.Setenv(common.EnvLogLevel, "error")
	done := make(chan error, 1)
	go func() { done <- run([]string{"-config", cfgFile}) }()
	sock := filepath.Join(dir, "run", "term.sock")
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
