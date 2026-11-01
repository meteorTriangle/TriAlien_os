package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"sync"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	"webos/internal/common"
	gitv1 "webos/internal/pb/webos/git/v1"
	"webos/internal/rpc"
)

// 這個檔案是 Phase 21 的「憑證與自動同步」HTTP 層（docs/GIT_API.md §3、§4、§5）：
// 轉發到 git-service 的 SyncService／CredentialService，並提供不需登入的 webhook 端點。

const (
	// gitWebhookMaxBody 與 internal/git/gitsync.MaxWebhookBody 相同（Gateway 不匯入該套件，避免把 SQLite 等依賴拉進來）。
	gitWebhookMaxBody = 1 << 20
	gitSyncSubTopic   = "git.sync"
)

var gitSyncIDRe = regexp.MustCompile(`^[0-9a-f]{16}$`)

// gitSyncClients 是 git-service 的 sync／憑證用戶端；g.gitsync 為 nil 時相關端點回 503。
type gitSyncClients struct {
	sync gitv1.SyncServiceClient
	cred gitv1.CredentialServiceClient
	// webhookLimit 是 Gateway 端的全域 webhook 限流（在讀取本文之前套用）；git-service 另有每個 sync 的限流。
	webhookLimit *windowLimiter
}

func newGitSyncClients(conn grpc.ClientConnInterface, webhookPerMin int) *gitSyncClients {
	if webhookPerMin <= 0 {
		webhookPerMin = 30
	}
	return &gitSyncClients{sync: gitv1.NewSyncServiceClient(conn), cred: gitv1.NewCredentialServiceClient(conn),
		webhookLimit: &windowLimiter{limit: webhookPerMin * 4, window: time.Minute}}
}

// windowLimiter 是固定視窗計數器（只用於保護未登入的 webhook 端點）。
type windowLimiter struct {
	mu     sync.Mutex
	limit  int
	window time.Duration
	start  time.Time
	n      int
}

func (w *windowLimiter) allow(now time.Time) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	if now.Sub(w.start) >= w.window {
		w.start, w.n = now, 0
	}
	if w.n >= w.limit {
		return false
	}
	w.n++
	return true
}

// gitErrorBody 是 GIT_API.md §0 的錯誤格式。
type gitErrorBody struct {
	Error   string `json:"error"`
	Message string `json:"message"`
}

func writeGitError(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, gitErrorBody{Error: code, Message: msg})
}

// gitSyncError 把 gRPC 錯誤轉成 GIT_API 的錯誤回應；內部錯誤只記日誌。
func (g *gateway) gitSyncError(w http.ResponseWriter, r *http.Request, err error) {
	st, _ := status.FromError(err)
	switch st.Code() {
	case codes.InvalidArgument, codes.OutOfRange:
		writeGitError(w, http.StatusBadRequest, "bad_request", st.Message())
	case codes.Unauthenticated:
		writeGitError(w, http.StatusUnauthorized, "unauthorized", "unauthorized")
	case codes.PermissionDenied:
		writeGitError(w, http.StatusForbidden, "forbidden", st.Message())
	case codes.NotFound:
		writeGitError(w, http.StatusNotFound, "not_found", st.Message())
	case codes.AlreadyExists, codes.FailedPrecondition, codes.Aborted:
		writeGitError(w, http.StatusConflict, "conflict", st.Message())
	case codes.ResourceExhausted:
		writeGitError(w, http.StatusTooManyRequests, "limit_exceeded", st.Message())
	case codes.Unavailable:
		writeGitError(w, http.StatusServiceUnavailable, "unavailable", "git service is not available")
	case codes.DeadlineExceeded:
		writeGitError(w, http.StatusGatewayTimeout, "timeout", "timeout")
	case codes.Canceled:
		writeGitError(w, 499, "canceled", "canceled")
	default:
		g.logger.ErrorContext(r.Context(), "git sync rpc failed", "code", st.Code().String(), "err", st.Message())
		writeGitError(w, http.StatusInternalServerError, "internal", "internal error")
	}
}

