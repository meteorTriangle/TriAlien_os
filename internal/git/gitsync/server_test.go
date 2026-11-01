package gitsync

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"webos/internal/common"
	gitv1 "webos/internal/pb/webos/git/v1"
	"webos/internal/rpc"
	"webos/internal/vfs"
)

type grpcEnv struct {
	*env
	sync gitv1.SyncServiceClient
	cred gitv1.CredentialServiceClient
}

func newGRPCEnv(t *testing.T) *grpcEnv {
	t.Helper()
	e := newEnv(t, envOpts{})
	dir, err := os.MkdirTemp("", "gs")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	sock := filepath.Join(dir, "g.sock")
	ln, err := rpc.Listen(sock)
	if err != nil {
		t.Fatal(err)
	}
	srv := grpc.NewServer(rpc.ServerOptions(nil)...)
	gitv1.RegisterSyncServiceServer(srv, NewServer(e.m(), e.sys.Bus, e.m().log))
	gitv1.RegisterCredentialServiceServer(srv, &CredServer{st: e.sys.Store, log: e.m().log})
	go srv.Serve(ln)
	t.Cleanup(srv.Stop)
	conn, err := rpc.Dial(sock)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	return &grpcEnv{env: e, sync: gitv1.NewSyncServiceClient(conn), cred: gitv1.NewCredentialServiceClient(conn)}
}

func as(p common.Principal) context.Context { return rpc.OutgoingContext(context.Background(), p) }

func wantCode(t *testing.T, err error, c codes.Code) {
	t.Helper()
	if status.Code(err) != c {
		t.Fatalf("got %v, want code %v", err, c)
	}
}

func TestGRPCOwnershipAndErrors(t *testing.T) {
	g := newGRPCEnv(t)
	g.newRemote("grpc")
	if _, err := g.sync.List(context.Background(), &gitv1.SyncListRequest{}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("no identity: %v", err)
	}
	resp, err := g.sync.Create(as(alice), &gitv1.SyncCreateRequest{Name: "g", Url: "repos:/grpc.git", Dest: "user:/work/grpc", Mode: ModeTrack, IntervalSeconds: 60, Webhook: true})
	if err != nil {
		t.Fatal(err)
	}
	id := resp.GetSync().GetId()
	if resp.GetWebhookSecret() == "" {
		t.Fatal("webhook secret missing from the create response")
	}
	g.waitState(alice, id, StateIdle, 20*time.Second)
	l, err := g.sync.List(as(alice), &gitv1.SyncListRequest{})
	if err != nil || len(l.GetSyncs()) != 1 {
		t.Fatalf("alice list: %v %v", l, err)
	}
	if s := l.GetSyncs()[0]; s.GetState() != StateIdle || s.GetHead() == "" || s.GetCreated() == nil || s.GetLastChecked() == nil {
		t.Fatalf("listed sync: %+v", s)
	}
	// 列表不含 webhook 密鑰。
	if strings.Contains(l.String(), resp.GetWebhookSecret()) {
		t.Fatal("webhook secret returned by List")
	}
	bl, _ := g.sync.List(as(bob), &gitv1.SyncListRequest{})
	if len(bl.GetSyncs()) != 0 {
		t.Fatal("bob sees alice's sync")
	}
	name := "x"
	_, err = g.sync.Update(as(bob), &gitv1.SyncUpdateRequest{Id: id, Name: &name})
	wantCode(t, err, codes.NotFound)
	_, err = g.sync.Delete(as(bob), &gitv1.SyncDeleteRequest{Id: id})
	wantCode(t, err, codes.NotFound)
	_, err = g.sync.SyncNow(as(bob), &gitv1.SyncNowRequest{Id: id})
	wantCode(t, err, codes.NotFound)
	_, err = g.sync.History(as(bob), &gitv1.SyncHistoryRequest{Id: id})
	wantCode(t, err, codes.NotFound)
	_, err = g.sync.Create(as(alice), &gitv1.SyncCreateRequest{Name: "bad", Url: "ext::sh -c id", Dest: "user:/work/bad", Mode: ModeTrack})
	wantCode(t, err, codes.InvalidArgument)
	_, err = g.sync.Create(as(alice), &gitv1.SyncCreateRequest{Name: "dup", Url: "repos:/grpc.git", Dest: "user:/work/grpc", Mode: ModeTrack})
	wantCode(t, err, codes.AlreadyExists) // 目的地已存在
	_, err = g.sync.OwnerRemoved(as(alice), &gitv1.SyncOwnerRemovedRequest{Owner: "bob"})
	wantCode(t, err, codes.PermissionDenied)
	h, err := g.sync.History(as(alice), &gitv1.SyncHistoryRequest{Id: id})
	if err != nil || len(h.GetEvents()) == 0 || h.GetEvents()[0].GetResult() == "" {
		t.Fatalf("history: %v %v", h, err)
	}
	// Webhook RPC：不需要身分；未知 id 與錯誤簽章的回應完全相同。
	_, e1 := g.sync.Webhook(context.Background(), &gitv1.SyncWebhookRequest{Id: "nosuchid", Body: []byte("{}"), GitlabToken: "x"})
	_, e2 := g.sync.Webhook(context.Background(), &gitv1.SyncWebhookRequest{Id: id, Body: []byte("{}"), GitlabToken: "x"})
	wantCode(t, e1, codes.PermissionDenied)
	wantCode(t, e2, codes.PermissionDenied)
	if status.Convert(e1).Message() != status.Convert(e2).Message() {
		t.Fatalf("webhook rejections differ: %q vs %q", e1, e2)
	}
	if _, err := g.sync.Webhook(context.Background(), &gitv1.SyncWebhookRequest{Id: id, Body: []byte("{}"), GitlabToken: resp.GetWebhookSecret()}); err != nil {
		t.Fatalf("valid webhook: %v", err)
	}
	if _, err := g.sync.Delete(as(alice), &gitv1.SyncDeleteRequest{Id: id}); err != nil {
		t.Fatal(err)
	}
}

