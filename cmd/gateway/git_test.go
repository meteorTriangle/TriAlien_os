package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"google.golang.org/genproto/googleapis/rpc/errdetails"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/health"
	"google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/status"

	"webos/internal/common"
	"webos/internal/jobs"
	gitv1 "webos/internal/pb/webos/git/v1"
	jobv1 "webos/internal/pb/webos/job/v1"
	smv1 "webos/internal/pb/webos/servicemanager/v1"
	"webos/internal/rpc"
	"webos/internal/svcmgr"
)

// coreFakeGit 扮演 git-service：記錄收到的呼叫（含身分），並依 repo 名稱回傳指定的錯誤。
type coreFakeGit struct {
	gitv1.UnimplementedGitServiceServer
	mu    sync.Mutex
	calls []coreGitCall
}

type coreGitCall struct {
	Method, Repo, Params, User string
	Groups                     []string
}

func (f *coreFakeGit) record(ctx context.Context, method, repo, params string) {
	p, _ := rpc.PrincipalFromContext(ctx)
	f.mu.Lock()
	f.calls = append(f.calls, coreGitCall{method, repo, params, p.UserID, p.Groups})
	f.mu.Unlock()
}

func (f *coreFakeGit) last() coreGitCall {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls[len(f.calls)-1]
}

func coreGitErr(code codes.Code, reason, msg string, detail string) error {
	md := map[string]string{}
	if detail != "" {
		md["detail"] = detail
	}
	st, _ := status.New(code, msg).WithDetails(&errdetails.ErrorInfo{Reason: reason, Domain: "webos.git", Metadata: md})
	return st.Err()
}

func (f *coreFakeGit) scripted(repo string) error {
	switch repo {
	case "user:/forbidden":
		return coreGitErr(codes.PermissionDenied, "forbidden", "permission denied", "")
	case "user:/unsafe":
		return coreGitErr(codes.FailedPrecondition, "unsafe_repo", "unsafe repository: .git/config", `{"file":".git/config","key":"core.fsmonitor","value":"x","reason":"runs programs"}`)
	case "user:/conflict":
		return coreGitErr(codes.Aborted, "conflict", "the operation resulted in conflicts", `{"files":["a.txt"],"stderr":"CONFLICT"}`)
	case "user:/dirty":
		return coreGitErr(codes.FailedPrecondition, "dirty", "dirty", "")
	case "user:/notarepo":
		return coreGitErr(codes.FailedPrecondition, "not_a_repo", "not a git repository", "")
	case "user:/failed":
		return coreGitErr(codes.FailedPrecondition, "git_failed", "fatal: bad", `{"stderr":"fatal: bad"}`)
	case "user:/timeout":
		return coreGitErr(codes.DeadlineExceeded, "timeout", "git operation timed out", "")
	case "user:/missing":
		return coreGitErr(codes.NotFound, "not_found", "not found", "")
	case "user:/internal":
		return coreGitErr(codes.Internal, "internal", "internal error", "")
	}
	return nil
}

func (f *coreFakeGit) Call(ctx context.Context, in *gitv1.CallRequest) (*gitv1.CallResponse, error) {
	f.record(ctx, in.GetMethod(), in.GetRepo(), in.GetParamsJson())
	if err := f.scripted(in.GetRepo()); err != nil {
		return nil, err
	}
	var params any
	_ = json.Unmarshal([]byte(in.GetParamsJson()), &params)
	b, _ := json.Marshal(map[string]any{"method": in.GetMethod(), "repo": in.GetRepo(), "params": params})
	return &gitv1.CallResponse{ResultJson: string(b)}, nil
}

func (f *coreFakeGit) Status(ctx context.Context, in *gitv1.StatusRequest) (*gitv1.StatusResponse, error) {
	f.record(ctx, "status", in.GetRepo(), "")
	if err := f.scripted(in.GetRepo()); err != nil {
		return nil, err
	}
	return &gitv1.StatusResponse{Branch: "main", Head: "abc", Upstream: "origin/main", Ahead: 2, Behind: 1, State: "merge",
		Files: []*gitv1.FileStatus{{Path: "a.txt", Index: ".", Worktree: "M"}, {Path: "b.txt", OrigPath: "a.txt", Index: "R", Worktree: "."}}}, nil
}

