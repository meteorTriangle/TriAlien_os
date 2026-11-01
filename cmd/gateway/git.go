package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"webos/internal/git"
	"webos/internal/jobs"
	gitv1 "webos/internal/pb/webos/git/v1"
	jobv1 "webos/internal/pb/webos/job/v1"
	"webos/internal/rpc"
)

// Git REST API（docs/GIT_API.md §0–§2）。處理器只做參數整理與錯誤對應，所有 repo 邏輯與權限檢查都在 git-service。

const (
	gitServiceID   = "git-service"
	gitCallTimeout = 5 * time.Minute
	// gitMaxBody 是 POST 本文上限：stage-patch 的 patch 最多 1 MiB。
	gitMaxBody = 2 << 20
	// gitMaxRecv 是接收 git-service 回應的上限（diff 的 JSON 可能比原始文字大）。
	gitMaxRecv = 64 << 20
	// gitFileLimit 是 /api/git/file 的預設大小上限。
	gitFileLimit = 16 << 20
)

// gitAPIError 是 GIT_API.md §0 的錯誤格式。
type gitAPIError struct {
	Error   string         `json:"error"`
	Message string         `json:"message"`
	Detail  map[string]any `json:"detail,omitempty"`
}

func gitHTTPStatus(c git.Code) int {
	switch c {
	case git.CodeBadRequest:
		return http.StatusBadRequest
	case git.CodeForbidden:
		return http.StatusForbidden
	case git.CodeNotFound:
		return http.StatusNotFound
	case git.CodeNotARepo, git.CodeUnsafeRepo, git.CodeConflict, git.CodeDirty:
		return http.StatusConflict
	case git.CodeTooLarge:
		return http.StatusRequestEntityTooLarge
	case git.CodeGitFailed:
		return http.StatusUnprocessableEntity
	case git.CodeTimeout:
		return http.StatusGatewayTimeout
	case git.CodeUnavailable:
		return http.StatusServiceUnavailable
	}
	return http.StatusInternalServerError
}

func writeGitAPIError(w http.ResponseWriter, code git.Code, msg string, detail map[string]any) {
	writeJSON(w, gitHTTPStatus(code), gitAPIError{Error: string(code), Message: msg, Detail: detail})
}

// gitError 把 git-service（或 service-manager、gRPC）的錯誤轉成 API 錯誤。
func (g *gateway) gitError(w http.ResponseWriter, r *http.Request, err error) {
	if code, msg, detail, ok := git.FromStatus(err); ok {
		if code == git.CodeInternal {
			g.logger.ErrorContext(r.Context(), "git-service internal error", "msg", msg)
			msg = "internal error"
		}
		writeGitAPIError(w, code, msg, detail)
		return
	}
	st, _ := status.FromError(err)
	switch st.Code() {
	case codes.InvalidArgument:
		writeGitAPIError(w, git.CodeBadRequest, st.Message(), nil)
	case codes.PermissionDenied:
		writeGitAPIError(w, git.CodeForbidden, st.Message(), nil)
	case codes.NotFound:
		writeGitAPIError(w, git.CodeNotFound, st.Message(), nil)
	case codes.DeadlineExceeded:
		writeGitAPIError(w, git.CodeTimeout, "timeout", nil)
	case codes.Canceled:
		writeGitAPIError(w, git.CodeUnavailable, "canceled", nil)
	case codes.Unavailable, codes.ResourceExhausted, codes.FailedPrecondition:
		writeGitAPIError(w, git.CodeUnavailable, "git service is not available: "+st.Message(), nil)
	default:
		g.logger.ErrorContext(r.Context(), "git rpc failed", "err", err)
		writeGitAPIError(w, git.CodeInternal, "internal error", nil)
	}
}

