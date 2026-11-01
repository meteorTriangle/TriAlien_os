package common

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"strings"
	"testing"
)

func TestParseLogLevel(t *testing.T) {
	cases := map[string]slog.Level{
		"debug": slog.LevelDebug, "INFO": slog.LevelInfo,
		"warn": slog.LevelWarn, "warning": slog.LevelWarn, "error": slog.LevelError,
	}
	for in, want := range cases {
		got, err := ParseLogLevel(in)
		if err != nil || got != want {
			t.Errorf("ParseLogLevel(%q) = %v, %v; want %v", in, got, err, want)
		}
	}
	if _, err := ParseLogLevel("trace"); err == nil {
		t.Error("expected error for unknown level")
	}
}

func TestNewLoggerJSONAddsRequestID(t *testing.T) {
	var buf bytes.Buffer
	logger, err := NewLogger(LogConfig{Level: "info", Format: "json"}, &buf)
	if err != nil {
		t.Fatal(err)
	}
	ctx := WithRequestID(context.Background(), "abc123")
	logger.With("svc", "test").WithGroup("g").InfoContext(ctx, "hello", "k", "v")

	var rec map[string]any
	if err := json.Unmarshal(buf.Bytes(), &rec); err != nil {
		t.Fatalf("not JSON: %v (%s)", err, buf.String())
	}
	if rec["msg"] != "hello" || rec["svc"] != "test" {
		t.Fatalf("unexpected record: %v", rec)
	}
	// WithGroup 之後新增的屬性都在群組內，包含 request_id。
	g, _ := rec["g"].(map[string]any)
	if g["request_id"] != "abc123" || g["k"] != "v" {
		t.Fatalf("missing request_id/k in group: %v", rec)
	}
}

func TestNewLoggerWithoutRequestID(t *testing.T) {
	var buf bytes.Buffer
	logger, _ := NewLogger(LogConfig{Level: "info", Format: "json"}, &buf)
	logger.Info("no ctx")
	if strings.Contains(buf.String(), "request_id") {
		t.Fatalf("unexpected request_id: %s", buf.String())
	}
}

func TestNewLoggerTextAndLevelFilter(t *testing.T) {
	var buf bytes.Buffer
	logger, err := NewLogger(LogConfig{Level: "warn", Format: "text"}, &buf)
	if err != nil {
		t.Fatal(err)
	}
	logger.Info("dropped")
	logger.Warn("kept")
	out := buf.String()
	if strings.Contains(out, "dropped") || !strings.Contains(out, "msg=kept") {
		t.Fatalf("unexpected output: %q", out)
	}
}

func TestNewLoggerErrors(t *testing.T) {
	if _, err := NewLogger(LogConfig{Level: "bad", Format: "json"}, &bytes.Buffer{}); err == nil {
		t.Error("expected level error")
	}
	if _, err := NewLogger(LogConfig{Level: "info", Format: "xml"}, &bytes.Buffer{}); err == nil {
		t.Error("expected format error")
	}
}