func (f *coreFakeGit) Graph(ctx context.Context, in *gitv1.GraphRequest) (*gitv1.GraphResponse, error) {
	f.record(ctx, "graph", in.GetRepo(), strings.Join([]string{in.GetRev(), in.GetAuthor(), in.GetPath()}, "|"))
	if err := f.scripted(in.GetRepo()); err != nil {
		return nil, err
	}
	return &gitv1.GraphResponse{HasTotal: in.GetAll(), Total: 2, Rows: []*gitv1.GraphRow{
		{Sha: "s2", Parents: []string{"s1"}, AuthorName: "Pat", AuthorEmail: "p@x", Time: 1700000000, Subject: "two", Lane: 0, Color: 3,
			Refs:  []*gitv1.RefLabel{{Name: "HEAD", Type: "head"}, {Name: "main", Type: "branch"}},
			Edges: []*gitv1.Edge{{From: 0, To: 0, Color: 3}}},
		{Sha: "s1", Subject: "one", Time: 1699999999},
	}}, nil
}

func (f *coreFakeGit) ReadBlob(in *gitv1.ReadBlobRequest, stream gitv1.GitService_ReadBlobServer) error {
	f.record(stream.Context(), "blob", in.GetRepo(), in.GetRev()+"|"+in.GetPath())
	if err := f.scripted(in.GetRepo()); err != nil {
		return err
	}
	var data []byte
	switch in.GetPath() {
	case "a.txt":
		data = []byte("hello\n")
	case "x.html":
		data = []byte("<script>alert(1)</script>")
	case "img.png":
		data = []byte("\x89PNG\r\n\x1a\n0000")
	case "noext":
		data = []byte("\x89PNG\r\n\x1a\nrest")
	case "empty":
	case "chunks":
		data = bytes.Repeat([]byte("0123456789"), 10000)
	case "big.bin":
		return coreGitErr(codes.OutOfRange, "too_large", "file is too large", `{"size":99999999,"limit":16777216}`)
	default:
		return coreGitErr(codes.NotFound, "not_found", "file not found", "")
	}
	if err := stream.Send(&gitv1.ReadBlobResponse{Payload: &gitv1.ReadBlobResponse_Info{Info: &gitv1.BlobInfo{Sha: "blobsha", Size: int64(len(data))}}}); err != nil {
		return err
	}
	for len(data) > 0 {
		n := min(len(data), 32<<10)
		if err := stream.Send(&gitv1.ReadBlobResponse{Payload: &gitv1.ReadBlobResponse_Data{Data: data[:n]}}); err != nil {
			return err
		}
		data = data[n:]
	}
	return nil
}

type coreGitDriver struct{ fake *coreFakeGit }

func (d *coreGitDriver) Start(_ context.Context, m *svcmgr.Manifest, _ svcmgr.StartEnv) (svcmgr.Process, error) {
	ln, err := rpc.Listen(m.Socket)
	if err != nil {
		return nil, err
	}
	srv := grpc.NewServer(rpc.ServerOptions(discardLogger())...)
	grpc_health_v1.RegisterHealthServer(srv, health.NewServer())
	gitv1.RegisterGitServiceServer(srv, d.fake)
	go srv.Serve(ln)
	return &inprocProc{srv: srv, done: make(chan struct{})}, nil
}

type coreGitEnv struct {
	g         *gateway
	alice     *client
	bob       *client
	fake      *coreFakeGit
	jobParams chan jobs.Job
}

