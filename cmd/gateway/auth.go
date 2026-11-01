package main

import (
	"context"
	"errors"
	"math"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"time"

	"webos/internal/auth"
	"webos/internal/common"
)

const sessionCookie = "webos_session"

type ctxKey int

const sessionKey ctxKey = iota

// session 是已驗證請求的身分資訊。
type session struct {
	principal common.Principal
	token     string
	expires   time.Time
}

func sessionFrom(ctx context.Context) (session, bool) {
	s, ok := ctx.Value(sessionKey).(session)
	return s, ok
}

func principalFrom(ctx context.Context) common.Principal {
	s, _ := sessionFrom(ctx)
	return s.principal
}

// requireSession 驗證 Session cookie；失敗一律 401。
func (g *gateway) requireSession(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie(sessionCookie)
		if err != nil {
			writeError(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		p, exp, err := g.auth.Validate(r.Context(), c.Value)
		if errors.Is(err, auth.ErrUnauthenticated) {
			writeError(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		if err != nil {
			g.internalError(w, r, "validate session", err)
			return
		}
		ctx := context.WithValue(r.Context(), sessionKey, session{principal: p, token: c.Value, expires: exp})
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// requireCSRFHeader 要求會改變狀態的請求帶有自訂標頭。跨站表單無法設定自訂標頭，
// 而跨站 fetch 帶自訂標頭需要 CORS 預檢（Gateway 不回應 CORS），因此可防 CSRF。
// 與 SameSite=Strict cookie 互為縱深防禦。
func requireCSRFHeader(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
		default:
			if r.Header.Get(requestedWithHeader) != requestedWithValue {
				writeError(w, http.StatusForbidden, "missing "+requestedWithHeader+" header")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// requireAdmin 限定 admin 群組。
func (g *gateway) requireAdmin(next http.HandlerFunc) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !principalFrom(r.Context()).IsAdmin() {
			writeError(w, http.StatusForbidden, "forbidden")
			return
		}
		next(w, r)
	})
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// trustedProxy 回報 addr 是否為受信任的代理：loopback，或 trust_proxy_cidrs 內的網段。
func (g *gateway) trustedProxy(addr netip.Addr) bool {
	addr = addr.Unmap()
	if addr.IsLoopback() {
		return true
	}
	cidrs, _ := common.ParseTrustedProxies(g.cfg.Gateway.TrustProxyCIDRs)
	for _, p := range cidrs {
		if p.Contains(addr) {
			return true
		}
	}
	return false
}

// fromTrustedProxy 只在啟用 trust_proxy 且「直接連線的對端」是受信任的代理時為 true（遠端無法偽造來源位址）。
func (g *gateway) fromTrustedProxy(r *http.Request) bool {
	if !g.cfg.Gateway.TrustProxy {
		return false
	}
	ip, err := netip.ParseAddr(clientIP(r))
	return err == nil && g.trustedProxy(ip)
}

// requestIP 回傳來源 IP；經信任的代理時依序採用 CF-Connecting-IP、X-Forwarded-For
// （由右往左略過受信任的代理，取第一個不受信任的位址；左側的值可被用戶端偽造，不採用）。
func (g *gateway) requestIP(r *http.Request) string {
	if g.fromTrustedProxy(r) {
		if ip, err := netip.ParseAddr(strings.TrimSpace(r.Header.Get("CF-Connecting-IP"))); err == nil {
			return ip.String()
		}
		parts := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
		for i := len(parts) - 1; i >= 0; i-- {
			ip, err := netip.ParseAddr(strings.TrimSpace(parts[i]))
			if err != nil {
				break
			}
			if !g.trustedProxy(ip) {
				return ip.Unmap().String()
			}
		}
	}
	return clientIP(r)
}

// cookieSecure 在設定強制，或經信任的代理以 HTTPS 進來時為 true。
func (g *gateway) cookieSecure(r *http.Request) bool {
	return g.cfg.Auth.CookieSecure || r.TLS != nil ||
		(g.fromTrustedProxy(r) && strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https"))
}

// logUser 只在帳號名稱格式合法時記錄它（使用者可能把密碼誤填在帳號欄）。
func logUser(u string) string {
	if common.ValidUserID(u) {
		return u
	}
	return "(invalid)"
}

type meResponse struct {
	UserID    string    `json:"user_id"`
	Groups    []string  `json:"groups"`
	IsAdmin   bool      `json:"is_admin"`
	ExpiresAt time.Time `json:"expires_at"`
}

func newMe(p common.Principal, exp time.Time) meResponse {
	return meResponse{UserID: p.UserID, Groups: p.Groups, IsAdmin: p.IsAdmin(), ExpiresAt: exp}
}

func (g *gateway) handleLogin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}
	ip := g.requestIP(r)
	sess, err := g.auth.Login(r.Context(), req.Username, req.Password, ip)
	var te *auth.ThrottledError
	switch {
	case errors.As(err, &te):
		g.logger.WarnContext(r.Context(), "login throttled", "user", logUser(req.Username), "ip", ip)
		w.Header().Set("Retry-After", strconv.Itoa(int(math.Ceil(te.RetryAfter.Seconds()))))
		writeError(w, http.StatusTooManyRequests, "too many failed attempts")
		return
	case errors.Is(err, auth.ErrInvalidCredentials):
		g.logger.WarnContext(r.Context(), "login failed", "user", logUser(req.Username), "ip", ip)
		writeError(w, http.StatusUnauthorized, "invalid username or password")
		return
	case err != nil:
		g.internalError(w, r, "login", err)
		return
	}
	g.logger.InfoContext(r.Context(), "login", "user", sess.Principal.UserID, "ip", ip)
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: sess.Token, Path: "/",
		Expires: sess.ExpiresAt, HttpOnly: true, SameSite: http.SameSiteStrictMode,
		Secure: g.cookieSecure(r),
	})
	writeJSON(w, http.StatusOK, newMe(sess.Principal, sess.ExpiresAt))
}

func (g *gateway) handleLogout(w http.ResponseWriter, r *http.Request) {
	s, _ := sessionFrom(r.Context())
	if err := g.auth.Logout(r.Context(), s.token); err != nil {
		g.internalError(w, r, "logout", err)
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: "", Path: "/", MaxAge: -1,
		HttpOnly: true, SameSite: http.SameSiteStrictMode, Secure: g.cookieSecure(r),
	})
	w.WriteHeader(http.StatusNoContent)
}

func (g *gateway) handleMe(w http.ResponseWriter, r *http.Request) {
	s, _ := sessionFrom(r.Context())
	writeJSON(w, http.StatusOK, newMe(s.principal, s.expires))
}

func (g *gateway) handleListUsers(w http.ResponseWriter, r *http.Request) {
	users, err := g.auth.ListUsers(r.Context())
	if err != nil {
		g.internalError(w, r, "list users", err)
		return
	}
	if users == nil {
		users = []auth.User{}
	}
	writeJSON(w, http.StatusOK, users)
}

func (g *gateway) handleCreateUser(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username string   `json:"username"`
		Password string   `json:"password"`
		Groups   []string `json:"groups"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}
	err := g.auth.CreateUser(r.Context(), req.Username, req.Password, req.Groups)
	switch {
	case errors.Is(err, auth.ErrInvalidInput):
		writeError(w, http.StatusBadRequest, "invalid username, password (min 8 bytes) or group")
	case errors.Is(err, auth.ErrUserExists):
		writeError(w, http.StatusConflict, "user already exists")
	case err != nil:
		g.internalError(w, r, "create user", err)
	default:
		g.logger.InfoContext(r.Context(), "user created", "user", req.Username, "by", principalFrom(r.Context()).UserID)
		writeJSON(w, http.StatusCreated, map[string]string{"id": req.Username})
	}
}

func (g *gateway) handleDeleteUser(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if strings.EqualFold(id, principalFrom(r.Context()).UserID) {
		writeError(w, http.StatusBadRequest, "cannot delete yourself")
		return
	}
	err := g.auth.DeleteUser(r.Context(), id)
	switch {
	case errors.Is(err, auth.ErrUserNotFound):
		writeError(w, http.StatusNotFound, "user not found")
	case err != nil:
		g.internalError(w, r, "delete user", err)
	default:
		g.logger.InfoContext(r.Context(), "user deleted", "user", id, "by", principalFrom(r.Context()).UserID)
		g.gitSyncOwnerRemoved(r, id) // 暫停其 Git 同步並刪除憑證（盡力而為）
		w.WriteHeader(http.StatusNoContent)
	}
}

func (g *gateway) handleRevokeUser(w http.ResponseWriter, r *http.Request) {
	n, err := g.auth.RevokeUser(r.Context(), r.PathValue("id"))
	if err != nil {
		g.internalError(w, r, "revoke sessions", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"revoked": n})
}