// gitSync 回傳用戶端；未連線時回覆 503 並回傳 nil。
func (g *gateway) gitSync(w http.ResponseWriter) *gitSyncClients {
	if g.gitsync == nil {
		writeGitError(w, http.StatusServiceUnavailable, "unavailable", "git service is not available")
	}
	return g.gitsync
}

func (g *gateway) gitCtx(r *http.Request) context.Context {
	return rpc.OutgoingContext(r.Context(), principalFrom(r.Context()))
}

func rfc3339(t *timestamppb.Timestamp) string {
	if t == nil || t.AsTime().IsZero() || t.GetSeconds() == 0 {
		return ""
	}
	return t.AsTime().UTC().Format(time.RFC3339)
}

// ---- 憑證 -------------------------------------------------------------------------------------------------------

type gitCredJSON struct {
	ID          string `json:"id"`
	Label       string `json:"label"`
	Kind        string `json:"kind"`
	Host        string `json:"host,omitempty"`
	Username    string `json:"username,omitempty"`
	Fingerprint string `json:"fingerprint,omitempty"`
	PublicKey   string `json:"public_key,omitempty"`
	Created     string `json:"created"`
}

func credJSON(c *gitv1.CredInfo) gitCredJSON {
	return gitCredJSON{ID: c.GetId(), Label: c.GetLabel(), Kind: c.GetKind(), Host: c.GetHost(), Username: c.GetUsername(),
		Fingerprint: c.GetFingerprint(), PublicKey: c.GetPublicKey(), Created: rfc3339(c.GetCreated())}
}

func (g *gateway) handleGitCredList(w http.ResponseWriter, r *http.Request) {
	c := g.gitSync(w)
	if c == nil {
		return
	}
	resp, err := c.cred.List(g.gitCtx(r), &gitv1.CredListRequest{})
	if err != nil {
		g.gitSyncError(w, r, err)
		return
	}
	out := make([]gitCredJSON, 0, len(resp.GetCredentials()))
	for _, x := range resp.GetCredentials() {
		out = append(out, credJSON(x))
	}
	writeJSON(w, http.StatusOK, map[string]any{"credentials": out})
}

func (g *gateway) handleGitCredCreate(w http.ResponseWriter, r *http.Request) {
	c := g.gitSync(w)
	if c == nil {
		return
	}
	var b struct {
		Kind     string `json:"kind"`
		Label    string `json:"label"`
		Host     string `json:"host"`
		Username string `json:"username"`
		Secret   string `json:"secret"`
	}
	if !decodeGitJSON(w, r, &b) {
		return
	}
	resp, err := c.cred.Create(g.gitCtx(r), &gitv1.CredCreateRequest{Kind: b.Kind, Label: b.Label, Host: b.Host, Username: b.Username, Secret: b.Secret})
	if err != nil {
		g.gitSyncError(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, credJSON(resp.GetCredential()))
}

func (g *gateway) handleGitCredGenerate(w http.ResponseWriter, r *http.Request) {
	c := g.gitSync(w)
	if c == nil {
		return
	}
	var b struct {
		Label string `json:"label"`
	}
	if !decodeGitJSON(w, r, &b) {
		return
	}
	resp, err := c.cred.GenerateSSH(g.gitCtx(r), &gitv1.CredGenerateSSHRequest{Label: b.Label})
	if err != nil {
		g.gitSyncError(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, credJSON(resp.GetCredential()))
}

func (g *gateway) handleGitCredDelete(w http.ResponseWriter, r *http.Request) {
	c := g.gitSync(w)
	if c == nil {
		return
	}
	if _, err := c.cred.Delete(g.gitCtx(r), &gitv1.CredDeleteRequest{Id: r.PathValue("id")}); err != nil {
		g.gitSyncError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (g *gateway) handleGitIdentityGet(w http.ResponseWriter, r *http.Request) {
	c := g.gitSync(w)
	if c == nil {
		return
	}
	resp, err := c.cred.GetIdentity(g.gitCtx(r), &gitv1.CredGetIdentityRequest{})
	if err != nil {
		g.gitSyncError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"name": resp.GetName(), "email": resp.GetEmail()})
}

func (g *gateway) handleGitIdentityPut(w http.ResponseWriter, r *http.Request) {
	c := g.gitSync(w)
	if c == nil {
		return
	}
	var b struct {
		Name  string `json:"name"`
		Email string `json:"email"`
	}
	if !decodeGitJSON(w, r, &b) {
		return
	}
	resp, err := c.cred.SetIdentity(g.gitCtx(r), &gitv1.CredIdentity{Name: b.Name, Email: b.Email})
	if err != nil {
		g.gitSyncError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"name": resp.GetName(), "email": resp.GetEmail()})
}

func newStrictDecoder(w http.ResponseWriter, r *http.Request) *json.Decoder {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxJSONBody))
	dec.DisallowUnknownFields()
	return dec
}

