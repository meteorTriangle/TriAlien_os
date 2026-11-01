package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func staticGateway(t *testing.T, webDir string) http.Handler {
	t.Helper()
	g := newTestGateway(t)
	g.cfg.Gateway.WebDir = webDir
	return g.handler()
}

func get(t *testing.T, h http.Handler, target string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, target, nil))
	return rec
}

func TestStaticServing(t *testing.T) {
	web := t.TempDir()
	os.MkdirAll(filepath.Join(web, "assets"), 0o755)
	os.MkdirAll(filepath.Join(web, "apps", "about"), 0o755)
	os.MkdirAll(filepath.Join(web, "empty"), 0o755)
	os.WriteFile(filepath.Join(web, "index.html"), []byte("<html>shell</html>"), 0o644)
	os.WriteFile(filepath.Join(web, "apps", "about", "index.html"), []byte("<html>about</html>"), 0o644)
	os.WriteFile(filepath.Join(web, "assets", "app-abc.js"), []byte("console.log(1)"), 0o644)
	os.WriteFile(filepath.Join(web, ".env"), []byte("SECRET=1"), 0o644)
	outside := filepath.Join(t.TempDir(), "secret.txt")
	os.WriteFile(outside, []byte("outside"), 0o644)
	os.Symlink(outside, filepath.Join(web, "link.txt"))
	h := staticGateway(t, web)

	rec := get(t, h, "/")
	if rec.Code != http.StatusOK || rec.Body.String() != "<html>shell</html>" {
		t.Fatalf("/ = %d %q", rec.Code, rec.Body.String())
	}
	if csp := rec.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "script-src 'self'") || !strings.Contains(csp, "frame-ancestors 'self'") || !strings.Contains(csp, "'wasm-unsafe-eval'") || strings.Contains(csp, "'unsafe-eval'") {
		t.Fatalf("csp = %q", csp)
	}
	if rec.Header().Get("Cache-Control") != "no-cache" || !strings.HasPrefix(rec.Header().Get("Content-Type"), "text/html") {
		t.Fatalf("headers = %v", rec.Header())
	}
	// 只有 KiCad 檢視器頁面放寬 style-src（KiCanvas 使用 inline style）；script-src 不變。
	if csp := cspFor("apps/kicad/index.html"); !strings.Contains(csp, "style-src 'self' 'unsafe-inline';") || !strings.Contains(csp, "script-src 'self' 'wasm-unsafe-eval';") {
		t.Fatalf("kicad csp = %q", csp)
	}
	if csp := cspFor("apps/files/index.html"); strings.Contains(csp, "unsafe-inline") || cspFor("index.html") != webCSP {
		t.Fatalf("other pages must keep the strict policy: %q", csp)
	}
	if rec := get(t, h, "/apps/about/"); rec.Body.String() != "<html>about</html>" {
		t.Fatalf("about = %d %q", rec.Code, rec.Body.String())
	}
	rec = get(t, h, "/assets/app-abc.js")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Header().Get("Cache-Control"), "immutable") || !strings.Contains(rec.Header().Get("Content-Type"), "javascript") {
		t.Fatalf("asset = %d %v", rec.Code, rec.Header())
	}
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("missing nosniff")
	}
	// 不列目錄、不提供隱藏檔、不跟隨逃出的符號連結、不允許穿越
	for _, p := range []string{"/empty/", "/assets/", "/.env", "/assets/../.env", "/link.txt", "/../" + filepath.Base(outside), "/%2e%2e/etc/passwd", "/missing"} {
		rec := get(t, h, p)
		// 含 .. 的路徑會先被 ServeMux 重新導向到清理後的路徑（之後同樣 404）
		if rec.Code != http.StatusNotFound && rec.Code != http.StatusTemporaryRedirect {
			t.Errorf("%s = %d %q", p, rec.Code, rec.Body.String())
		}
		if loc := rec.Header().Get("Location"); loc != "" {
			if rec2 := get(t, h, loc); rec2.Code != http.StatusNotFound {
				t.Errorf("%s -> %s = %d", p, loc, rec2.Code)
			}
		}
		if strings.Contains(rec.Body.String(), "SECRET") || strings.Contains(rec.Body.String(), "outside") {
			t.Errorf("%s leaked content", p)
		}
	}
	// API 與 WebSocket 路由不受影響
	if rec := get(t, h, "/api/fs/list"); rec.Code != http.StatusUnauthorized {
		t.Fatalf("api = %d", rec.Code)
	}
	if rec := get(t, h, "/healthz"); rec.Code != http.StatusOK {
		t.Fatalf("healthz = %d", rec.Code)
	}
	// Range 請求
	req := httptest.NewRequest(http.MethodGet, "/assets/app-abc.js", nil)
	req.Header.Set("Range", "bytes=0-6")
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, req)
	if b, _ := io.ReadAll(rr.Body); rr.Code != http.StatusPartialContent || string(b) != "console" {
		t.Fatalf("range = %d %q", rr.Code, b)
	}
	// 只允許 GET／HEAD
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodPost, "/index.html", nil))
	if rr.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST = %d", rr.Code)
	}
}

func TestStaticDisabledOrMissing(t *testing.T) {
	if rec := get(t, staticGateway(t, ""), "/"); rec.Code != http.StatusNotFound {
		t.Fatalf("disabled = %d", rec.Code)
	}
	if rec := get(t, staticGateway(t, filepath.Join(t.TempDir(), "nope")), "/"); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("missing = %d", rec.Code)
	}
}