// gitClient 確保 git-service 已啟動並取得客戶端；失敗時已寫入回應並回傳 ok=false。
func (g *gateway) gitClient(w http.ResponseWriter, r *http.Request) (gitv1.GitServiceClient, context.Context, context.CancelFunc, bool) {
	if g.services == nil {
		writeGitAPIError(w, git.CodeUnavailable, "service manager is not configured", nil)
		return nil, nil, nil, false
	}
	ectx, ecancel := context.WithTimeout(r.Context(), serviceCallTimeout)
	conn, err := g.services.Conn(ectx, gitServiceID)
	ecancel()
	if err != nil {
		g.logger.WarnContext(r.Context(), "git-service is not ready", "err", err)
		writeGitAPIError(w, git.CodeUnavailable, "git service is starting or unavailable", nil)
		return nil, nil, nil, false
	}
	ctx, cancel := context.WithTimeout(r.Context(), gitCallTimeout)
	return gitv1.NewGitServiceClient(conn), rpc.OutgoingContext(ctx, principalFrom(r.Context())), cancel, true
}

var gitCallOpts = []grpc.CallOption{grpc.MaxCallRecvMsgSize(gitMaxRecv)}

// ---- GET：參數對應 ----

type qkind byte

const (
	qString qkind = 's'
	qInt    qkind = 'i'
	qBool   qkind = 'b'
)

type qparam struct {
	name string
	kind qkind
}

var (
	qRev   = qparam{"rev", qString}
	qPath  = qparam{"path", qString}
	qLimit = qparam{"limit", qInt}
	qSkip  = qparam{"skip", qInt}
)

// gitGets 是以 Call 信封轉送的 GET 端點（status 與 graph 走型別化 RPC，file 走串流 RPC）。
var gitGets = map[string][]qparam{
	"refs":       nil,
	"commit":     {qRev},
	"diff":       {{"mode", qString}, qRev, {"base", qString}, qPath, {"context", qInt}, {"ignore_ws", qBool}},
	"tree":       {qRev, qPath},
	"blame":      {qRev, qPath},
	"filelog":    {qPath, qRev, qLimit, qSkip},
	"search":     {{"q", qString}, {"type", qString}, qRev, qLimit},
	"resolve":    {qRev},
	"remotes":    nil,
	"submodules": nil,
	"gitignore":  {qPath},
	"conflict":   {qPath},
}

// gitPosts 是 POST 端點 → git-service 的 method（同名的 GET 端點存在時改用不同的 method 名稱）。
var gitPosts = map[string]string{
	"stage": "stage", "unstage": "unstage", "discard": "discard", "stage-patch": "stage-patch",
	"commit": "commit/create", "checkout": "checkout", "branch/create": "branch/create", "branch/delete": "branch/delete",
	"branch/rename": "branch/rename", "tag/create": "tag/create", "tag/delete": "tag/delete", "merge": "merge", "rebase": "rebase",
	"cherry-pick": "cherry-pick", "revert": "revert", "reset": "reset", "stash": "stash", "continue": "continue", "abort": "abort",
	"skip": "skip", "resolve": "resolve/write", "remote/add": "remote/add", "remote/remove": "remote/remove",
	"remote/set-url": "remote/set-url", "init": "init", "quarantine": "quarantine",
}

// gitJobs 是背景任務端點 → 任務類型。
var gitJobs = map[string]string{
	"clone": jobs.GitCloneType, "fetch": jobs.GitFetchType, "pull": jobs.GitPullType, "push": jobs.GitPushType,
}

// registerGitRoutes 註冊 /api/git/* 的核心端點（唯讀、變更、背景任務、file）。
func (g *gateway) registerGitRoutes(api *http.ServeMux) {
	api.HandleFunc("GET /api/git/status", g.handleGitStatus)
	api.HandleFunc("GET /api/git/graph", g.handleGitGraph)
	api.HandleFunc("GET /api/git/file", g.handleGitFile)
	for name, spec := range gitGets {
		api.HandleFunc("GET /api/git/"+name, g.gitGetHandler(name, spec))
	}
	for name, method := range gitPosts {
		api.HandleFunc("POST /api/git/"+name, g.gitPostHandler(method))
	}
	gitignore := g.gitPostHandler("gitignore/put")
	api.HandleFunc("POST /api/git/gitignore", gitignore)
	api.HandleFunc("PUT /api/git/gitignore", gitignore)
	for name, typ := range gitJobs {
		api.HandleFunc("POST /api/git/"+name, g.gitJobHandler(name, typ))
	}
}

