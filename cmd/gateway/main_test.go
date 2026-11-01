package main

import (
	"bytes"
	"context"
	"errors"
	"slices"
	"strings"
	"testing"

	"webos/internal/auth"
	"webos/internal/common"
)

func TestRunUserAdd(t *testing.T) {
	dir := t.TempDir()
	t.Setenv(common.EnvDataDir, dir)
	var out bytes.Buffer
	if err := runUserAdd(context.Background(), []string{"-groups", "admin, users", "admin1"}, strings.NewReader("s3cret-pass\n"), &out); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), "admin1") || strings.Contains(out.String(), "s3cret") {
		t.Fatalf("output = %q", out.String())
	}

	cfg, _ := common.LoadConfig("")
	svc, err := auth.Open(context.Background(), authDBPath(cfg), cfg.Auth)
	if err != nil {
		t.Fatal(err)
	}
	defer svc.Close()
	sess, err := svc.Login(context.Background(), "admin1", "s3cret-pass", "ip")
	if err != nil || !sess.Principal.IsAdmin() {
		t.Fatalf("login = %+v, %v", sess, err)
	}

	cases := []struct {
		args  []string
		stdin string
	}{
		{nil, "password1\n"},
		{[]string{"a", "b"}, "password1\n"},
		{[]string{"-bogus"}, "password1\n"},
		{[]string{"bob"}, ""},
		{[]string{"bob"}, "short\n"},
		{[]string{"admin1"}, "password1\n"}, // 已存在
	}
	for _, c := range cases {
		if err := runUserAdd(context.Background(), c.args, strings.NewReader(c.stdin), &out); err == nil {
			t.Errorf("useradd %v: expected error", c.args)
		}
	}
}

type errReader struct{}

func (errReader) Read([]byte) (int, error) { return 0, errors.New("boom") }

func TestReadPassword(t *testing.T) {
	cases := map[string]string{
		"pw\n":        "pw",
		"pw\r\nmore":  "pw",
		"no-newline":  "no-newline",
		"with space ": "with space ",
	}
	for in, want := range cases {
		if got, err := readPassword(strings.NewReader(in)); err != nil || got != want {
			t.Errorf("readPassword(%q) = %q, %v", in, got, err)
		}
	}
	if _, err := readPassword(strings.NewReader("\n")); err == nil {
		t.Error("empty password accepted")
	}
	if _, err := readPassword(errReader{}); err == nil {
		t.Error("read error ignored")
	}
}

func TestSplitList(t *testing.T) {
	if got := splitList(" a, b,,c "); !slices.Equal(got, []string{"a", "b", "c"}) {
		t.Fatalf("got %q", got)
	}
	if splitList("") != nil {
		t.Fatal("expected nil")
	}
}

func TestRunErrors(t *testing.T) {
	if err := run([]string{"-bogus"}); err == nil {
		t.Fatal("expected flag error")
	}
	if err := run([]string{"-config", "/nonexistent/x.yaml"}); err == nil {
		t.Fatal("expected config error")
	}
	t.Setenv(common.EnvDataDir, t.TempDir())
	t.Setenv(common.EnvGatewayListen, "256.0.0.1:1")
	if err := run(nil); err == nil {
		t.Fatal("expected listen error")
	}
}
