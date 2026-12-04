package main

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"time"

	"webos/internal/auth"
	"webos/internal/common"
	"webos/internal/eventbus"
	fsv1 "webos/internal/pb/webos/fs/v1"
	jobv1 "webos/internal/pb/webos/job/v1"
	smv1 "webos/internal/pb/webos/servicemanager/v1"
	sysv1 "webos/internal/pb/webos/sys/v1"
	termv1 "webos/internal/pb/webos/term/v1"
	"webos/internal/registry"
	"webos/internal/svcmgr"
	"webos/internal/vfs"
)

const (
	maxJSONBody         = 64 << 10
	sessionPurgeEvery   = 10 * time.Minute
	readHeaderTimeout   = 10 * time.Second
	idleTimeout         = 120 * time.Second
	maxHeaderBytes      = 1 << 20
	requestedWithHeader = "X-Requested-With"
	requestedWithValue  = "webos"
)

// gateway 持有 Gateway 的所有依賴。
type gateway struct {
	cfg    common.Config
	logger *slog.Logger
	auth   *auth.Service
	vfs    *vfs.VFS               // 上傳／下載直接串流
	bus    *eventbus.Bus          // Gateway 本身 VFS 的檔案事件
	fs     fsv1.FileServiceClient // 其餘檔案操作經 fs-service
	jobs   jobv1.JobServiceClient
	sys    sysv1.SysServiceClient
	term   termv1.TermServiceClient
	reg    *registry.Registry
	// svc 與 services 為 nil 時（未部署 service-manager，例如單元測試）服務生命週期相關端點回 503。
	svc      smv1.ServiceManagerServiceClient
	services *svcmgr.ServiceClient
	// gitsync 為 nil（未部署 git-service）時 /api/git/{credentials,identity,sync,webhook} 回 503（gitsync.go）。
	gitsync *gitSyncClients

	// hijackCtx 在伺服器關閉時取消，用於結束 WebSocket 等已接管的連線（Shutdown 不會等待它們）。
	hijackCtx context.Context
	wsRecheck time.Duration // Session 重新驗證間隔；0 表示預設
}

// handler 建立 Gateway 的 HTTP 路由與中介層。
func (g *gateway) handler() http.Handler {
	// 需要登入的 API（未列出的 /api/ 路徑在驗證後回 404）。
	api := http.NewServeMux()
	api.HandleFunc("POST /api/auth/logout", g.handleLogout)
	api.HandleFunc("GET /api/auth/me", g.handleMe)
	api.Handle("GET /api/admin/users", g.requireAdmin(g.handleListUsers))
	api.Handle("POST /api/admin/users", g.requireAdmin(g.handleCreateUser))
	api.Handle("DELETE /api/admin/users/{id}", g.requireAdmin(g.handleDeleteUser))
	api.Handle("POST /api/admin/users/{id}/revoke", g.requireAdmin(g.handleRevokeUser))
	api.HandleFunc("GET /api/fs/stat", g.handleFSStat)
	api.HandleFunc("GET /api/fs/list", g.handleFSList)
	api.HandleFunc("GET /api/fs/search", g.handleFSSearch)
	api.HandleFunc("POST /api/fs/mkdir", g.handleFSMkdir)
	api.HandleFunc("POST /api/fs/move", g.handleFSMove)
	api.HandleFunc("POST /api/fs/copy", g.handleFSCopy)
	api.HandleFunc("POST /api/fs/delete", g.handleFSDelete)
	api.HandleFunc("POST /api/fs/upload", g.handleFSUpload)
	api.HandleFunc("GET /api/fs/download", g.handleFSDownload)
	api.HandleFunc("GET /api/fs/files/{volume}/{path...}", g.handleFSDownloadByPath)
	api.HandleFunc("GET /api/fs/volumes", g.handleFSVolumes)
	api.HandleFunc("GET /api/registry", g.handleRegistry)
	api.HandleFunc("GET /api/services", g.handleServiceList)
	api.HandleFunc("POST /api/services/{id}/acquire", g.handleServiceAcquire)
	api.HandleFunc("POST /api/services/{id}/heartbeat", g.handleServiceHeartbeat)
	api.HandleFunc("POST /api/services/{id}/release", g.handleServiceRelease)
	api.Handle("POST /api/services/{id}/start", g.requireAdmin(g.handleServiceControl("start")))
	api.Handle("POST /api/services/{id}/stop", g.requireAdmin(g.handleServiceControl("stop")))
	api.Handle("POST /api/services/{id}/restart", g.requireAdmin(g.handleServiceControl("restart")))
	api.Handle("PUT /api/services/{id}/policy", g.requireAdmin(g.handleServicePolicy))
	api.Handle("GET /api/services/{id}/logs", g.requireAdmin(g.handleServiceLogs))
	api.HandleFunc("GET /api/eda/info", g.handleEdaInfo)
	api.HandleFunc("GET /api/eda/parts", g.handleEdaPartsSearch)
	api.Handle("POST /api/eda/parts/index", g.requireAdmin(g.handleEdaPartsIndex))
	api.HandleFunc("POST /api/jobs", g.handleJobSubmit)
	api.HandleFunc("GET /api/jobs", g.handleJobList)
	api.HandleFunc("GET /api/jobs/{id}", g.handleJobGet)
	api.HandleFunc("POST /api/jobs/{id}/cancel", g.handleJobCancel)
	// --- Phase 21：Git 憑證、身分、指定 repo 自動同步（gitsync.go；docs/GIT_API.md §3-§5）---
	api.HandleFunc("GET /api/git/credentials", g.handleGitCredList)
	api.HandleFunc("POST /api/git/credentials", g.handleGitCredCreate)
	api.HandleFunc("POST /api/git/credentials/ssh/generate", g.handleGitCredGenerate)
	api.HandleFunc("DELETE /api/git/credentials/{id}", g.handleGitCredDelete)
	api.HandleFunc("GET /api/git/identity", g.handleGitIdentityGet)
	api.HandleFunc("PUT /api/git/identity", g.handleGitIdentityPut)
	api.HandleFunc("POST /api/git/sync", g.handleGitSyncCreate)
	api.HandleFunc("GET /api/git/sync", g.handleGitSyncList)
	api.HandleFunc("PATCH /api/git/sync/{id}", g.handleGitSyncPatch)
	api.HandleFunc("DELETE /api/git/sync/{id}", g.handleGitSyncDelete)
	api.HandleFunc("POST /api/git/sync/{id}/now", g.handleGitSyncNow)
	api.HandleFunc("GET /api/git/sync/{id}/history", g.handleGitSyncHistory)
	// --- /Phase 21 ---
	// --- Phase 21 core：Git repo 操作（git.go；docs/GIT_API.md §0-§2）---
	g.registerGitRoutes(api)
	// --- /Phase 21 core ---
	api.HandleFunc("/api/", func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusNotFound, "not found")
	})

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", handleHealthz)
	mux.Handle("POST /api/auth/login", requireCSRFHeader(http.HandlerFunc(g.handleLogin)))
	// 不需登入也不需 X-Requested-With：以 webhook 密鑰的簽章驗證（GitHub／Gitea／GitLab 不會帶自訂標頭）。
	mux.HandleFunc("POST /api/git/webhook/{id}", g.handleGitWebhook)
	mux.Handle("/api/", g.requireSession(requireCSRFHeader(api)))
	mux.Handle("GET /ws", g.requireSession(http.HandlerFunc(g.handleWS)))
	mux.Handle("GET /ws/term", g.requireSession(g.requireAdmin(g.handleTerm)))
	if static := g.staticHandler(); static != nil {
		mux.Handle("/", static) // 不加方法：「GET /」會與「/api/」衝突；方法由處理器檢查
	}

	// 外層先設定 request id，內層存取日誌才能帶上它。
	return common.RequestIDMiddleware(common.AccessLogMiddleware(g.logger)(securityHeaders(mux)))
}

