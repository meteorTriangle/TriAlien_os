package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	gitv1 "webos/internal/pb/webos/git/v1"
	"webos/internal/rpc"
)

type fakeCall struct {
	method string
	user   string // 空字串＝沒有呼叫者身分
	req    any
}

// fakeGit 同時實作 SyncService 與 CredentialService；回應可程式化。
type fakeGit struct {
	gitv1.UnimplementedSyncServiceServer
	mu     sync.Mutex
	calls  []fakeCall
	fail   error                            // 非 nil 時所有方法回傳它
	events map[string]chan *gitv1.SyncEvent // 依使用者
}

func (f *fakeGit) record(ctx context.Context, method string, req any) error {
	user := ""
	if p, ok := rpc.PrincipalFromContext(ctx); ok {
		user = p.UserID
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, fakeCall{method, user, req})
	return f.fail
}

func (f *fakeGit) last(method string) (fakeCall, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for i := len(f.calls) - 1; i >= 0; i-- {
		if f.calls[i].method == method {
			return f.calls[i], true
		}
	}
	return fakeCall{}, false
}

func (f *fakeGit) count(method string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, c := range f.calls {
		if c.method == method {
			n++
		}
	}
	return n
}

func sampleSync(id string) *gitv1.SyncInfo {
	return &gitv1.SyncInfo{Id: id, Name: "proj", Url: "https://example.com/a.git", Dest: "user:/p", Mode: "track", Branch: "main", IntervalSeconds: 300,
		AutoPull: true, Webhook: true, State: "idle", Head: "abc", RemoteHead: "abc", Created: timestamppb.New(time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)),
		LastChecked: timestamppb.New(time.Date(2026, 1, 2, 3, 5, 5, 0, time.UTC))}
}

func (f *fakeGit) Create(ctx context.Context, r *gitv1.SyncCreateRequest) (*gitv1.SyncCreateResponse, error) {
	if err := f.record(ctx, "sync.Create", r); err != nil {
		return nil, err
	}
	secret := ""
	if r.GetWebhook() {
		secret = "the-one-time-secret"
	}
	return &gitv1.SyncCreateResponse{Sync: sampleSync("0123456789abcdef"), WebhookSecret: secret}, nil
}

func (f *fakeGit) List(ctx context.Context, r *gitv1.SyncListRequest) (*gitv1.SyncListResponse, error) {
	if err := f.record(ctx, "sync.List", r); err != nil {
		return nil, err
	}
	return &gitv1.SyncListResponse{Syncs: []*gitv1.SyncInfo{sampleSync("0123456789abcdef")}}, nil
}

func (f *fakeGit) Update(ctx context.Context, r *gitv1.SyncUpdateRequest) (*gitv1.SyncUpdateResponse, error) {
	if err := f.record(ctx, "sync.Update", r); err != nil {
		return nil, err
	}
	return &gitv1.SyncUpdateResponse{Sync: sampleSync(r.GetId())}, nil
}

func (f *fakeGit) Delete(ctx context.Context, r *gitv1.SyncDeleteRequest) (*gitv1.SyncDeleteResponse, error) {
	if err := f.record(ctx, "sync.Delete", r); err != nil {
		return nil, err
	}
	return &gitv1.SyncDeleteResponse{}, nil
}

func (f *fakeGit) SyncNow(ctx context.Context, r *gitv1.SyncNowRequest) (*gitv1.SyncNowResponse, error) {
	if err := f.record(ctx, "sync.Now", r); err != nil {
		return nil, err
	}
	return &gitv1.SyncNowResponse{Sync: sampleSync(r.GetId())}, nil
}

func (f *fakeGit) History(ctx context.Context, r *gitv1.SyncHistoryRequest) (*gitv1.SyncHistoryResponse, error) {
	if err := f.record(ctx, "sync.History", r); err != nil {
		return nil, err
	}
	return &gitv1.SyncHistoryResponse{Events: []*gitv1.SyncHistoryEntry{{Time: timestamppb.New(time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)),
		Trigger: "poll", OldHead: "a", NewHead: "b", NewCommits: 2, Result: "updated"}}}, nil
}

func (f *fakeGit) Webhook(ctx context.Context, r *gitv1.SyncWebhookRequest) (*gitv1.SyncWebhookResponse, error) {
	if err := f.record(ctx, "sync.Webhook", r); err != nil {
		return nil, err
	}
	if r.GetGitlabToken() != "good-token" {
		return nil, status.Error(codes.PermissionDenied, "webhook not accepted")
	}
	return &gitv1.SyncWebhookResponse{}, nil
}