// decodeGitJSON 與 decodeJSON 相同，但錯誤用 GIT_API 的格式。
func decodeGitJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := newStrictDecoder(w, r)
	if err := dec.Decode(v); err != nil {
		writeGitError(w, http.StatusBadRequest, "bad_request", "invalid request body")
		return false
	}
	return true
}

// ---- 同步 -------------------------------------------------------------------------------------------------------

type gitSyncJSON struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	URL             string `json:"url"`
	Dest            string `json:"dest"`
	Mode            string `json:"mode"`
	Branch          string `json:"branch"`
	IntervalSeconds int32  `json:"interval_seconds"`
	CredentialID    string `json:"credential_id,omitempty"`
	AutoPull        bool   `json:"auto_pull"`
	Webhook         bool   `json:"webhook"`
	Paused          bool   `json:"paused"`
	State           string `json:"state"`
	LastChecked     string `json:"last_checked,omitempty"`
	LastSynced      string `json:"last_synced,omitempty"`
	LastError       string `json:"last_error,omitempty"`
	Head            string `json:"head"`
	RemoteHead      string `json:"remote_head"`
	Ahead           int32  `json:"ahead"`
	Behind          int32  `json:"behind"`
	Created         string `json:"created"`
}

func syncJSON(s *gitv1.SyncInfo) gitSyncJSON {
	return gitSyncJSON{ID: s.GetId(), Name: s.GetName(), URL: s.GetUrl(), Dest: s.GetDest(), Mode: s.GetMode(), Branch: s.GetBranch(),
		IntervalSeconds: s.GetIntervalSeconds(), CredentialID: s.GetCredentialId(), AutoPull: s.GetAutoPull(), Webhook: s.GetWebhook(),
		Paused: s.GetPaused(), State: s.GetState(), LastChecked: rfc3339(s.GetLastChecked()), LastSynced: rfc3339(s.GetLastSynced()),
		LastError: s.GetLastError(), Head: s.GetHead(), RemoteHead: s.GetRemoteHead(), Ahead: s.GetAhead(), Behind: s.GetBehind(), Created: rfc3339(s.GetCreated())}
}

func (g *gateway) handleGitSyncCreate(w http.ResponseWriter, r *http.Request) {
	c := g.gitSync(w)
	if c == nil {
		return
	}
	var b struct {
		Name            string `json:"name"`
		URL             string `json:"url"`
		Dest            string `json:"dest"`
		Mode            string `json:"mode"`
		Branch          string `json:"branch"`
		IntervalSeconds int32  `json:"interval_seconds"`
		CredentialID    string `json:"credential_id"`
		AutoPull        bool   `json:"auto_pull"`
		Webhook         bool   `json:"webhook"`
	}
	if !decodeGitJSON(w, r, &b) {
		return
	}
	resp, err := c.sync.Create(g.gitCtx(r), &gitv1.SyncCreateRequest{Name: b.Name, Url: b.URL, Dest: b.Dest, Mode: b.Mode, Branch: b.Branch,
		IntervalSeconds: b.IntervalSeconds, CredentialId: b.CredentialID, AutoPull: b.AutoPull, Webhook: b.Webhook})
	if err != nil {
		g.gitSyncError(w, r, err)
		return
	}
	out := struct {
		gitSyncJSON
		WebhookSecret string `json:"webhook_secret,omitempty"`
	}{syncJSON(resp.GetSync()), resp.GetWebhookSecret()}
	writeJSON(w, http.StatusAccepted, out)
}

