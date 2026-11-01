package git

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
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
)

// startServer 在 Unix socket 上啟動 gRPC 伺服器（與 git-service 相同的攔截器與身分 metadata）。
func startServer(t *testing.T, e *testEnv) gitv1.GitServiceClient {
	t.Helper()
	sock := filepath.Join(e.base, "g.sock")
	ln, err := rpc.Listen(sock)
	if err != nil {
		t.Fatal(err)
	}
	srv := grpc.NewServer(rpc.ServerOptions(e.s.Logger)...)
	gitv1.RegisterGitServiceServer(srv, NewServer(e.s, e.s.Logger))
	go srv.Serve(ln)
	t.Cleanup(srv.Stop)
	conn, err := rpc.Dial(sock)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	return gitv1.NewGitServiceClient(conn)
}

func asUser(p common.Principal) context.Context {
	return rpc.OutgoingContext(context.Background(), p)
}

func TestGRPCRoundTrip(t *testing.T) {
	e := newEnv(t)
	cl := startServer(t, e)
	vp, dir := buildHistory(t, e)
	writeFile(t, filepath.Join(dir, "new.txt"), "n\n")

	st, err := cl.Status(asUser(alice), &gitv1.StatusRequest{Repo: vp})
	if err != nil {
		t.Fatal(err)
	}
	if st.GetBranch() != "main" || len(st.GetFiles()) != 1 || st.GetFiles()[0].GetPath() != "new.txt" || st.GetState() != "" {
		t.Fatalf("status = %v", st)
	}
	g, err := cl.Graph(asUser(alice), &gitv1.GraphRequest{Repo: vp, All: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(g.GetRows()) != 5 || !g.GetHasTotal() || g.GetTotal() != 5 || len(g.GetRows()[0].GetParents()) != 2 || g.GetRows()[0].GetTime() == 0 {
		t.Fatalf("graph = %v", g)
	}
	if len(g.GetRows()[0].GetEdges()) < 2 {
		t.Fatal("edges missing")
	}

	res, err := cl.Call(asUser(alice), &gitv1.CallRequest{Method: "commit", Repo: vp, ParamsJson: `{"rev":"v1"}`})
	if err != nil {
		t.Fatal(err)
	}
	var c map[string]any
	if err := json.Unmarshal([]byte(res.GetResultJson()), &c); err != nil || c["message"] != "second" {
		t.Fatalf("call = %s %v", res.GetResultJson(), err)
	}
	// 嚴格的參數檢查：多餘欄位被拒絕
	_, err = cl.Call(asUser(alice), &gitv1.CallRequest{Method: "commit", Repo: vp, ParamsJson: `{"rev":"v1","evil":1}`})
	if code, _, _, ok := FromStatus(err); !ok || code != CodeBadRequest {
		t.Fatalf("unknown field: %v", err)
	}
	if _, err := cl.Call(asUser(alice), &gitv1.CallRequest{Method: "nope", Repo: vp}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("unknown method: %v", err)
	}

	// 沒有身分 metadata → Unauthenticated
	if _, err := cl.Status(context.Background(), &gitv1.StatusRequest{Repo: vp}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("no principal: %v", err)
	}
	// 錯誤碼與 detail 經 ErrorInfo 傳遞
	_, err = cl.Status(asUser(bob), &gitv1.StatusRequest{Repo: "user:/proj"})
	if code, _, _, ok := FromStatus(err); !ok || (code != CodeNotFound && code != CodeForbidden) {
		t.Fatalf("other user's repo: %v", err)
	}
	hostile := filepath.Join(e.phys(alice), "hostile")
	writeFile(t, filepath.Join(hostile, "x"), "1")
	pg(t, hostile, "init", "-q")
	pg(t, hostile, "config", "core.fsmonitor", "touch x")
	_, err = cl.Status(asUser(alice), &gitv1.StatusRequest{Repo: "user:/hostile"})
	code, _, detail, ok := FromStatus(err)
	if !ok || code != CodeUnsafeRepo || detail["key"] != "core.fsmonitor" || detail["file"] != ".git/config" {
		t.Fatalf("unsafe repo over gRPC: %v %v", err, detail)
	}
	if status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("grpc code = %v", status.Code(err))
	}
}

func TestGRPCReadBlobStreaming(t *testing.T) {
	e := newEnv(t)
	cl := startServer(t, e)
	vp, dir := e.newRepo("blob")
	big := bytes.Repeat([]byte("0123456789abcdef"), 200000) // 3.2 MB：多個 chunk
	if err := os.WriteFile(filepath.Join(dir, "big.bin"), big, 0o644); err != nil {
		t.Fatal(err)
	}
	pg(t, dir, "add", ".")
	pg(t, dir, "commit", "-q", "-m", "big")

	stream, err := cl.ReadBlob(asUser(alice), &gitv1.ReadBlobRequest{Repo: vp, Rev: "HEAD", Path: "big.bin"})
	if err != nil {
		t.Fatal(err)
	}
	var got []byte
	var info *gitv1.BlobInfo
	chunks := 0
	for {
		m, err := stream.Recv()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		if m.GetInfo() != nil {
			info = m.GetInfo()
			continue
		}
		chunks++
		got = append(got, m.GetData()...)
	}
	if info == nil || info.GetSize() != int64(len(big)) || !bytes.Equal(got, big) || chunks < 90 {
		t.Fatalf("blob: info=%v len=%d chunks=%d", info, len(got), chunks)
	}
	// 上限
	stream, _ = cl.ReadBlob(asUser(alice), &gitv1.ReadBlobRequest{Repo: vp, Rev: "HEAD", Path: "big.bin", MaxBytes: 1000})
	_, err = stream.Recv()
	if code, _, _, ok := FromStatus(err); !ok || code != CodeTooLarge {
		t.Fatalf("limit: %v", err)
	}
	stream, _ = cl.ReadBlob(asUser(alice), &gitv1.ReadBlobRequest{Repo: vp, Rev: "HEAD", Path: "../x"})
	if _, err = stream.Recv(); err == nil {
		t.Fatal("bad path accepted")
	}
}

func TestGRPCRunStreamsProgressAndResult(t *testing.T) {
	e := newEnv(t)
	cl := startServer(t, e)
	bareV, _ := seedBare(t, e, "run.git")

	stream, err := cl.Run(asUser(alice), &gitv1.RunRequest{Op: "clone", ParamsJson: `{"url":"` + bareV + `","dest":"user:/viarun"}`})
	if err != nil {
		t.Fatal(err)
	}
	var last *gitv1.RunResponse
	n := 0
	for {
		m, err := stream.Recv()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		n++
		last = m
	}
	if last == nil || !last.GetDone() || last.GetProgress() != 1 || !strings.Contains(last.GetResultJson(), `"repo":"user:/viarun"`) {
		t.Fatalf("last = %v (messages: %d)", last, n)
	}
	// 錯誤：dest 已存在
	stream, _ = cl.Run(asUser(alice), &gitv1.RunRequest{Op: "clone", ParamsJson: `{"url":"` + bareV + `","dest":"user:/viarun"}`})
	_, err = stream.Recv()
	if code, _, _, ok := FromStatus(err); !ok || code != CodeBadRequest {
		t.Fatalf("existing dest: %v", err)
	}
	stream, _ = cl.Run(asUser(alice), &gitv1.RunRequest{Op: "bogus", ParamsJson: `{}`})
	if _, err = stream.Recv(); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("bogus op: %v", err)
	}
	// 取消：已取消的 context 不會留下半成品
	ctx, cancel := context.WithCancel(asUser(alice))
	cancel()
	if stream, err := cl.Run(ctx, &gitv1.RunRequest{Op: "clone", ParamsJson: `{"url":"` + bareV + `","dest":"user:/cancelled"}`}); err == nil {
		if _, err = stream.Recv(); err == nil {
			t.Fatal("cancelled run succeeded")
		}
	}
	time.Sleep(100 * time.Millisecond)
	if exists(filepath.Join(e.phys(alice), "cancelled", ".git")) {
		t.Fatal("cancelled clone left a repository")
	}
}