func (f *fakeGit) OwnerRemoved(ctx context.Context, r *gitv1.SyncOwnerRemovedRequest) (*gitv1.SyncOwnerRemovedResponse, error) {
	if err := f.record(ctx, "sync.OwnerRemoved", r); err != nil {
		return nil, err
	}
	return &gitv1.SyncOwnerRemovedResponse{}, nil
}

func (f *fakeGit) SubscribeEvents(_ *gitv1.SyncSubscribeRequest, st grpc.ServerStreamingServer[gitv1.SyncEvent]) error {
	p, _ := rpc.PrincipalFromContext(st.Context())
	f.mu.Lock()
	ch := f.events[p.UserID]
	f.mu.Unlock()
	if err := st.SendHeader(metadata.MD{}); err != nil {
		return err
	}
	for {
		select {
		case <-st.Context().Done():
			return nil
		case ev := <-ch:
			if err := st.Send(ev); err != nil {
				return err
			}
		}
	}
}

type fakeCred struct {
	gitv1.UnimplementedCredentialServiceServer
	f *fakeGit
}

func (c fakeCred) List(ctx context.Context, r *gitv1.CredListRequest) (*gitv1.CredListResponse, error) {
	if err := c.f.record(ctx, "cred.List", r); err != nil {
		return nil, err
	}
	return &gitv1.CredListResponse{Credentials: []*gitv1.CredInfo{{Id: "c1", Label: "gh", Kind: "https-token", Host: "github.com", Username: "me",
		Created: timestamppb.New(time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC))}}}, nil
}

func (c fakeCred) Create(ctx context.Context, r *gitv1.CredCreateRequest) (*gitv1.CredCreateResponse, error) {
	if err := c.f.record(ctx, "cred.Create", r); err != nil {
		return nil, err
	}
	return &gitv1.CredCreateResponse{Credential: &gitv1.CredInfo{Id: "c2", Label: r.GetLabel(), Kind: r.GetKind(), Host: r.GetHost(), Username: r.GetUsername(),
		Created: timestamppb.New(time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC))}}, nil
}

func (c fakeCred) GenerateSSH(ctx context.Context, r *gitv1.CredGenerateSSHRequest) (*gitv1.CredCreateResponse, error) {
	if err := c.f.record(ctx, "cred.Generate", r); err != nil {
		return nil, err
	}
	return &gitv1.CredCreateResponse{Credential: &gitv1.CredInfo{Id: "c3", Label: r.GetLabel(), Kind: "ssh-key", Fingerprint: "SHA256:abc",
		PublicKey: "ssh-ed25519 AAAA", Created: timestamppb.New(time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC))}}, nil
}

func (c fakeCred) Delete(ctx context.Context, r *gitv1.CredDeleteRequest) (*gitv1.CredDeleteResponse, error) {
	if err := c.f.record(ctx, "cred.Delete", r); err != nil {
		return nil, err
	}
	return &gitv1.CredDeleteResponse{}, nil
}

func (c fakeCred) GetIdentity(ctx context.Context, r *gitv1.CredGetIdentityRequest) (*gitv1.CredIdentity, error) {
	if err := c.f.record(ctx, "id.Get", r); err != nil {
		return nil, err
	}
	return &gitv1.CredIdentity{Name: "alice", Email: "alice@webos.local"}, nil
}

func (c fakeCred) SetIdentity(ctx context.Context, r *gitv1.CredIdentity) (*gitv1.CredIdentity, error) {
	if err := c.f.record(ctx, "id.Set", r); err != nil {
		return nil, err
	}
	return r, nil
}