func (g *gateway) handleGitSyncList(w http.ResponseWriter, r *http.Request) {
	c := g.gitSync(w)
	if c == nil {
		return
	}
	resp, err := c.sync.List(g.gitCtx(r), &gitv1.SyncListRequest{})
	if err != nil {
		g.gitSyncError(w, r, err)
		return
	}
	out := make([]gitSyncJSON, 0, len(resp.GetSyncs()))
	for _, s := range resp.GetSyncs() {
		out = append(out, syncJSON(s))
	}
	writeJSON(w, http.StatusOK, map[string]any{"syncs": out})
}

func (g *gateway) handleGitSyncPatch(w http.ResponseWriter, r *http.Request) {
	c := g.gitSync(w)
	if c == nil {
		return
	}
	var b struct {
		Name            *string `json:"name"`
		IntervalSeconds *int32  `json:"interval_seconds"`
		CredentialID    *string `json:"credential_id"`
		AutoPull        *bool   `json:"auto_pull"`
		Branch          *string `json:"branch"`
		Paused          *bool   `json:"paused"`
	}
	if !decodeGitJSON(w, r, &b) {
		return
	}
	resp, err := c.sync.Update(g.gitCtx(r), &gitv1.SyncUpdateRequest{Id: r.PathValue("id"), Name: b.Name, IntervalSeconds: b.IntervalSeconds,
		CredentialId: b.CredentialID, AutoPull: b.AutoPull, Branch: b.Branch, Paused: b.Paused})
	if err != nil {
		g.gitSyncError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, syncJSON(resp.GetSync()))
}

func (g *gateway) handleGitSyncDelete(w http.ResponseWriter, r *http.Request) {
	c := g.gitSync(w)
	if c == nil {
		return
	}
	del := r.URL.Query().Get("delete_files")
	_, err := c.sync.Delete(g.gitCtx(r), &gitv1.SyncDeleteRequest{Id: r.PathValue("id"), DeleteFiles: del == "1" || del == "true"})
	if err != nil {
		g.gitSyncError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (g *gateway) handleGitSyncNow(w http.ResponseWriter, r *http.Request) {
	c := g.gitSync(w)
	if c == nil {
		return
	}
	resp, err := c.sync.SyncNow(g.gitCtx(r), &gitv1.SyncNowRequest{Id: r.PathValue("id")})
	if err != nil {
		g.gitSyncError(w, r, err)
		return
	}
	writeJSON(w, http.StatusAccepted, syncJSON(resp.GetSync()))
}

func (g *gateway) handleGitSyncHistory(w http.ResponseWriter, r *http.Request) {
	c := g.gitSync(w)
	if c == nil {
		return
	}
	resp, err := c.sync.History(g.gitCtx(r), &gitv1.SyncHistoryRequest{Id: r.PathValue("id"), Limit: 100})
	if err != nil {
		g.gitSyncError(w, r, err)
		return
	}
	type entry struct {
		Time       string `json:"time"`
		Trigger    string `json:"trigger"`
		OldHead    string `json:"old_head"`
		NewHead    string `json:"new_head"`
		NewCommits int32  `json:"new_commits"`
		Result     string `json:"result"`
		Message    string `json:"message,omitempty"`
	}
	out := make([]entry, 0, len(resp.GetEvents()))
	for _, e := range resp.GetEvents() {
		out = append(out, entry{rfc3339(e.GetTime()), e.GetTrigger(), e.GetOldHead(), e.GetNewHead(), e.GetNewCommits(), e.GetResult(), e.GetMessage()})
	}
	writeJSON(w, http.StatusOK, map[string]any{"events": out})
}

// ---- Webhook（不需登入）----------------------------------------------------------------------------------------------

// handleGitWebhook 以簽章驗證代替登入；未知的 id、未啟用 webhook 與簽章錯誤的回應完全相同（401）。
// 它只觸發一次 sync-now，所以重放無害。不經 requireSession／requireCSRFHeader（GitHub 等不會帶 X-Requested-With）。
func (g *gateway) handleGitWebhook(w http.ResponseWriter, r *http.Request) {
	c := g.gitsync
	if c == nil {
		writeGitError(w, http.StatusServiceUnavailable, "unavailable", "git service is not available")
		return
	}
	if !c.webhookLimit.allow(time.Now()) {
		writeGitError(w, http.StatusTooManyRequests, "limit_exceeded", "too many requests")
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, gitWebhookMaxBody))
	if err != nil {
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			writeGitError(w, http.StatusRequestEntityTooLarge, "too_large", "payload too large")
			return
		}
		writeGitError(w, http.StatusBadRequest, "bad_request", "cannot read the request body")
		return
	}
	id := r.PathValue("id")
	denied := func() { writeGitError(w, http.StatusUnauthorized, "unauthorized", "invalid webhook signature") }
	if !gitSyncIDRe.MatchString(id) {
		denied()
		return
	}
	// 沒有呼叫者身分：git-service 的 Webhook RPC 只靠簽章授權。
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	_, err = c.sync.Webhook(ctx, &gitv1.SyncWebhookRequest{Id: id, Body: body,
		GithubSignature_256: r.Header.Get("X-Hub-Signature-256"), GiteaSignature: r.Header.Get("X-Gitea-Signature"), GitlabToken: r.Header.Get("X-Gitlab-Token")})
	switch status.Code(err) {
	case codes.OK:
		writeJSON(w, http.StatusAccepted, map[string]string{"status": "accepted"})
	case codes.PermissionDenied, codes.NotFound, codes.InvalidArgument:
		denied()
	case codes.ResourceExhausted:
		writeGitError(w, http.StatusTooManyRequests, "limit_exceeded", "too many requests")
	case codes.Unavailable:
		writeGitError(w, http.StatusServiceUnavailable, "unavailable", "git service is not available")
	default:
		g.logger.ErrorContext(r.Context(), "git webhook rpc failed", "code", status.Code(err).String())
		writeGitError(w, http.StatusInternalServerError, "internal", "internal error")
	}
}