func queryParams(q url.Values, spec []qparam) (map[string]any, error) {
	out := map[string]any{}
	for _, p := range spec {
		v := q.Get(p.name)
		if v == "" {
			continue
		}
		switch p.kind {
		case qInt:
			n, err := strconv.Atoi(v)
			if err != nil {
				return nil, errors.New("invalid " + p.name)
			}
			out[p.name] = n
		case qBool:
			out[p.name] = v == "1" || v == "true"
		default:
			out[p.name] = v
		}
	}
	return out, nil
}

func (g *gateway) gitGetHandler(method string, spec []qparam) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		repo := q.Get("repo")
		if repo == "" {
			writeGitAPIError(w, git.CodeBadRequest, "repo is required", nil)
			return
		}
		params, err := queryParams(q, spec)
		if err != nil {
			writeGitAPIError(w, git.CodeBadRequest, err.Error(), nil)
			return
		}
		g.gitCall(w, r, method, repo, params)
	}
}

// gitCall 以 Call 信封呼叫 git-service，並把回傳的 JSON 原樣寫給客戶端。
func (g *gateway) gitCall(w http.ResponseWriter, r *http.Request, method, repo string, params any) {
	raw, err := json.Marshal(params)
	if err != nil {
		writeGitAPIError(w, git.CodeBadRequest, "invalid parameters", nil)
		return
	}
	cl, ctx, cancel, ok := g.gitClient(w, r)
	if !ok {
		return
	}
	defer cancel()
	resp, err := cl.Call(ctx, &gitv1.CallRequest{Method: method, Repo: repo, ParamsJson: string(raw)}, gitCallOpts...)
	if err != nil {
		g.gitError(w, r, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = io.WriteString(w, resp.GetResultJson())
}

// decodeGitBody 解碼 POST 本文（JSON 物件）；其餘欄位原樣交給 git-service 嚴格驗證。
func decodeGitBody(w http.ResponseWriter, r *http.Request) (map[string]json.RawMessage, bool) {
	var body map[string]json.RawMessage
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, gitMaxBody)).Decode(&body); err != nil || body == nil {
		writeGitAPIError(w, git.CodeBadRequest, "invalid request body", nil)
		return nil, false
	}
	return body, true
}

func (g *gateway) gitPostHandler(method string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		body, ok := decodeGitBody(w, r)
		if !ok {
			return
		}
		var repo string
		if raw, has := body["repo"]; has {
			if err := json.Unmarshal(raw, &repo); err != nil {
				writeGitAPIError(w, git.CodeBadRequest, "repo must be a string", nil)
				return
			}
			delete(body, "repo")
		}
		if repo == "" {
			writeGitAPIError(w, git.CodeBadRequest, "repo is required", nil)
			return
		}
		g.gitCall(w, r, method, repo, body)
	}
}

// gitJobHandler 建立背景任務（與 eda.export 相同：由 job-service 以擁有者身分呼叫 git-service），回 202 {"job_id"}。
func (g *gateway) gitJobHandler(name, typ string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		body, ok := decodeGitBody(w, r)
		if !ok {
			return
		}
		required := "repo"
		if name == "clone" {
			required = "url"
		}
		if raw, has := body[required]; !has || string(raw) == `""` || string(raw) == "null" {
			writeGitAPIError(w, git.CodeBadRequest, required+" is required", nil)
			return
		}
		delete(body, "groups") // 群組一律取自工作階段
		raw, err := json.Marshal(body)
		if err != nil {
			writeGitAPIError(w, git.CodeBadRequest, "invalid request body", nil)
			return
		}
		p := principalFrom(r.Context())
		params, err := withGroups(raw, p.Groups)
		if err != nil {
			writeGitAPIError(w, git.CodeBadRequest, err.Error(), nil)
			return
		}
		resp, err := g.jobs.Submit(rpc.OutgoingContext(r.Context(), p), &jobv1.SubmitRequest{Type: typ, Params: string(params)})
		if err != nil {
			g.gitError(w, r, err)
			return
		}
		writeJSON(w, http.StatusAccepted, map[string]string{"job_id": resp.GetJob().GetId()})
	}
}