// startFakeGit 在 git socket 上啟動假的 git-service，並把 Gateway 接上它。
func startFakeGit(t *testing.T, g *gateway) *fakeGit {
	t.Helper()
	f := &fakeGit{events: map[string]chan *gitv1.SyncEvent{"alice": make(chan *gitv1.SyncEvent, 8), "bob": make(chan *gitv1.SyncEvent, 8)}}
	ln, err := rpc.Listen(g.cfg.SocketPath("git"))
	if err != nil {
		t.Fatal(err)
	}
	srv := grpc.NewServer(rpc.ServerOptions(discardLogger())...)
	gitv1.RegisterSyncServiceServer(srv, f)
	gitv1.RegisterCredentialServiceServer(srv, fakeCred{f: f})
	go srv.Serve(ln)
	t.Cleanup(srv.Stop)
	conn, err := rpc.Dial(g.cfg.SocketPath("git"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	g.gitsync = newGitSyncClients(conn, 30)
	return f
}

func gitEnv(t *testing.T) (*gateway, *fakeGit, *httptest.Server, *client, *client) {
	t.Helper()
	g := newTestGateway(t)
	if err := g.auth.CreateUser(context.Background(), "bob", "password-bob", nil); err != nil {
		t.Fatal(err)
	}
	f := startFakeGit(t, g)
	srv := httptest.NewServer(g.handler())
	t.Cleanup(srv.Close)
	a, b := newClient(t, srv), newClient(t, srv)
	a.login("alice")
	b.login("bob")
	return g, f, srv, a, b
}

func bodyString(t *testing.T, resp *http.Response) string {
	t.Helper()
	b, _ := io.ReadAll(resp.Body)
	return string(b)
}

func TestGitSyncRequiresLoginAndCSRFHeader(t *testing.T) {
	_, f, srv, a, _ := gitEnv(t)
	anon := newClient(t, srv)
	for _, tc := range []struct{ method, path string }{
		{"GET", "/api/git/credentials"}, {"POST", "/api/git/credentials"}, {"POST", "/api/git/credentials/ssh/generate"},
		{"DELETE", "/api/git/credentials/x"}, {"GET", "/api/git/identity"}, {"PUT", "/api/git/identity"},
		{"POST", "/api/git/sync"}, {"GET", "/api/git/sync"}, {"PATCH", "/api/git/sync/x"}, {"DELETE", "/api/git/sync/x"},
		{"POST", "/api/git/sync/x/now"}, {"GET", "/api/git/sync/x/history"},
	} {
		expectStatus(t, anon.do(tc.method, tc.path, nil), http.StatusUnauthorized)
		if tc.method != "GET" {
			req, _ := http.NewRequest(tc.method, a.base+tc.path, strings.NewReader("{}"))
			resp, err := a.c.Do(req) // 登入但沒有 X-Requested-With
			if err != nil {
				t.Fatal(err)
			}
			expectStatus(t, resp, http.StatusForbidden)
			resp.Body.Close()
		}
	}
	if f.count("sync.List")+f.count("cred.List")+f.count("sync.Create") != 0 {
		t.Fatal("unauthenticated requests reached git-service")
	}
}

func TestGitCredentialEndpoints(t *testing.T) {
	_, f, _, a, _ := gitEnv(t)
	resp := a.do("POST", "/api/git/credentials", map[string]string{"kind": "https-token", "label": "gh", "host": "github.com", "username": "me", "secret": "SECRET-TOKEN-1"})
	expectStatus(t, resp, http.StatusCreated)
	body := bodyString(t, resp)
	if strings.Contains(body, "SECRET-TOKEN-1") || strings.Contains(body, "secret") {
		t.Fatalf("response echoes the secret: %s", body)
	}
	c, _ := f.last("cred.Create")
	if c.user != "alice" || c.req.(*gitv1.CredCreateRequest).GetSecret() != "SECRET-TOKEN-1" || c.req.(*gitv1.CredCreateRequest).GetHost() != "github.com" {
		t.Fatalf("forwarded request: %+v", c)
	}
	var created gitCredJSON
	_ = json.Unmarshal([]byte(body), &created)
	if created.ID != "c2" || created.Kind != "https-token" || created.Created != "2026-01-02T03:04:05Z" {
		t.Fatalf("created: %+v", created)
	}
	list := decode[struct{ Credentials []gitCredJSON }](t, a.do("GET", "/api/git/credentials", nil))
	if len(list.Credentials) != 1 || list.Credentials[0].Host != "github.com" {
		t.Fatalf("list: %+v", list)
	}
	gen := a.do("POST", "/api/git/credentials/ssh/generate", map[string]string{"label": "deploy"})
	expectStatus(t, gen, http.StatusCreated)
	g := decode[gitCredJSON](t, gen)
	if g.PublicKey != "ssh-ed25519 AAAA" || g.Fingerprint != "SHA256:abc" || g.Kind != "ssh-key" {
		t.Fatalf("generated: %+v", g)
	}
	expectStatus(t, a.do("DELETE", "/api/git/credentials/c2", nil), http.StatusNoContent)
	if d, _ := f.last("cred.Delete"); d.user != "alice" || d.req.(*gitv1.CredDeleteRequest).GetId() != "c2" {
		t.Fatalf("delete: %+v", d)
	}
	// 未知欄位與過大的本文被擋在 Gateway。
	bad := a.do("POST", "/api/git/credentials", map[string]string{"kind": "https-token", "bogus": "x"})
	expectStatus(t, bad, http.StatusBadRequest)
	var eb gitErrorBody
	_ = json.Unmarshal([]byte(bodyString(t, bad)), &eb)
	if eb.Error != "bad_request" || eb.Message == "" {
		t.Fatalf("error format: %+v", eb)
	}
	big := a.do("POST", "/api/git/credentials", bytes.Repeat([]byte("a"), 100<<10))
	expectStatus(t, big, http.StatusBadRequest)
	// identity
	id := decode[map[string]string](t, a.do("GET", "/api/git/identity", nil))
	if id["name"] != "alice" || id["email"] != "alice@webos.local" {
		t.Fatalf("identity: %v", id)
	}
	put := decode[map[string]string](t, a.do("PUT", "/api/git/identity", map[string]string{"name": "A", "email": "a@b.c"}))
	if put["name"] != "A" || put["email"] != "a@b.c" {
		t.Fatalf("identity put: %v", put)
	}
}

func TestGitSyncEndpoints(t *testing.T) {
	_, f, _, a, b := gitEnv(t)
	resp := a.do("POST", "/api/git/sync", map[string]any{"name": "proj", "url": "https://example.com/a.git", "dest": "user:/p", "mode": "track",
		"interval_seconds": 300, "auto_pull": true, "webhook": true, "credential_id": "c1", "branch": "main"})
	expectStatus(t, resp, http.StatusAccepted)
	created := decode[map[string]any](t, resp)
	if created["webhook_secret"] != "the-one-time-secret" || created["id"] != "0123456789abcdef" || created["state"] != "idle" || created["last_checked"] != "2026-01-02T03:05:05Z" {
		t.Fatalf("create response: %v", created)
	}
	if _, ok := created["last_synced"]; ok {
		t.Fatal("zero timestamps must be omitted")
	}
	req, _ := f.last("sync.Create")
	cr := req.req.(*gitv1.SyncCreateRequest)
	if req.user != "alice" || cr.GetName() != "proj" || cr.GetMode() != "track" || cr.GetIntervalSeconds() != 300 || !cr.GetAutoPull() || !cr.GetWebhook() || cr.GetCredentialId() != "c1" {
		t.Fatalf("forwarded create: %+v", cr)
	}
	list := decode[struct{ Syncs []map[string]any }](t, a.do("GET", "/api/git/sync", nil))
	if len(list.Syncs) != 1 || list.Syncs[0]["name"] != "proj" {
		t.Fatalf("list: %+v", list)
	}
	if _, leaked := list.Syncs[0]["webhook_secret"]; leaked {
		t.Fatal("list returned a webhook secret")
	}
	// PATCH：只轉發有給的欄位（optional 語意），包含明確的 false／空字串。
	expectStatus(t, a.do("PATCH", "/api/git/sync/0123456789abcdef", map[string]any{"paused": true, "auto_pull": false, "credential_id": ""}), http.StatusOK)
	u, _ := f.last("sync.Update")
	ur := u.req.(*gitv1.SyncUpdateRequest)
	if ur.GetId() != "0123456789abcdef" || ur.Paused == nil || !*ur.Paused || ur.AutoPull == nil || *ur.AutoPull || ur.CredentialId == nil || *ur.CredentialId != "" ||
		ur.Name != nil || ur.IntervalSeconds != nil || ur.Branch != nil {
		t.Fatalf("patch mapping: %+v", ur)
	}
	expectStatus(t, a.do("POST", "/api/git/sync/0123456789abcdef/now", nil), http.StatusAccepted)
	h := decode[struct{ Events []map[string]any }](t, a.do("GET", "/api/git/sync/0123456789abcdef/history", nil))
	if len(h.Events) != 1 || h.Events[0]["result"] != "updated" || h.Events[0]["new_commits"] != float64(2) || h.Events[0]["trigger"] != "poll" {
		t.Fatalf("history: %+v", h)
	}
	expectStatus(t, a.do("DELETE", "/api/git/sync/0123456789abcdef?delete_files=1", nil), http.StatusNoContent)
	if d, _ := f.last("sync.Delete"); !d.req.(*gitv1.SyncDeleteRequest).GetDeleteFiles() {
		t.Fatal("delete_files not forwarded")
	}
	expectStatus(t, a.do("DELETE", "/api/git/sync/abc", nil), http.StatusNoContent)
	if d, _ := f.last("sync.Delete"); d.req.(*gitv1.SyncDeleteRequest).GetDeleteFiles() {
		t.Fatal("delete_files set without the flag")
	}
	// 每個請求都以各自登入者的身分轉發。
	b.do("GET", "/api/git/sync", nil)
	if l, _ := f.last("sync.List"); l.user != "bob" {
		t.Fatalf("bob's request forwarded as %q", l.user)
	}
}

func TestGitSyncErrorMapping(t *testing.T) {
	_, f, _, a, _ := gitEnv(t)
	cases := []struct {
		err    error
		status int
		code   string
	}{
		{status.Error(codes.InvalidArgument, "bad url"), 400, "bad_request"},
		{status.Error(codes.PermissionDenied, "no"), 403, "forbidden"},
		{status.Error(codes.NotFound, "not found"), 404, "not_found"},
		{status.Error(codes.AlreadyExists, "dest exists"), 409, "conflict"},
		{status.Error(codes.FailedPrecondition, "paused"), 409, "conflict"},
		{status.Error(codes.ResourceExhausted, "too many syncs"), 429, "limit_exceeded"},
		{status.Error(codes.Unavailable, "down"), 503, "unavailable"},
		{status.Error(codes.Internal, "/secret/path boom"), 500, "internal"},
	}
	for _, tc := range cases {
		f.mu.Lock()
		f.fail = tc.err
		f.mu.Unlock()
		resp := a.do("GET", "/api/git/sync", nil)
		expectStatus(t, resp, tc.status)
		body := bodyString(t, resp)
		var eb gitErrorBody
		if err := json.Unmarshal([]byte(body), &eb); err != nil || eb.Error != tc.code {
			t.Fatalf("%v: body %s", tc.err, body)
		}
		if strings.Contains(body, "/secret/path") {
			t.Fatalf("internal detail leaked: %s", body)
		}
	}
}

func TestGitWebhookIsPublicAndForwardsSignatureHeaders(t *testing.T) {
	_, f, srv, _, _ := gitEnv(t)
	anon := newClient(t, srv)
	id := "0123456789abcdef"
	post := func(path string, body []byte, hdr map[string]string) *http.Response {
		t.Helper()
		req, _ := http.NewRequest("POST", srv.URL+path, bytes.NewReader(body))
		for k, v := range hdr {
			req.Header.Set(k, v)
		}
		resp, err := anon.c.Do(req) // 沒有 cookie、沒有 X-Requested-With
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { resp.Body.Close() })
		return resp
	}
	resp := post("/api/git/webhook/"+id, []byte(`{"ref":"refs/heads/main"}`), map[string]string{"X-Gitlab-Token": "good-token"})
	expectStatus(t, resp, http.StatusAccepted)
	w, _ := f.last("sync.Webhook")
	wr := w.req.(*gitv1.SyncWebhookRequest)
	if w.user != "" || wr.GetId() != id || string(wr.GetBody()) != `{"ref":"refs/heads/main"}` || wr.GetGitlabToken() != "good-token" {
		t.Fatalf("forwarded webhook: user=%q %+v", w.user, wr)
	}
	post("/api/git/webhook/"+id, []byte("{}"), map[string]string{"X-Hub-Signature-256": "sha256=abc", "X-Gitea-Signature": "def", "X-Gitlab-Token": "good-token"})
	w, _ = f.last("sync.Webhook")
	wr = w.req.(*gitv1.SyncWebhookRequest)
	if wr.GetGithubSignature_256() != "sha256=abc" || wr.GetGiteaSignature() != "def" {
		t.Fatalf("signature headers not forwarded: %+v", wr)
	}
	// 簽章錯誤、未知 id（格式正確）、格式不對的 id：回應完全相同，且 id 格式錯誤不會打到 git-service。
	bad := bodyString(t, post("/api/git/webhook/"+id, []byte("{}"), map[string]string{"X-Gitlab-Token": "nope"}))
	unknown := post("/api/git/webhook/ffffffffffffffff", []byte("{}"), map[string]string{"X-Gitlab-Token": "nope"})
	before := f.count("sync.Webhook")
	malformed := post("/api/git/webhook/not-an-id", []byte("{}"), nil)
	expectStatus(t, unknown, http.StatusUnauthorized)
	expectStatus(t, malformed, http.StatusUnauthorized)
	if bodyString(t, unknown) != bad || bodyString(t, malformed) != bad {
		t.Fatal("rejection responses differ (existence leak)")
	}
	if f.count("sync.Webhook") != before {
		t.Fatal("a malformed id reached git-service")
	}
	var eb gitErrorBody
	_ = json.Unmarshal([]byte(bad), &eb)
	if eb.Error != "unauthorized" {
		t.Fatalf("body %s", bad)
	}
	// 過大的本文。
	big := post("/api/git/webhook/"+id, make([]byte, gitWebhookMaxBody+10), map[string]string{"X-Gitlab-Token": "good-token"})
	expectStatus(t, big, http.StatusRequestEntityTooLarge)
	// 其他方法不是 webhook：需要登入。
	req, _ := http.NewRequest("GET", srv.URL+"/api/git/webhook/"+id, nil)
	r2, err := anon.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer r2.Body.Close()
	if r2.StatusCode == http.StatusAccepted {
		t.Fatal("GET triggered a webhook")
	}
}

func TestGitWebhookGatewayRateLimit(t *testing.T) {
	g, f, srv, _, _ := gitEnv(t)
	g.gitsync.webhookLimit = &windowLimiter{limit: 5, window: time.Minute}
	sent := 0
	var last int
	for range 20 {
		req, _ := http.NewRequest("POST", srv.URL+"/api/git/webhook/0123456789abcdef", strings.NewReader("{}"))
		req.Header.Set("X-Gitlab-Token", "good-token")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		last = resp.StatusCode
		if last == http.StatusTooManyRequests {
			break
		}
		sent++
	}
	if sent != 5 || last != http.StatusTooManyRequests {
		t.Fatalf("sent %d before the limit, last status %d", sent, last)
	}
	if f.count("sync.Webhook") != 5 {
		t.Fatalf("rate-limited requests reached git-service: %d", f.count("sync.Webhook"))
	}
}

func TestGitEndpointsWithoutGitService(t *testing.T) {
	g := newTestGateway(t) // gitsync == nil
	srv := httptest.NewServer(g.handler())
	t.Cleanup(srv.Close)
	a := newClient(t, srv)
	a.login("alice")
	expectStatus(t, a.do("GET", "/api/git/sync", nil), http.StatusServiceUnavailable)
	expectStatus(t, a.do("GET", "/api/git/credentials", nil), http.StatusServiceUnavailable)
	req, _ := http.NewRequest("POST", srv.URL+"/api/git/webhook/0123456789abcdef", strings.NewReader("{}"))
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("webhook status %d", resp.StatusCode)
	}
}