// ---- 使用者被刪除 ----------------------------------------------------------------------------------------------------

// gitSyncOwnerRemoved 通知 git-service 暫停被刪除使用者的 sync 並刪除其憑證（盡力而為：git-service 未啟動時只記日誌）。
func (g *gateway) gitSyncOwnerRemoved(r *http.Request, owner string) {
	if g.gitsync == nil {
		return
	}
	ctx, cancel := context.WithTimeout(g.gitCtx(r), 10*time.Second)
	defer cancel()
	if _, err := g.gitsync.sync.OwnerRemoved(ctx, &gitv1.SyncOwnerRemovedRequest{Owner: owner}); err != nil {
		g.logger.WarnContext(r.Context(), "git sync: owner cleanup failed", "owner", owner, "err", err)
	}
}

// ---- WebSocket ------------------------------------------------------------------------------------------------------

// gitSyncWSEvent 是 /ws 推送的 git.sync 事件內容：{type:"git.sync", sync:{id,name,state,old_head?,new_head?,new_commits?,error?}}。
type gitSyncWSEvent struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	State      string `json:"state"`
	OldHead    string `json:"old_head,omitempty"`
	NewHead    string `json:"new_head,omitempty"`
	NewCommits int32  `json:"new_commits,omitempty"`
	Error      string `json:"error,omitempty"`
}

// wsGitSync 啟動把 git-service 的 SubscribeEvents 轉成 /ws 的 git.sync 訊息的轉送（git-service 未連線時什麼都不做）。
func (g *gateway) wsGitSync(ctx context.Context, p common.Principal, conn *wsConn) {
	if g.gitsync == nil {
		return
	}
	go g.relay(ctx, gitSyncSubTopic, func(ctx context.Context) (func() error, error) {
		st, err := g.gitsync.sync.SubscribeEvents(rpc.OutgoingContext(ctx, p), &gitv1.SyncSubscribeRequest{})
		if err != nil {
			return nil, err
		}
		if _, err := st.Header(); err != nil {
			return nil, err
		}
		return func() error {
			ev, err := st.Recv()
			if err != nil {
				return err
			}
			conn.emit(wsMessage{Type: "git.sync", GitSync: &gitSyncWSEvent{ID: ev.GetId(), Name: ev.GetName(), State: ev.GetState(),
				OldHead: ev.GetOldHead(), NewHead: ev.GetNewHead(), NewCommits: ev.GetNewCommits(), Error: ev.GetError()}})
			return nil
		}, nil
	})
}
