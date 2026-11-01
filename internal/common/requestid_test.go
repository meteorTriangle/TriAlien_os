package common

import (
	"context"
	"strings"
	"testing"
)

func TestNewRequestIDFormatAndUniqueness(t *testing.T) {
	seen := make(map[string]bool)
	for i := 0; i < 1000; i++ {
		id := NewRequestID()
		if len(id) != 32 || !ValidRequestID(id) {
			t.Fatalf("bad id %q", id)
		}
		if seen[id] {
			t.Fatalf("duplicate id %q", id)
		}
		seen[id] = true
	}
}

func TestValidRequestID(t *testing.T) {
	good := []string{"a", "abc-123_DEF.x", strings.Repeat("a", 64)}
	bad := []string{
		"", strings.Repeat("a", 65),
		"has space", "line\nbreak", "cr\rlf", `quote"`, "semi;colon", "中文", "a=b",
	}
	for _, id := range good {
		if !ValidRequestID(id) {
			t.Errorf("expected valid: %q", id)
		}
	}
	for _, id := range bad {
		if ValidRequestID(id) {
			t.Errorf("expected invalid: %q", id)
		}
	}
}

func TestRequestIDContext(t *testing.T) {
	if _, ok := RequestIDFromContext(context.Background()); ok {
		t.Fatal("empty context should have no id")
	}
	if _, ok := RequestIDFromContext(WithRequestID(context.Background(), "")); ok {
		t.Fatal("empty id should be reported as missing")
	}
	id, ok := RequestIDFromContext(WithRequestID(context.Background(), "x1"))
	if !ok || id != "x1" {
		t.Fatalf("got %q, %v", id, ok)
	}
}