func TestGitSyncEventsOverWebSocket(t *testing.T) {
	e := newWSEnv(t)
	f := startFakeGit(t, e.g)
	wsA := e.alice.mustWS()
	wsB := e.bob.mustWS()
	waitFor := func() { time.Sleep(300 * time.Millisecond) }
	waitFor() // 讓兩邊的 git.sync 轉送建立完成
	f.events["alice"] <- &gitv1.SyncEvent{Id: "0123456789abcdef", Name: "proj", State: "idle", OldHead: "a", NewHead: "b", NewCommits: 3}
	m, ok := wsA.waitFor(5*time.Second, func(m wsMessage) bool { return m.Type == "git.sync" })
	if !ok || m.GitSync == nil || m.GitSync.ID != "0123456789abcdef" || m.GitSync.State != "idle" || m.GitSync.NewHead != "b" || m.GitSync.NewCommits != 3 {
		t.Fatalf("alice git.sync event: ok=%v %+v", ok, m)
	}
	raw, _ := json.Marshal(m)
	if !strings.Contains(string(raw), `"type":"git.sync"`) || !strings.Contains(string(raw), `"sync":{`) {
		t.Fatalf("wire format: %s", raw)
	}
	if _, got := wsB.waitFor(500*time.Millisecond, func(m wsMessage) bool { return m.Type == "git.sync" }); got {
		t.Fatal("bob received alice's git.sync event")
	}
}

func TestAdminUserDeleteNotifiesGitService(t *testing.T) {
	g, f, srv, _, _ := gitEnv(t)
	root := newClient(t, srv)
	root.login("root")
	if err := g.auth.CreateUser(context.Background(), "carol", "password-carol", nil); err != nil {
		t.Fatal(err)
	}
	expectStatus(t, root.do("DELETE", "/api/admin/users/carol", nil), http.StatusNoContent)
	c, ok := f.last("sync.OwnerRemoved")
	if !ok || c.req.(*gitv1.SyncOwnerRemovedRequest).GetOwner() != "carol" || c.user != "root" {
		t.Fatalf("OwnerRemoved: %+v ok=%v", c, ok)
	}
}
