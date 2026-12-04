package svcmgr

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func policyManager(t *testing.T, file string) *Manager {
	t.Helper()
	d := newFakeDriver()
	m, err := New([]*Manifest{spec("a").manifest(t), spec("b").manifest(t)}, Options{
		Drivers: map[string]Driver{RuntimeProcess: d}, Health: d.health, PolicyFile: file,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(m.Close)
	return m
}

func TestSetPolicyIsPersistedAcrossRestart(t *testing.T) {
	file := filepath.Join(t.TempDir(), "svcmgr", "policy.json")
	m := policyManager(t, file)
	if _, err := m.SetPolicy("a", StartManual, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := m.SetPolicy("b", "", 90*time.Second); err != nil {
		t.Fatal(err)
	}
	fi, err := os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	if fi.Mode().Perm() != 0o600 {
		t.Fatalf("policy file mode %v", fi.Mode().Perm())
	}

	m2 := policyManager(t, file)
	a, _ := m2.Get("a")
	b, _ := m2.Get("b")
	if a.StartMode != StartManual || a.IdleTimeout != time.Hour {
		t.Fatalf("a: %+v", a)
	}
	if b.StartMode != StartOnDemand || b.IdleTimeout != 90*time.Second {
		t.Fatalf("b: %+v", b)
	}
}

func TestInvalidPolicyFileEntriesAreIgnored(t *testing.T) {
	file := filepath.Join(t.TempDir(), "policy.json")
	if err := os.WriteFile(file, []byte(`{"a":{"start_mode":"privileged","idle_timeout":"-5s"},"ghost":{"start_mode":"always"},"b":{"idle_timeout":"2m"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	m := policyManager(t, file)
	a, _ := m.Get("a")
	b, _ := m.Get("b")
	if a.StartMode != StartOnDemand || a.IdleTimeout != time.Hour || b.IdleTimeout != 2*time.Minute {
		t.Fatalf("a=%+v b=%+v", a, b)
	}

	if err := os.WriteFile(file, []byte("not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	policyManager(t, file) // 壞掉的檔案不能讓 manager 無法啟動
}
