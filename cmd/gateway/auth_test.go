package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestLoginMeLogout(t *testing.T) {
	srv := httptest.NewServer(newTestGateway(t).handler())
	defer srv.Close()
	c := newClient(t, srv)

	resp := c.do(http.MethodPost, "/api/auth/login", map[string]string{"username": "alice", "password": "password-alice"})
	expectStatus(t, resp, http.StatusOK)
	var cookie *http.Cookie
	for _, ck := range resp.Cookies() {
		if ck.Name == sessionCookie {
			cookie = ck
		}
	}
	if cookie == nil || !cookie.HttpOnly || cookie.SameSite != http.SameSiteStrictMode || cookie.Path != "/" {
		t.Fatalf("cookie = %+v", cookie)
	}
	me := decode[meResponse](t, c.do(http.MethodGet, "/api/auth/me", nil))
	if me.UserID != "alice" || me.IsAdmin || len(me.Groups) != 1 || me.ExpiresAt.Before(time.Now()) {
		t.Fatalf("me = %+v", me)
	}

	expectStatus(t, c.do(http.MethodPost, "/api/auth/logout", nil), http.StatusNoContent)
	expectStatus(t, c.do(http.MethodGet, "/api/auth/me", nil), http.StatusUnauthorized)

	// 舊 token 重放也無效（已撤銷）。
	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/auth/me", nil)
	req.AddCookie(&http.Cookie{Name: sessionCookie, Value: cookie.Value})
	r2, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	r2.Body.Close()
	expectStatus(t, r2, http.StatusUnauthorized)
}

func TestLoginErrors(t *testing.T) {
	srv := httptest.NewServer(newTestGateway(t).handler())
	defer srv.Close()
	c := newClient(t, srv)

	expectStatus(t, c.do(http.MethodPost, "/api/auth/login", map[string]string{"username": "alice", "password": "wrong-pass"}), http.StatusUnauthorized)
	expectStatus(t, c.do(http.MethodPost, "/api/auth/login", []byte("{")), http.StatusBadRequest)
	expectStatus(t, c.do(http.MethodPost, "/api/auth/login", map[string]any{"username": "alice", "extra": 1}), http.StatusBadRequest)
	expectStatus(t, c.do(http.MethodPost, "/api/auth/login", strings.NewReader(`{"username":"`+strings.Repeat("a", 100<<10)+`"}`)), http.StatusBadRequest)

	// 缺少 CSRF 標頭。
	req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/login", strings.NewReader(`{"username":"alice","password":"password-alice"}`))
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	expectStatus(t, resp, http.StatusForbidden)
}

// 無 Session 一律 401（包含不存在的 API 路徑，避免探測）。
func TestNoSessionAlways401(t *testing.T) {
	srv := httptest.NewServer(newTestGateway(t).handler())
	defer srv.Close()
	paths := []struct{ method, path string }{
		{"GET", "/api/auth/me"}, {"POST", "/api/auth/logout"},
		{"GET", "/api/admin/users"}, {"POST", "/api/admin/users"},
		{"DELETE", "/api/admin/users/alice"}, {"POST", "/api/admin/users/alice/revoke"},
		{"GET", "/api/fs/list"}, {"GET", "/api/does-not-exist"}, {"PUT", "/api/x"},
	}
	for _, p := range paths {
		for _, tok := range []string{"", "forged-token", strings.Repeat("x", 500)} {
			req, _ := http.NewRequest(p.method, srv.URL+p.path, nil)
			req.Header.Set(requestedWithHeader, requestedWithValue)
			if tok != "" {
				req.AddCookie(&http.Cookie{Name: sessionCookie, Value: tok})
			}
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			resp.Body.Close()
			if resp.StatusCode != http.StatusUnauthorized {
				t.Errorf("%s %s (token %q): %d", p.method, p.path, tok[:min(len(tok), 10)], resp.StatusCode)
			}
		}
	}
}