// ---- status／graph（型別化 RPC） ----

type gitFileJSON struct {
	Path       string `json:"path"`
	OrigPath   string `json:"orig_path,omitempty"`
	Index      string `json:"index"`
	Worktree   string `json:"worktree"`
	Conflicted bool   `json:"conflicted"`
}

func (g *gateway) handleGitStatus(w http.ResponseWriter, r *http.Request) {
	repo := r.URL.Query().Get("repo")
	if repo == "" {
		writeGitAPIError(w, git.CodeBadRequest, "repo is required", nil)
		return
	}
	cl, ctx, cancel, ok := g.gitClient(w, r)
	if !ok {
		return
	}
	defer cancel()
	resp, err := cl.Status(ctx, &gitv1.StatusRequest{Repo: repo}, gitCallOpts...)
	if err != nil {
		g.gitError(w, r, err)
		return
	}
	files := make([]gitFileJSON, len(resp.GetFiles()))
	for i, f := range resp.GetFiles() {
		files[i] = gitFileJSON{Path: f.GetPath(), OrigPath: f.GetOrigPath(), Index: f.GetIndex(), Worktree: f.GetWorktree(), Conflicted: f.GetConflicted()}
	}
	var state *string
	if s := resp.GetState(); s != "" {
		state = &s
	}
	out := map[string]any{
		"branch": resp.GetBranch(), "head": resp.GetHead(), "detached": resp.GetDetached(), "upstream": resp.GetUpstream(),
		"ahead": resp.GetAhead(), "behind": resp.GetBehind(), "state": state, "files": files,
	}
	if resp.GetTruncated() {
		out["truncated"] = true
	}
	writeJSON(w, http.StatusOK, out)
}

type gitPersonJSON struct {
	Name  string `json:"name"`
	Email string `json:"email"`
}

type gitRefJSON struct {
	Name string `json:"name"`
	Type string `json:"type"`
}

type gitEdgeJSON struct {
	From  int32 `json:"from"`
	To    int32 `json:"to"`
	Color int32 `json:"color"`
}

type gitRowJSON struct {
	Sha     string        `json:"sha"`
	Parents []string      `json:"parents"`
	Author  gitPersonJSON `json:"author"`
	Time    string        `json:"time"`
	Subject string        `json:"subject"`
	Refs    []gitRefJSON  `json:"refs"`
	Lane    int32         `json:"lane"`
	Color   int32         `json:"color"`
	Edges   []gitEdgeJSON `json:"edges"`
}