func TestGRPCEventsOnlyToOwner(t *testing.T) {
	g := newGRPCEnv(t)
	_, work := g.newRemote("ev")
	actx, acancel := context.WithCancel(as(alice))
	defer acancel()
	bctx, bcancel := context.WithCancel(as(bob))
	defer bcancel()
	as1, err := g.sync.SubscribeEvents(actx, &gitv1.SyncSubscribeRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := as1.Header(); err != nil {
		t.Fatal(err)
	}
	bs, err := g.sync.SubscribeEvents(bctx, &gitv1.SyncSubscribeRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := bs.Header(); err != nil {
		t.Fatal(err)
	}
	bobGot := make(chan *gitv1.SyncEvent, 8)
	go func() {
		for {
			ev, err := bs.Recv()
			if err != nil {
				return
			}
			bobGot <- ev
		}
	}()
	resp, err := g.sync.Create(as(alice), &gitv1.SyncCreateRequest{Name: "ev", Url: "repos:/ev.git", Dest: "user:/work/ev", Mode: ModeTrack, IntervalSeconds: 1, AutoPull: true})
	if err != nil {
		t.Fatal(err)
	}
	id := resp.GetSync().GetId()
	g.waitState(alice, id, StateIdle, 20*time.Second)
	newHead := g.commit(work, "n", "n\n", "n")
	gitCmd(t, work, "push", "origin", "HEAD:main")
	deadline := time.After(10 * time.Second)
	var states []string
	var sawUpdate bool
	for !sawUpdate {
		evCh := make(chan *gitv1.SyncEvent, 1)
		go func() {
			ev, err := as1.Recv()
			if err == nil {
				evCh <- ev
			}
		}()
		select {
		case ev := <-evCh:
			states = append(states, ev.GetState())
			if ev.GetId() != id || ev.GetName() != "ev" {
				t.Fatalf("event for another sync: %+v", ev)
			}
			sawUpdate = ev.GetState() == StateIdle && ev.GetNewHead() == newHead && ev.GetNewCommits() == 1
		case <-deadline:
			t.Fatalf("no update event; saw states %v", states)
		}
	}
	select {
	case ev := <-bobGot:
		t.Fatalf("bob received alice's event: %+v", ev)
	case <-time.After(300 * time.Millisecond):
	}
}

func TestGRPCCredentialsNeverReturnSecrets(t *testing.T) {
	g := newGRPCEnv(t)
	const secret = "CANARY-grpc-secret-5521"
	c, err := g.cred.Create(as(alice), &gitv1.CredCreateRequest{Kind: "https-token", Label: "gh", Host: "github.com", Username: "me", Secret: secret})
	if err != nil {
		t.Fatal(err)
	}
	gen, err := g.cred.GenerateSSH(as(alice), &gitv1.CredGenerateSSHRequest{Label: "key"})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(gen.GetCredential().GetPublicKey(), "ssh-ed25519 ") || gen.GetCredential().GetFingerprint() == "" {
		t.Fatalf("generated: %+v", gen)
	}
	l, err := g.cred.List(as(alice), &gitv1.CredListRequest{})
	if err != nil || len(l.GetCredentials()) != 2 {
		t.Fatalf("list: %v %v", l, err)
	}
	if strings.Contains(l.String(), secret) || strings.Contains(c.String(), secret) || strings.Contains(l.String(), "PRIVATE KEY") {
		t.Fatal("secret in response")
	}
	if bl, _ := g.cred.List(as(bob), &gitv1.CredListRequest{}); len(bl.GetCredentials()) != 0 {
		t.Fatal("bob lists alice's credentials")
	}
	_, err = g.cred.Delete(as(bob), &gitv1.CredDeleteRequest{Id: c.GetCredential().GetId()})
	wantCode(t, err, codes.NotFound)
	_, err = g.cred.Create(as(alice), &gitv1.CredCreateRequest{Kind: "ssh-key", Label: "bad", Secret: "nonsense " + secret})
	wantCode(t, err, codes.InvalidArgument)
	if strings.Contains(err.Error(), secret) {
		t.Fatal("secret echoed in an error")
	}
	if _, err := g.cred.Delete(as(alice), &gitv1.CredDeleteRequest{Id: c.GetCredential().GetId()}); err != nil {
		t.Fatal(err)
	}
	// 身分。
	id, err := g.cred.GetIdentity(as(alice), &gitv1.CredGetIdentityRequest{})
	if err != nil || id.GetName() != "alice" || id.GetEmail() != "alice@webos.local" {
		t.Fatalf("default identity: %v %v", id, err)
	}
	if _, err := g.cred.SetIdentity(as(alice), &gitv1.CredIdentity{Name: "Alice A", Email: "a@example.com"}); err != nil {
		t.Fatal(err)
	}
	id, _ = g.cred.GetIdentity(as(alice), &gitv1.CredGetIdentityRequest{})
	if id.GetName() != "Alice A" {
		t.Fatalf("identity not saved: %v", id)
	}
	_, err = g.cred.SetIdentity(as(alice), &gitv1.CredIdentity{Name: "x", Email: "nope"})
	wantCode(t, err, codes.InvalidArgument)
	if strings.Contains(g.logs.String(), secret) {
		t.Fatal("secret in logs")
	}
	_ = vfs.Principal{}
}

// RegisterSync 是給 cmd/git-service 的整合入口：註冊兩個服務、回傳提供者，stop 乾淨結束。
func TestRegisterSyncIntegrationEntryPoint(t *testing.T) {
	e := newEnv(t, envOpts{noStart: true})
	dir, err := os.MkdirTemp("", "gs")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	srv := grpc.NewServer(rpc.ServerOptions(nil)...)
	stop, creds, ids, err := RegisterSync(srv, Deps{DataDir: filepath.Join(e.dir, "data2"), Config: fastConfig(), VFS: e.vfs, Runner: e.runner})
	if err != nil {
		t.Fatal(err)
	}
	ln, err := rpc.Listen(filepath.Join(dir, "g.sock"))
	if err != nil {
		t.Fatal(err)
	}
	go srv.Serve(ln)
	conn, err := rpc.Dial(filepath.Join(dir, "g.sock"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	c := gitv1.NewCredentialServiceClient(conn)
	m, err := c.Create(as(alice), &gitv1.CredCreateRequest{Kind: "https-token", Label: "x", Host: "example.com", Username: "u", Secret: "s"})
	if err != nil {
		t.Fatal(err)
	}
	auth, err := creds.Resolve(context.Background(), "alice", m.GetCredential().GetId(), "example.com", "https")
	if err != nil || auth.Cred == nil || auth.Cred.Secret != "s" {
		t.Fatalf("provider returned by RegisterSync: %+v %v", auth, err)
	}
	if n, em, _ := ids.Identity(context.Background(), "alice"); n != "alice" || em != "alice@webos.local" {
		t.Fatalf("identity provider: %q %q", n, em)
	}
	if _, err := gitv1.NewSyncServiceClient(conn).List(as(alice), &gitv1.SyncListRequest{}); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	stop()
	srv.Stop()
	if time.Since(start) > 3*time.Second {
		t.Fatalf("stop took %s", time.Since(start))
	}
	if _, err := os.Stat(filepath.Join(e.dir, "data2", "git", "sync.db")); err != nil {
		t.Fatal("sync database not created")
	}
}
