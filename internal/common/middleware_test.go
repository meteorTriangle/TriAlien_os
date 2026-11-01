package common

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRequestIDMiddlewareGenerates(t *testing.T) {
	var ctxID string
	h := RequestIDMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctxID, _ = RequestIDFromContext(r.Context())
	}))
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/", nil))

	got := rr.Header().Get(RequestIDHeader)
	if len(got) != 32 || got != ctxID {
		t.Fatalf("header %q, ctx %q", got, ctxID)
	}
}

func TestRequestIDMiddlewareKeepsValidIncoming(t *testing.T) {
	var ctxID string
	h := RequestIDMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctxID, _ = RequestIDFromContext(r.Context())
	}))
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Header.Set(RequestIDHeader, "client-id_1")
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, req)
	if ctxID != "client-id_1" || rr.Header().Get(RequestIDHeader) != "client-id_1" {
		t.Fatalf("ctx %q header %q", ctxID, rr.Header().Get(RequestIDHeader))
	}
}

func TestRequestIDMiddlewareReplacesMaliciousIncoming(t *testing.T) {
	var ctxID string
	h := RequestIDMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctxID, _ = RequestIDFromContext(r.Context())
	}))
	for _, bad := range []string{"x\" injected=\"1", strings.Repeat("a", 500), "a b"} {
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.Header.Set(RequestIDHeader, bad)
		h.ServeHTTP(httptest.NewRecorder(), req)
		if ctxID == bad || !ValidRequestID(ctxID) {
			t.Fatalf("malicious id %q not replaced (got %q)", bad, ctxID)
		}
	}
}

func TestAccessLogMiddleware(t *testing.T) {
	var buf bytes.Buffer
	logger, _ := NewLogger(LogConfig{Level: "info", Format: "json"}, &buf)
	inner := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusTeapot)
		w.WriteHeader(http.StatusOK) // 第二次呼叫應被忽略
		_, _ = w.Write([]byte("hello"))
	})
	h := RequestIDMiddleware(AccessLogMiddleware(logger)(inner))

	req := httptest.NewRequest(http.MethodPost, "/path?token=SECRET", nil)
	req.Header.Set(RequestIDHeader, "rid1")
	h.ServeHTTP(httptest.NewRecorder(), req)

	if strings.Contains(buf.String(), "SECRET") {
		t.Fatalf("query string leaked into log: %s", buf.String())
	}
	var rec map[string]any
	if err := json.Unmarshal(buf.Bytes(), &rec); err != nil {
		t.Fatalf("not JSON: %v", err)
	}
	if rec["method"] != "POST" || rec["path"] != "/path" || rec["status"] != float64(418) ||
		rec["bytes"] != float64(5) || rec["request_id"] != "rid1" {
		t.Fatalf("unexpected log record: %v", rec)
	}
}

func TestAccessLogDefaultStatus(t *testing.T) {
	var buf bytes.Buffer
	logger, _ := NewLogger(LogConfig{Level: "info", Format: "json"}, &buf)
	h := AccessLogMiddleware(logger)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil))
	if !strings.Contains(buf.String(), `"status":200`) {
		t.Fatalf("expected status 200: %s", buf.String())
	}
}

func TestStatusRecorderUnwrap(t *testing.T) {
	rr := httptest.NewRecorder()
	rec := &statusRecorder{ResponseWriter: rr}
	if rec.Unwrap() != rr {
		t.Fatal("Unwrap returned wrong writer")
	}
	if err := http.NewResponseController(rec).Flush(); err != nil {
		t.Fatalf("Flush through Unwrap failed: %v", err)
	}
}