func (g *gateway) handleGitGraph(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	repo := q.Get("repo")
	if repo == "" {
		writeGitAPIError(w, git.CodeBadRequest, "repo is required", nil)
		return
	}
	nums, err := queryParams(q, []qparam{qSkip, qLimit})
	if err != nil {
		writeGitAPIError(w, git.CodeBadRequest, err.Error(), nil)
		return
	}
	skip, _ := nums["skip"].(int)
	limit, _ := nums["limit"].(int)
	cl, ctx, cancel, ok := g.gitClient(w, r)
	if !ok {
		return
	}
	defer cancel()
	resp, err := cl.Graph(ctx, &gitv1.GraphRequest{
		Repo: repo, All: q.Get("all") == "1" || q.Get("all") == "true", Rev: q.Get("rev"), Skip: int32(skip), Limit: int32(limit),
		Author: q.Get("author"), Grep: q.Get("grep"), Pickaxe: q.Get("pickaxe"), Path: q.Get("path"),
	}, gitCallOpts...)
	if err != nil {
		g.gitError(w, r, err)
		return
	}
	rows := make([]gitRowJSON, len(resp.GetRows()))
	for i, row := range resp.GetRows() {
		j := gitRowJSON{
			Sha: row.GetSha(), Parents: row.GetParents(), Author: gitPersonJSON{Name: row.GetAuthorName(), Email: row.GetAuthorEmail()},
			Subject: row.GetSubject(), Lane: row.GetLane(), Color: row.GetColor(), Refs: []gitRefJSON{}, Edges: []gitEdgeJSON{},
		}
		if j.Parents == nil {
			j.Parents = []string{}
		}
		if t := row.GetTime(); t != 0 {
			j.Time = time.Unix(t, 0).UTC().Format(time.RFC3339)
		}
		for _, l := range row.GetRefs() {
			j.Refs = append(j.Refs, gitRefJSON{Name: l.GetName(), Type: l.GetType()})
		}
		for _, e := range row.GetEdges() {
			j.Edges = append(j.Edges, gitEdgeJSON{From: e.GetFrom(), To: e.GetTo(), Color: e.GetColor()})
		}
		rows[i] = j
	}
	out := map[string]any{"rows": rows}
	if resp.GetHasTotal() {
		out["total"] = resp.GetTotal()
	}
	writeJSON(w, http.StatusOK, out)
}

// ---- file（串流原始位元組） ----

// activeType 是瀏覽器會「執行」的內容類型：一律改以純文字提供（再加上 CSP sandbox 與 nosniff）。
func activeType(ct string) bool {
	ct = strings.ToLower(ct)
	for _, p := range []string{"text/html", "application/xhtml", "text/xml", "application/xml", "text/javascript", "application/javascript", "application/x-javascript"} {
		if strings.HasPrefix(ct, p) {
			return true
		}
	}
	return false
}

func (g *gateway) handleGitFile(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	repo, rev, p := q.Get("repo"), q.Get("rev"), q.Get("path")
	if repo == "" || p == "" {
		writeGitAPIError(w, git.CodeBadRequest, "repo and path are required", nil)
		return
	}
	cl, ctx, cancel, ok := g.gitClient(w, r)
	if !ok {
		return
	}
	defer cancel()
	stream, err := cl.ReadBlob(ctx, &gitv1.ReadBlobRequest{Repo: repo, Rev: rev, Path: p, MaxBytes: gitFileLimit}, gitCallOpts...)
	if err != nil {
		g.gitError(w, r, err)
		return
	}
	first, err := stream.Recv()
	if err != nil {
		g.gitError(w, r, err)
		return
	}
	info := first.GetInfo()
	if info == nil {
		writeGitAPIError(w, git.CodeInternal, "internal error", nil)
		return
	}
	var head []byte
	if info.GetSize() > 0 {
		m, err := stream.Recv()
		if err != nil {
			g.gitError(w, r, err)
			return
		}
		head = m.GetData()
	}
	download := q.Get("download") == "1" || q.Get("download") == "true"
	ct := mime.TypeByExtension(strings.ToLower(path.Ext(p)))
	if ct == "" {
		ct = http.DetectContentType(head)
	}
	if activeType(ct) {
		ct = "text/plain; charset=utf-8"
	}
	h := w.Header()
	h.Set("Content-Type", ct)
	h.Set("Content-Length", strconv.FormatInt(info.GetSize(), 10))
	h.Set("X-Git-Blob-Sha", info.GetSha())
	h.Set("Cache-Control", "private, no-cache")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
	if download {
		h.Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(path.Base(p)))
	}
	w.WriteHeader(http.StatusOK)
	if len(head) > 0 {
		if _, err := w.Write(head); err != nil {
			return
		}
	}
	for {
		m, err := stream.Recv()
		if err != nil {
			return // 標頭已送出；中途失敗只能中止連線（Content-Length 不符，客戶端會發現）
		}
		if _, err := w.Write(m.GetData()); err != nil {
			return
		}
	}
}