func newCoreGitEnv(t *testing.T) *coreGitEnv {
	t.Helper()
	g := newTestGateway(t)
	ctx := context.Background()
	if err := g.auth.CreateUser(ctx, "bob", "password-bob", []string{"users", "staff"}); err != nil {
		t.Fatal(err)
	}
	startFSService(t, g.cfg)
	startSysService(t, g.cfg)

	// job-service：git.* 任務只記錄收到的 params。
	m, err := jobs.Open(ctx, filepath.Join(g.cfg.DataDir, "jobs.db"), jobs.Options{Concurrency: 2})
	if err != nil {
		t.Fatal(err)
	}
	got := make(chan jobs.Job, 8)
	for _, typ := range []string{jobs.GitCloneType, jobs.GitFetchType, jobs.GitPullType, jobs.GitPushType} {
		m.Register(typ, func(_ context.Context, j jobs.Job, _ jobs.Report) (any, error) {
			got <- j
			return map[string]bool{"ok": true}, nil
		})
	}
	if err := m.Start(ctx); err != nil {
		t.Fatal(err)
	}
	jln, err := rpc.Listen(g.cfg.SocketPath("job"))
	if err != nil {
		t.Fatal(err)
	}
	jsrv := grpc.NewServer(rpc.ServerOptions(discardLogger())...)
	jobv1.RegisterJobServiceServer(jsrv, jobs.NewGRPCServer(m, discardLogger()))
	go jsrv.Serve(jln)
	t.Cleanup(func() { m.Close(); jsrv.Stop() })

	// service-manager：git-service 由行程內的 gRPC 伺服器扮演。
	fake := &coreFakeGit{}
	mgr, err := svcmgr.New([]*svcmgr.Manifest{testManifest(g.cfg, "git-service", []string{"git"}, 24)}, svcmgr.Options{
		Drivers:        map[string]svcmgr.Driver{svcmgr.RuntimeProcess: &coreGitDriver{fake: fake}},
		MemoryBudgetMB: 1000, PollInterval: 10 * time.Millisecond, ReapInterval: 20 * time.Millisecond, SampleInterval: time.Hour,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(mgr.Close)
	ln, err := rpc.Listen(g.cfg.SocketPath("svcmgr"))
	if err != nil {
		t.Fatal(err)
	}
	srv := grpc.NewServer(rpc.ServerOptions(discardLogger())...)
	smv1.RegisterServiceManagerServiceServer(srv, svcmgr.NewServer(mgr, discardLogger()))
	go srv.Serve(svcmgr.PeerCredListener(ln, svcmgr.DefaultAllowedUIDs()...))
	t.Cleanup(srv.Stop)
	conn, err := rpc.Dial(g.cfg.SocketPath("svcmgr"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	g.svc = smv1.NewServiceManagerServiceClient(conn)
	g.services = svcmgr.NewServiceClient(g.svc)
	t.Cleanup(g.services.Close)

	hs := httptest.NewServer(g.handler())
	t.Cleanup(hs.Close)
	e := &coreGitEnv{g: g, alice: newClient(t, hs), bob: newClient(t, hs), fake: fake, jobParams: got}
	e.alice.login("alice")
	e.bob.login("bob")
	return e
}

type coreErrBody struct {
	Error   string         `json:"error"`
	Message string         `json:"message"`
	Detail  map[string]any `json:"detail"`
}

func TestGitStatusAndGraphTypedEndpoints(t *testing.T) {
	e := newCoreGitEnv(t)
	resp := e.alice.do(http.MethodGet, "/api/git/status?repo=user:/p", nil)
	expectStatus(t, resp, http.StatusOK)
	st := decode[map[string]any](t, resp)
	if st["branch"] != "main" || st["upstream"] != "origin/main" || st["ahead"].(float64) != 2 || st["state"] != "merge" || st["detached"] != false {
		t.Fatalf("status = %v", st)
	}
	files := st["files"].([]any)
	if len(files) != 2 || files[1].(map[string]any)["orig_path"] != "a.txt" {
		t.Fatalf("files = %v", files)
	}
	if _, has := files[0].(map[string]any)["orig_path"]; has {
		t.Fatal("empty orig_path must be omitted")
	}
	if c := e.fake.last(); c.User != "alice" || c.Repo != "user:/p" {
		t.Fatalf("principal/repo not propagated: %+v", c)
	}
	e.bob.do(http.MethodGet, "/api/git/status?repo=user:/p", nil).Body.Close()
	if c := e.fake.last(); c.User != "bob" || strings.Join(c.Groups, ",") != "staff,users" {
		t.Fatalf("bob principal: %+v", c)
	}

	resp = e.alice.do(http.MethodGet, "/api/git/graph?repo=user:/p&all=1&skip=5&limit=10&author=pat&path=src", nil)
	expectStatus(t, resp, http.StatusOK)
	g := decode[map[string]any](t, resp)
	rows := g["rows"].([]any)
	r0 := rows[0].(map[string]any)
	if g["total"].(float64) != 2 || len(rows) != 2 || r0["lane"].(float64) != 0 || r0["color"].(float64) != 3 ||
		r0["time"] != "2023-11-14T22:13:20Z" || r0["author"].(map[string]any)["email"] != "p@x" {
		t.Fatalf("graph = %v", g)
	}
	if edges := r0["edges"].([]any); len(edges) != 1 || edges[0].(map[string]any)["color"].(float64) != 3 {
		t.Fatalf("edges = %v", r0["edges"])
	}
	if refs := r0["refs"].([]any); len(refs) != 2 || refs[0].(map[string]any)["type"] != "head" {
		t.Fatalf("refs = %v", r0["refs"])
	}
	if r1 := rows[1].(map[string]any); r1["parents"] == nil || r1["edges"] == nil || r1["refs"] == nil {
		t.Fatalf("empty arrays must be [] not null: %v", r1)
	}
	if c := e.fake.last(); c.Params != "|pat|src" {
		t.Fatalf("graph params: %+v", c)
	}
	expectStatus(t, e.alice.do(http.MethodGet, "/api/git/graph?repo=user:/p&limit=abc", nil), http.StatusBadRequest)
}

func TestGitGenericReadEndpoints(t *testing.T) {
	e := newCoreGitEnv(t)
	check := func(path, wantMethod string, wantParams map[string]any) {
		t.Helper()
		resp := e.alice.do(http.MethodGet, path, nil)
		expectStatus(t, resp, http.StatusOK)
		got := decode[map[string]any](t, resp)
		if got["method"] != wantMethod || got["repo"] != "user:/p" {
			t.Fatalf("%s → %v", path, got)
		}
		b1, _ := json.Marshal(got["params"])
		b2, _ := json.Marshal(wantParams)
		if string(b1) != string(b2) {
			t.Fatalf("%s params = %s, want %s", path, b1, b2)
		}
	}
	check("/api/git/refs?repo=user:/p", "refs", map[string]any{})
	check("/api/git/commit?repo=user:/p&rev=v1", "commit", map[string]any{"rev": "v1"})
	check("/api/git/diff?repo=user:/p&mode=range&base=v1&rev=v2&path=a.txt&context=5&ignore_ws=1", "diff",
		map[string]any{"mode": "range", "base": "v1", "rev": "v2", "path": "a.txt", "context": 5, "ignore_ws": true})
	check("/api/git/tree?repo=user:/p&rev=v1&path=src", "tree", map[string]any{"rev": "v1", "path": "src"})
	check("/api/git/blame?repo=user:/p&path=a.txt", "blame", map[string]any{"path": "a.txt"})
	check("/api/git/filelog?repo=user:/p&path=a.txt&limit=5&skip=2", "filelog", map[string]any{"path": "a.txt", "limit": 5, "skip": 2})
	check("/api/git/search?repo=user:/p&q=x&type=pickaxe&limit=9", "search", map[string]any{"q": "x", "type": "pickaxe", "limit": 9})
	check("/api/git/resolve?repo=user:/p&rev=HEAD~2", "resolve", map[string]any{"rev": "HEAD~2"})
	check("/api/git/remotes?repo=user:/p", "remotes", map[string]any{})
	check("/api/git/submodules?repo=user:/p", "submodules", map[string]any{})
	check("/api/git/gitignore?repo=user:/p", "gitignore", map[string]any{})
	check("/api/git/conflict?repo=user:/p&path=a.txt", "conflict", map[string]any{"path": "a.txt"})
	// 未列出的查詢參數不會轉送（不能夾帶 git-service 的內部欄位）。
	check("/api/git/commit?repo=user:/p&rev=v1&amend=1&x=y", "commit", map[string]any{"rev": "v1"})

	for _, bad := range []string{"/api/git/refs", "/api/git/commit?repo=", "/api/git/diff?repo=user:/p&context=x", "/api/git/file?repo=user:/p", "/api/git/status", "/api/git/graph"} {
		resp := e.alice.do(http.MethodGet, bad, nil)
		expectStatus(t, resp, http.StatusBadRequest)
		if b := decode[coreErrBody](t, resp); b.Error != "bad_request" || b.Message == "" {
			t.Fatalf("%s body = %+v", bad, b)
		}
	}
}

func TestGitErrorMapping(t *testing.T) {
	e := newCoreGitEnv(t)
	cases := []struct {
		repo   string
		status int
		code   string
	}{
		{"user:/forbidden", 403, "forbidden"}, {"user:/unsafe", 409, "unsafe_repo"}, {"user:/conflict", 409, "conflict"},
		{"user:/dirty", 409, "dirty"}, {"user:/notarepo", 409, "not_a_repo"}, {"user:/failed", 422, "git_failed"},
		{"user:/timeout", 504, "timeout"}, {"user:/missing", 404, "not_found"}, {"user:/internal", 500, "internal"},
	}
	for _, c := range cases {
		for _, path := range []string{"/api/git/refs?repo=" + c.repo, "/api/git/status?repo=" + c.repo, "/api/git/graph?repo=" + c.repo, "/api/git/file?repo=" + c.repo + "&path=a.txt"} {
			resp := e.alice.do(http.MethodGet, path, nil)
			expectStatus(t, resp, c.status)
			if b := decode[coreErrBody](t, resp); b.Error != c.code || b.Message == "" {
				t.Fatalf("%s: %+v", path, b)
			}
		}
	}
	resp := e.alice.do(http.MethodGet, "/api/git/refs?repo=user:/unsafe", nil)
	b := decode[coreErrBody](t, resp)
	if b.Detail["file"] != ".git/config" || b.Detail["key"] != "core.fsmonitor" || b.Detail["reason"] != "runs programs" {
		t.Fatalf("unsafe_repo detail = %v", b.Detail)
	}
	resp = e.alice.do(http.MethodPost, "/api/git/merge", map[string]any{"repo": "user:/conflict", "rev": "x"})
	expectStatus(t, resp, http.StatusConflict)
	if b := decode[coreErrBody](t, resp); b.Error != "conflict" || b.Detail["files"].([]any)[0] != "a.txt" {
		t.Fatalf("conflict = %+v", b)
	}
	// 內部錯誤不外洩訊息
	resp = e.alice.do(http.MethodGet, "/api/git/refs?repo=user:/internal", nil)
	if b := decode[coreErrBody](t, resp); b.Message != "internal error" {
		t.Fatalf("internal message = %q", b.Message)
	}
}

func TestGitPostEndpoints(t *testing.T) {
	e := newCoreGitEnv(t)
	for path, method := range map[string]string{
		"/api/git/stage": "stage", "/api/git/unstage": "unstage", "/api/git/discard": "discard", "/api/git/stage-patch": "stage-patch",
		"/api/git/commit": "commit/create", "/api/git/checkout": "checkout", "/api/git/branch/create": "branch/create",
		"/api/git/branch/delete": "branch/delete", "/api/git/branch/rename": "branch/rename", "/api/git/tag/create": "tag/create",
		"/api/git/tag/delete": "tag/delete", "/api/git/merge": "merge", "/api/git/rebase": "rebase", "/api/git/cherry-pick": "cherry-pick",
		"/api/git/revert": "revert", "/api/git/reset": "reset", "/api/git/stash": "stash", "/api/git/continue": "continue",
		"/api/git/abort": "abort", "/api/git/skip": "skip", "/api/git/resolve": "resolve/write", "/api/git/gitignore": "gitignore/put",
		"/api/git/remote/add": "remote/add", "/api/git/remote/remove": "remote/remove", "/api/git/remote/set-url": "remote/set-url",
		"/api/git/init": "init", "/api/git/quarantine": "quarantine",
	} {
		resp := e.alice.do(http.MethodPost, path, map[string]any{"repo": "user:/p", "message": "m", "paths": []string{"a"}})
		expectStatus(t, resp, http.StatusOK)
		got := decode[map[string]any](t, resp)
		if got["method"] != method || got["repo"] != "user:/p" {
			t.Fatalf("%s → %v", path, got)
		}
		p := got["params"].(map[string]any)
		if _, has := p["repo"]; has || p["message"] != "m" {
			t.Fatalf("%s params = %v (repo must be removed, the rest forwarded)", path, p)
		}
	}
	// PUT /api/git/gitignore 也可以
	resp := e.alice.do(http.MethodPut, "/api/git/gitignore", map[string]any{"repo": "user:/p", "content": "x"})
	expectStatus(t, resp, http.StatusOK)
	if got := decode[map[string]any](t, resp); got["method"] != "gitignore/put" {
		t.Fatalf("%v", got)
	}
	// 缺 repo、不是物件、非 JSON
	expectStatus(t, e.alice.do(http.MethodPost, "/api/git/stage", map[string]any{"paths": []string{"a"}}), http.StatusBadRequest)
	expectStatus(t, e.alice.do(http.MethodPost, "/api/git/stage", []int{1}), http.StatusBadRequest)
	expectStatus(t, e.alice.do(http.MethodPost, "/api/git/stage", map[string]any{"repo": 5}), http.StatusBadRequest)
	// 大的 patch（超過一般 JSON 上限 64 KiB）可以通過
	big := strings.Repeat("+x\n", 100000)
	resp = e.alice.do(http.MethodPost, "/api/git/stage-patch", map[string]any{"repo": "user:/p", "patch": big})
	expectStatus(t, resp, http.StatusOK)
	resp = e.alice.do(http.MethodPost, "/api/git/stage-patch", map[string]any{"repo": "user:/p", "patch": strings.Repeat("x", 3<<20)})
	expectStatus(t, resp, http.StatusBadRequest)
}

func TestGitRequiresSessionAndCSRFHeader(t *testing.T) {
	e := newCoreGitEnv(t)
	anon := newClient(t, httptest.NewServer(e.g.handler()))
	expectStatus(t, anon.do(http.MethodGet, "/api/git/refs?repo=user:/p", nil), http.StatusUnauthorized)
	expectStatus(t, anon.do(http.MethodPost, "/api/git/stage", map[string]any{"repo": "user:/p"}), http.StatusUnauthorized)
	// 變更狀態的請求沒有 X-Requested-With → 拒絕
	req, _ := http.NewRequest(http.MethodPost, e.alice.base+"/api/git/stage", strings.NewReader(`{"repo":"user:/p","paths":["a"]}`))
	req.Header.Set("Content-Type", "application/json")
	resp, err := e.alice.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("POST without X-Requested-With = %d", resp.StatusCode)
	}
	n := len(e.fake.calls)
	if n != 0 {
		t.Fatalf("rejected requests reached git-service (%d calls)", n)
	}
}

func TestGitFileEndpoint(t *testing.T) {
	e := newCoreGitEnv(t)
	get := func(q string) (*http.Response, []byte) {
		resp := e.alice.do(http.MethodGet, "/api/git/file?repo=user:/p&"+q, nil)
		b, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		return resp, b
	}
	resp, b := get("rev=v1&path=a.txt")
	if resp.StatusCode != 200 || string(b) != "hello\n" || resp.Header.Get("X-Git-Blob-Sha") != "blobsha" ||
		!strings.HasPrefix(resp.Header.Get("Content-Type"), "text/plain") || resp.Header.Get("Content-Length") != "6" {
		t.Fatalf("a.txt: %d %q %v", resp.StatusCode, b, resp.Header)
	}
	if c := e.fake.last(); c.Params != "v1|a.txt" {
		t.Fatalf("rev/path not forwarded: %+v", c)
	}
	if resp.Header.Get("Content-Disposition") != "" {
		t.Fatal("inline by default")
	}
	if !strings.Contains(resp.Header.Get("Content-Security-Policy"), "sandbox") || resp.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("missing hardening headers: %v", resp.Header)
	}
	// HTML 不能以 text/html 提供（同源 XSS）
	resp, b = get("rev=v1&path=x.html")
	if ct := resp.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/plain") || string(b) != "<script>alert(1)</script>" {
		t.Fatalf("x.html served as %q", ct)
	}
	resp, _ = get("rev=v1&path=img.png")
	if resp.Header.Get("Content-Type") != "image/png" {
		t.Fatalf("png type = %q", resp.Header.Get("Content-Type"))
	}
	resp, _ = get("rev=v1&path=noext")
	if resp.Header.Get("Content-Type") != "image/png" {
		t.Fatalf("sniffed type = %q", resp.Header.Get("Content-Type"))
	}
	resp, _ = get("rev=v1&path=a.txt&download=1")
	if cd := resp.Header.Get("Content-Disposition"); !strings.HasPrefix(cd, "attachment") || !strings.Contains(cd, "a.txt") {
		t.Fatalf("download disposition = %q", cd)
	}
	resp, b = get("path=empty")
	if resp.StatusCode != 200 || len(b) != 0 || resp.Header.Get("Content-Length") != "0" {
		t.Fatalf("empty: %d %d", resp.StatusCode, len(b))
	}
	resp, b = get("path=chunks")
	if resp.StatusCode != 200 || len(b) != 100000 || !bytes.Equal(b, bytes.Repeat([]byte("0123456789"), 10000)) {
		t.Fatalf("multi-chunk file: %d len=%d", resp.StatusCode, len(b))
	}
	resp, b = get("path=big.bin")
	if resp.StatusCode != http.StatusRequestEntityTooLarge {
		t.Fatalf("too large status = %d", resp.StatusCode)
	}
	var eb coreErrBody
	json.Unmarshal(b, &eb)
	if eb.Error != "too_large" || eb.Detail["limit"].(float64) != 16777216 {
		t.Fatalf("too_large body = %s", b)
	}
	resp, _ = get("path=ghost")
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("missing file = %d", resp.StatusCode)
	}
}

