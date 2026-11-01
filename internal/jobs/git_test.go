package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"testing"

	"google.golang.org/genproto/googleapis/rpc/errdetails"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"

	gitv1 "webos/internal/pb/webos/git/v1"
)

type fakeGit struct {
	gitv1.GitServiceClient
	msgs   []*gitv1.RunResponse
	err    error
	gotReq *gitv1.RunRequest
	gotMD  metadata.MD
	hold   bool
}

func (f *fakeGit) Run(ctx context.Context, in *gitv1.RunRequest, _ ...grpc.CallOption) (grpc.ServerStreamingClient[gitv1.RunResponse], error) {
	f.gotReq = in
	f.gotMD, _ = metadata.FromOutgoingContext(ctx)
	return &fakeGitStream{f: f, ctx: ctx}, nil
}

type fakeGitStream struct {
	grpc.ClientStream
	f   *fakeGit
	ctx context.Context
	i   int
}

func (s *fakeGitStream) Recv() (*gitv1.RunResponse, error) {
	if s.i < len(s.f.msgs) {
		m := s.f.msgs[s.i]
		s.i++
		return m, nil
	}
	if s.f.hold {
		<-s.ctx.Done()
		return nil, status.FromContextError(s.ctx.Err()).Err()
	}
	if s.f.err != nil {
		return nil, s.f.err
	}
	return nil, io.EOF
}

func gitJob(typ, params string) Job {
	return Job{ID: "j1", Owner: "alice", Type: typ, Params: json.RawMessage(params)}
}

func gitHandler(f *fakeGit, typ string) Handler {
	return NewGitOps(func(context.Context) (gitv1.GitServiceClient, error) { return f, nil }, nil)[typ]
}

func TestGitOpSuccessForwardsParamsAndPrincipal(t *testing.T) {
	f := &fakeGit{msgs: []*gitv1.RunResponse{
		{Progress: 0.4, Message: "Receiving objects: 40%"},
		{Progress: 1, Message: "done", Done: true, ResultJson: `{"repo":"user:/x","head":"abc"}`},
	}}
	var prog []float64
	res, err := gitHandler(f, GitCloneType)(context.Background(), gitJob(GitCloneType, `{"url":"user:/o.git","dest":"user:/x","groups":["staff","editors"]}`),
		func(p float64, _ string) { prog = append(prog, p) })
	if err != nil {
		t.Fatal(err)
	}
	if f.gotReq.GetOp() != "clone" || strings.Contains(f.gotReq.GetParamsJson(), "groups") || !strings.Contains(f.gotReq.GetParamsJson(), `"dest":"user:/x"`) {
		t.Fatalf("request = %+v", f.gotReq)
	}
	if f.gotMD.Get("x-user-id")[0] != "alice" || f.gotMD.Get("x-groups")[0] != "staff,editors" {
		t.Fatalf("metadata = %v", f.gotMD)
	}
	b, _ := json.Marshal(res)
	if string(b) != `{"repo":"user:/x","head":"abc"}` {
		t.Fatalf("result = %s", b)
	}
	if len(prog) != 2 || prog[0] != 0 || prog[1] != 0.4 {
		t.Fatalf("progress = %v", prog)
	}
}

func TestGitOpTypesMapToOperations(t *testing.T) {
	for typ, op := range map[string]string{GitFetchType: "fetch", GitPullType: "pull", GitPushType: "push", GitCloneType: "clone"} {
		f := &fakeGit{msgs: []*gitv1.RunResponse{{Done: true, ResultJson: `{}`}}}
		if _, err := gitHandler(f, typ)(context.Background(), gitJob(typ, `{"repo":"user:/r"}`), func(float64, string) {}); err != nil {
			t.Fatal(err)
		}
		if f.gotReq.GetOp() != op {
			t.Fatalf("%s → %s", typ, f.gotReq.GetOp())
		}
	}
}

func TestGitOpErrors(t *testing.T) {
	st := status.New(codes.Aborted, "the operation resulted in conflicts")
	st, _ = st.WithDetails(&errdetails.ErrorInfo{Reason: "conflict", Domain: "webos.git"})
	f := &fakeGit{err: st.Err()}
	_, err := gitHandler(f, GitPullType)(context.Background(), gitJob(GitPullType, `{"repo":"user:/r"}`), func(float64, string) {})
	if err == nil || err.Error() != "[conflict] the operation resulted in conflicts" {
		t.Fatalf("err = %v", err)
	}
	// 沒有最後的 done 訊息
	f = &fakeGit{msgs: []*gitv1.RunResponse{{Progress: 0.5}}}
	if _, err := gitHandler(f, GitPushType)(context.Background(), gitJob(GitPushType, `{}`), func(float64, string) {}); err == nil {
		t.Fatal("expected error without a done message")
	}
	if _, err := gitHandler(f, GitPushType)(context.Background(), gitJob(GitPushType, `[1]`), func(float64, string) {}); err == nil {
		t.Fatal("expected error for non-object params")
	}
	bad := gitJob(GitPushType, `{}`)
	bad.Owner = "../x"
	if _, err := gitHandler(f, GitPushType)(context.Background(), bad, func(float64, string) {}); err == nil {
		t.Fatal("expected error for an invalid owner")
	}
	// Dial 失敗
	h := NewGitOps(func(context.Context) (gitv1.GitServiceClient, error) { return nil, errors.New("down") }, nil)[GitFetchType]
	if _, err := h(context.Background(), gitJob(GitFetchType, `{}`), func(float64, string) {}); err == nil {
		t.Fatal("expected dial error")
	}
}

func TestGitOpCancel(t *testing.T) {
	f := &fakeGit{hold: true}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := gitHandler(f, GitFetchType)(ctx, gitJob(GitFetchType, `{"repo":"user:/r"}`), func(float64, string) {})
		done <- err
	}()
	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v", err)
	}
}