func TestCSRFHeaderRequiredWithSession(t *testing.T) {
	srv := httptest.NewServer(newTestGateway(t).handler())
	defer srv.Close()
	c := newClient(t, srv)
	c.login("alice")

	req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/logout", nil)
	resp, err := c.c.Do(req) // 有 cookie 但沒有 X-Requested-With
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	expectStatus(t, resp, http.StatusForbidden)
	expectStatus(t, c.do(http.MethodGet, "/api/auth/me", nil), http.StatusOK) // 仍登入中
	expectStatus(t, c.do(http.MethodGet, "/api/unknown", nil), http.StatusNotFound)
}

func TestBruteForceLoginRateLimited(t *testing.T) {
	g := newTestGateway(t)
	srv := httptest.NewServer(g.handler())
	defer srv.Close()
	c := newClient(t, srv)

	for i := 0; i < g.cfg.Auth.MaxFailures; i++ {
		expectStatus(t, c.do(http.MethodPost, "/api/auth/login", map[string]string{"username": "alice", "password": "guess-" + string(rune('a'+i))}), http.StatusUnauthorized)
	}
	resp := c.do(http.MethodPost, "/api/auth/login", map[string]string{"username": "alice", "password": "password-alice"})
	expectStatus(t, resp, http.StatusTooManyRequests)
	if resp.Header.Get("Retry-After") != "1" {
		t.Fatalf("Retry-After = %q", resp.Header.Get("Retry-After"))
	}
}

func TestAdminUserManagement(t *testing.T) {
	srv := httptest.NewServer(newTestGateway(t).handler())
	defer srv.Close()
	admin := newClient(t, srv)
	admin.login("root")
	alice := newClient(t, srv)
	alice.login("alice")

	// 一般使用者不可使用管理 API。
	expectStatus(t, alice.do(http.MethodGet, "/api/admin/users", nil), http.StatusForbidden)
	expectStatus(t, alice.do(http.MethodPost, "/api/admin/users", map[string]any{"username": "x", "password": "password-x"}), http.StatusForbidden)
	expectStatus(t, alice.do(http.MethodDelete, "/api/admin/users/root", nil), http.StatusForbidden)

	expectStatus(t, admin.do(http.MethodPost, "/api/admin/users", map[string]any{"username": "bob", "password": "password-bob"}), http.StatusCreated)
	expectStatus(t, admin.do(http.MethodPost, "/api/admin/users", map[string]any{"username": "bob", "password": "password-bob"}), http.StatusConflict)
	expectStatus(t, admin.do(http.MethodPost, "/api/admin/users", map[string]any{"username": "../x", "password": "password-bob"}), http.StatusBadRequest)
	expectStatus(t, admin.do(http.MethodPost, "/api/admin/users", []byte("nope")), http.StatusBadRequest)

	users := decode[[]map[string]any](t, admin.do(http.MethodGet, "/api/admin/users", nil))
	if len(users) != 3 {
		t.Fatalf("users = %+v", users)
	}
	for _, u := range users {
		if _, ok := u["password_hash"]; ok {
			t.Fatal("password hash exposed")
		}
	}

	// 撤銷 alice 的 Session。
	rev := decode[map[string]int64](t, admin.do(http.MethodPost, "/api/admin/users/alice/revoke", nil))
	if rev["revoked"] != 1 {
		t.Fatalf("revoked = %v", rev)
	}
	expectStatus(t, alice.do(http.MethodGet, "/api/auth/me", nil), http.StatusUnauthorized)

	expectStatus(t, admin.do(http.MethodDelete, "/api/admin/users/root", nil), http.StatusBadRequest)
	expectStatus(t, admin.do(http.MethodDelete, "/api/admin/users/ROOT", nil), http.StatusBadRequest)
	expectStatus(t, admin.do(http.MethodDelete, "/api/admin/users/bob", nil), http.StatusNoContent)
	expectStatus(t, admin.do(http.MethodDelete, "/api/admin/users/bob", nil), http.StatusNotFound)
}

func TestLogUserAndClientIP(t *testing.T) {
	if logUser("alice") != "alice" || logUser("p@ss word!") != "(invalid)" {
		t.Fatal("logUser wrong")
	}
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.RemoteAddr = "10.1.2.3:4567"
	if clientIP(r) != "10.1.2.3" {
		t.Fatal(clientIP(r))
	}
	r.RemoteAddr = "garbage"
	if clientIP(r) != "garbage" {
		t.Fatal(clientIP(r))
	}
}