func handleHealthz(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(`{"status":"ok"}`))
}

// securityHeaders 為所有回應加上基本安全標頭。
func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("X-Frame-Options", "SAMEORIGIN")
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

// decodeJSON 解碼大小受限、不允許未知欄位的 JSON 請求本文。
func decodeJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxJSONBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return false
	}
	return true
}

// internalError 記錄內部錯誤（含 request id），只回傳通用訊息給客戶端。
func (g *gateway) internalError(w http.ResponseWriter, r *http.Request, msg string, err error) {
	g.logger.ErrorContext(r.Context(), msg, "err", err)
	writeError(w, http.StatusInternalServerError, "internal error")
}

// serve 在 ln 上提供服務，直到 ctx 取消後優雅關閉。
func (g *gateway) serve(ctx context.Context, ln net.Listener) error {
	hijackCtx, stopHijacked := context.WithCancel(context.Background())
	defer stopHijacked()
	g.hijackCtx = hijackCtx
	srv := &http.Server{
		Handler:           g.handler(),
		ReadHeaderTimeout: readHeaderTimeout,
		IdleTimeout:       idleTimeout,
		MaxHeaderBytes:    maxHeaderBytes,
		ErrorLog:          slog.NewLogLogger(g.logger.Handler(), slog.LevelWarn),
	}
	srv.RegisterOnShutdown(stopHijacked)

	bgCtx, stopBg := context.WithCancel(ctx)
	defer stopBg()
	go g.purgeSessions(bgCtx)
	go g.reg.Run(bgCtx)

	errCh := make(chan error, 1)
	go func() { errCh <- srv.Serve(ln) }()
	g.logger.Info("gateway listening", "addr", ln.Addr().String())

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
	}

	g.logger.Info("gateway shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), g.cfg.Gateway.ShutdownTimeout)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		return err
	}
	if err := <-errCh; err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func (g *gateway) purgeSessions(ctx context.Context) {
	t := time.NewTicker(sessionPurgeEvery)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if n, err := g.auth.PurgeExpired(ctx); err != nil && ctx.Err() == nil {
				g.logger.Warn("purge sessions", "err", err)
			} else if n > 0 {
				g.logger.Debug("purged expired sessions", "count", n)
			}
		}
	}
}