func TestGitBackgroundJobEndpoints(t *testing.T) {
	e := newCoreGitEnv(t)
	next := func() jobs.Job {
		t.Helper()
		select {
		case j := <-e.jobParams:
			return j
		case <-time.After(5 * time.Second):
			t.Fatal("job did not run")
			return jobs.Job{}
		}
	}
	for path, typ := range map[string]string{"/api/git/clone": "git.clone", "/api/git/fetch": "git.fetch", "/api/git/pull": "git.pull", "/api/git/push": "git.push"} {
		body := map[string]any{"repo": "user:/p", "url": "user:/o.git", "dest": "user:/d", "groups": []string{"admin"}, "credential_id": "c1"}
		resp := e.bob.do(http.MethodPost, path, body)
		expectStatus(t, resp, http.StatusAccepted)
		id := decode[map[string]string](t, resp)["job_id"]
		if id == "" {
			t.Fatalf("%s: no job_id", path)
		}
		j := next()
		if j.Type != typ || j.Owner != "bob" || j.ID != id {
			t.Fatalf("%s: job = %+v", path, j)
		}
		var p map[string]any
		json.Unmarshal(j.Params, &p)
		groups, _ := p["groups"].([]any)
		if len(groups) != 2 || groups[0] != "staff" || groups[1] != "users" {
			t.Fatalf("%s: groups must come from the session, got %v", path, p["groups"])
		}
		if p["credential_id"] != "c1" || (typ == "git.clone" && p["dest"] != "user:/d") {
			t.Fatalf("%s: params = %v", path, p)
		}
		// 任務可以經既有的 /api/jobs/{id} 查詢，且只有擁有者看得到
		expectStatus(t, e.bob.do(http.MethodGet, "/api/jobs/"+id, nil), http.StatusOK)
		expectStatus(t, e.alice.do(http.MethodGet, "/api/jobs/"+id, nil), http.StatusNotFound)
	}
	// 必要欄位
	for path, body := range map[string]map[string]any{
		"/api/git/clone": {"dest": "user:/d"}, "/api/git/fetch": {"remote": "origin"}, "/api/git/pull": {}, "/api/git/push": {"repo": ""},
	} {
		resp := e.alice.do(http.MethodPost, path, body)
		expectStatus(t, resp, http.StatusBadRequest)
		if b := decode[coreErrBody](t, resp); b.Error != "bad_request" {
			t.Fatalf("%s: %+v", path, b)
		}
	}
	// 經通用的 /api/jobs 提交 git.* 任務時，使用者提供的 groups 同樣被覆寫
	resp := e.bob.do(http.MethodPost, "/api/jobs", map[string]any{"type": "git.fetch", "params": map[string]any{"repo": "user:/p", "groups": []string{"admin"}}})
	expectStatus(t, resp, http.StatusAccepted)
	var p map[string]any
	json.Unmarshal(next().Params, &p)
	if g, _ := p["groups"].([]any); len(g) != 2 || g[0] == "admin" {
		t.Fatalf("generic submit groups = %v", p["groups"])
	}
	_ = common.AdminGroup
	_ = bytes.MinRead
}

func TestGitEndpointsWithoutServiceManager(t *testing.T) {
	g := newTestGateway(t)
	startFSService(t, g.cfg)
	startSysService(t, g.cfg)
	startJobService(t, g.cfg)
	hs := httptest.NewServer(g.handler())
	t.Cleanup(hs.Close)
	c := newClient(t, hs)
	c.login("alice")
	resp := c.do(http.MethodGet, "/api/git/refs?repo=user:/p", nil)
	expectStatus(t, resp, http.StatusServiceUnavailable)
	if b := decode[coreErrBody](t, resp); b.Error != "unavailable" {
		t.Fatalf("%+v", b)
	}
}