func TestTrustedProxyHeaders(t *testing.T) {
	g := &gateway{}
	mk := func(remote string) *http.Request {
		r := httptest.NewRequest(http.MethodGet, "/", nil)
		r.RemoteAddr = remote
		r.Header.Set("CF-Connecting-IP", "203.0.113.9")
		r.Header.Set("X-Forwarded-Proto", "https")
		return r
	}

	// 未啟用 trust_proxy：標頭一律忽略。
	if g.requestIP(mk("127.0.0.1:1")) != "127.0.0.1" || g.cookieSecure(mk("127.0.0.1:1")) {
		t.Fatal("headers trusted while trust_proxy is off")
	}

	g.cfg.Gateway.TrustProxy = true
	if g.requestIP(mk("127.0.0.1:1")) != "203.0.113.9" || !g.cookieSecure(mk("127.0.0.1:1")) {
		t.Fatal("loopback proxy headers not used")
	}
	// 非 loopback 來源無法用偽造標頭換 IP 或 Secure 旗標。
	if g.requestIP(mk("10.0.0.5:1")) != "10.0.0.5" || g.cookieSecure(mk("10.0.0.5:1")) {
		t.Fatal("remote client spoofed proxy headers")
	}
	// 標頭格式不合法時退回連線位址。
	r := mk("127.0.0.1:1")
	r.Header.Set("CF-Connecting-IP", "not-an-ip")
	if g.requestIP(r) != "127.0.0.1" {
		t.Fatal(g.requestIP(r))
	}
	// 強制設定優先。
	g.cfg.Gateway.TrustProxy = false
	g.cfg.Auth.CookieSecure = true
	if !g.cookieSecure(mk("10.0.0.5:1")) {
		t.Fatal("cookie_secure ignored")
	}
}

func TestTrustedProxyCIDRsAndForwardedFor(t *testing.T) {
	g := &gateway{}
	g.cfg.Gateway.TrustProxy = true
	g.cfg.Gateway.TrustProxyCIDRs = []string{"172.18.0.0/16", "10.9.9.9"}
	mk := func(remote, xff string) *http.Request {
		r := httptest.NewRequest(http.MethodGet, "/", nil)
		r.RemoteAddr = remote
		if xff != "" {
			r.Header.Set("X-Forwarded-For", xff)
		}
		r.Header.Set("X-Forwarded-Proto", "https")
		return r
	}
	// 受信任網段內的代理：採用 X-Forwarded-For，且 Secure 旗標生效。
	if got := g.requestIP(mk("172.18.0.3:5", "198.51.100.7")); got != "198.51.100.7" {
		t.Fatal(got)
	}
	if !g.cookieSecure(mk("172.18.0.3:5", "")) || !g.cookieSecure(mk("10.9.9.9:5", "")) {
		t.Fatal("proxy in trusted CIDR not honoured")
	}
	// 多層代理：由右往左略過受信任位址；最左側可被偽造的值不被採用。
	if got := g.requestIP(mk("172.18.0.3:5", "1.2.3.4, 198.51.100.7, 172.18.0.9")); got != "198.51.100.7" {
		t.Fatal(got)
	}
	// 網段外的來源不能偽造；格式錯誤退回連線位址。
	if got := g.requestIP(mk("172.19.0.3:5", "198.51.100.7")); got != "172.19.0.3" || g.cookieSecure(mk("172.19.0.3:5", "")) {
		t.Fatal(got)
	}
	if got := g.requestIP(mk("172.18.0.3:5", "garbage")); got != "172.18.0.3" {
		t.Fatal(got)
	}
	// 沒有啟用 trust_proxy 時一律忽略。
	g.cfg.Gateway.TrustProxy = false
	if got := g.requestIP(mk("172.18.0.3:5", "198.51.100.7")); got != "172.18.0.3" {
		t.Fatal(got)
	}
}
