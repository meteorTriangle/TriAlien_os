package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestValidateListsRepoManifests(t *testing.T) {
	data := t.TempDir()
	t.Setenv("WEBOS_DATA_DIR", data)
	t.Setenv("WEBOS_SERVICES_DIR", "../../services")
	t.Setenv("WEBOS_BIN_DIR", t.TempDir())
	var out bytes.Buffer
	if err := runValidate(nil, &out); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"fs-service", "job-service", "sys-service", "term-service", "eda-service", "6 manifests OK"} {
		if !strings.Contains(out.String(), id) {
			t.Errorf("output lacks %q:\n%s", id, out.String())
		}
	}
}

func TestValidateRejectsManifestDirInsideVolume(t *testing.T) {
	data := t.TempDir()
	inside := filepath.Join(data, "home", "services") // 預設 user volume 的根目錄之內：使用者可寫
	if err := os.MkdirAll(filepath.Join(inside, "x"), 0o755); err != nil {
		t.Fatal(err)
	}
	body := "id: x\nruntime: process\nexec: ${BIN_DIR}/x\nsocket: ${SOCKET_DIR}/x.sock\n"
	if err := os.WriteFile(filepath.Join(inside, "x", "service.yaml"), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("WEBOS_DATA_DIR", data)
	t.Setenv("WEBOS_SERVICES_DIR", inside)
	t.Setenv("WEBOS_BIN_DIR", t.TempDir())
	err := runValidate(nil, &bytes.Buffer{})
	if err == nil || !strings.Contains(err.Error(), "VFS volume") {
		t.Fatalf("manifests inside a VFS volume must be refused, got %v", err)
	}
}

func TestValidateReportsBadManifest(t *testing.T) {
	services := t.TempDir()
	if err := os.MkdirAll(filepath.Join(services, "evil"), 0o755); err != nil {
		t.Fatal(err)
	}
	body := "id: evil\nruntime: process\nexec: /bin/sh\nsocket: ${SOCKET_DIR}/evil.sock\nprivileged: true\n"
	if err := os.WriteFile(filepath.Join(services, "evil", "service.yaml"), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("WEBOS_DATA_DIR", t.TempDir())
	t.Setenv("WEBOS_SERVICES_DIR", services)
	t.Setenv("WEBOS_BIN_DIR", t.TempDir())
	err := runValidate(nil, &bytes.Buffer{})
	if err == nil || !strings.Contains(err.Error(), "privileged") || !strings.Contains(err.Error(), "trusted bin directory") {
		t.Fatalf("want all problems reported, got %v", err)
	}
}
