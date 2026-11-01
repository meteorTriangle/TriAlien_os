package git

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"sync"

	"google.golang.org/genproto/googleapis/rpc/errdetails"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	gitv1 "webos/internal/pb/webos/git/v1"
	"webos/internal/rpc"
)

// Version 是 git-service 的版本。
const Version = "0.21.0"

// ErrorDomain 是 gRPC 錯誤詳情（google.rpc.ErrorInfo）的 domain。
const ErrorDomain = "webos.git"

const blobChunk = 32 << 10

// Server 實作 gitv1.GitServiceServer。
type Server struct {
	gitv1.UnimplementedGitServiceServer
	svc    *Service
	logger *slog.Logger
}

// NewServer 建立 gRPC 伺服器。
func NewServer(svc *Service, logger *slog.Logger) *Server {
	return &Server{svc: svc, logger: logger}
}

func grpcCode(c Code) codes.Code {
	switch c {
	case CodeBadRequest:
		return codes.InvalidArgument
	case CodeForbidden:
		return codes.PermissionDenied
	case CodeNotFound:
		return codes.NotFound
	case CodeNotARepo, CodeUnsafeRepo, CodeDirty, CodeGitFailed:
		return codes.FailedPrecondition
	case CodeConflict:
		return codes.Aborted
	case CodeTooLarge:
		return codes.OutOfRange
	case CodeTimeout:
		return codes.DeadlineExceeded
	case CodeUnavailable:
		return codes.Unavailable
	}
	return codes.Internal
}

// toStatus 把 Service 的錯誤轉成 gRPC status：ErrorInfo.reason 是 API 錯誤碼，metadata["detail"] 是 JSON 物件。
func (s *Server) toStatus(ctx context.Context, err error) error {
	if err == nil {
		return nil
	}
	var ge *Error
	if !errors.As(err, &ge) {
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return rpc.ToStatus(err)
		}
		if _, ok := status.FromError(err); ok {
			return err
		}
		s.logger.ErrorContext(ctx, "git-service internal error", "err", err)
		ge = &Error{Code: CodeInternal, Message: "internal error"}
	}
	if ge.Code == CodeInternal {
		s.logger.ErrorContext(ctx, "git-service internal error", "err", ge.Detail["cause"])
		ge = &Error{Code: CodeInternal, Message: "internal error"}
	}
	md := map[string]string{}
	if len(ge.Detail) > 0 {
		if b, err := json.Marshal(ge.Detail); err == nil {
			md["detail"] = string(b)
		}
	}
	st := status.New(grpcCode(ge.Code), ge.Message)
	if withDetails, err := st.WithDetails(&errdetails.ErrorInfo{Reason: string(ge.Code), Domain: ErrorDomain, Metadata: md}); err == nil {
		st = withDetails
	}
	return st.Err()
}

// FromStatus 是 toStatus 的反向：Gateway 與 job-service 用來取得 API 錯誤碼、訊息與 detail。ok 為 false 表示不是 git-service 的錯誤。
func FromStatus(err error) (code Code, message string, detail map[string]any, ok bool) {
	st, isStatus := status.FromError(err)
	if !isStatus {
		return "", "", nil, false
	}
	for _, d := range st.Details() {
		if info, is := d.(*errdetails.ErrorInfo); is && info.GetDomain() == ErrorDomain {
			if raw := info.GetMetadata()["detail"]; raw != "" {
				_ = json.Unmarshal([]byte(raw), &detail)
			}
			return Code(info.GetReason()), st.Message(), detail, true
		}
	}
	return "", st.Message(), nil, false
}

func (s *Server) Status(ctx context.Context, req *gitv1.StatusRequest) (*gitv1.StatusResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	st, err := s.svc.Status(ctx, p, req.GetRepo())
	if err != nil {
		return nil, s.toStatus(ctx, err)
	}
	out := &gitv1.StatusResponse{Branch: st.Branch, Head: st.Head, Detached: st.Detached, Upstream: st.Upstream,
		Ahead: int32(st.Ahead), Behind: int32(st.Behind), Truncated: st.Truncated}
	if st.State != nil {
		out.State = *st.State
	}
	out.Files = make([]*gitv1.FileStatus, len(st.Files))
	for i, f := range st.Files {
		out.Files[i] = &gitv1.FileStatus{Path: f.Path, OrigPath: f.OrigPath, Index: f.Index, Worktree: f.Worktree, Conflicted: f.Conflicted}
	}
	return out, nil
}

func (s *Server) Graph(ctx context.Context, req *gitv1.GraphRequest) (*gitv1.GraphResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	g, err := s.svc.Graph(ctx, p, req.GetRepo(), GraphParams{All: req.GetAll(), Rev: req.GetRev(), Skip: int(req.GetSkip()),
		Limit: int(req.GetLimit()), Author: req.GetAuthor(), Grep: req.GetGrep(), Pickaxe: req.GetPickaxe(), Path: req.GetPath()})
	if err != nil {
		return nil, s.toStatus(ctx, err)
	}
	out := &gitv1.GraphResponse{Rows: make([]*gitv1.GraphRow, len(g.Rows))}
	if g.Total != nil {
		out.HasTotal, out.Total = true, int64(*g.Total)
	}
	for i, r := range g.Rows {
		row := &gitv1.GraphRow{Sha: r.Sha, Parents: r.Parents, AuthorName: r.Author.Name, AuthorEmail: r.Author.Email, Time: r.Unix(),
			Subject: r.Subject, Lane: int32(r.Lane), Color: int32(r.Color)}
		for _, l := range r.Refs {
			row.Refs = append(row.Refs, &gitv1.RefLabel{Name: l.Name, Type: l.Type})
		}
		for _, ed := range r.Edges {
			row.Edges = append(row.Edges, &gitv1.Edge{From: int32(ed.From), To: int32(ed.To), Color: int32(ed.Color)})
		}
		out.Rows[i] = row
	}
	return out, nil
}

func (s *Server) Call(ctx context.Context, req *gitv1.CallRequest) (*gitv1.CallResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	res, err := s.svc.Call(ctx, p, req.GetMethod(), req.GetRepo(), json.RawMessage(req.GetParamsJson()))
	if err != nil {
		return nil, s.toStatus(ctx, err)
	}
	b, err := json.Marshal(res)
	if err != nil {
		return nil, s.toStatus(ctx, err)
	}
	return &gitv1.CallResponse{ResultJson: string(b)}, nil
}

type blobWriter struct {
	stream gitv1.GitService_ReadBlobServer
}

func (w blobWriter) Write(p []byte) (int, error) {
	total := 0
	for len(p) > 0 {
		n := min(len(p), blobChunk)
		if err := w.stream.Send(&gitv1.ReadBlobResponse{Payload: &gitv1.ReadBlobResponse_Data{Data: append([]byte(nil), p[:n]...)}}); err != nil {
			return total, err
		}
		p = p[n:]
		total += n
	}
	return total, nil
}

func (s *Server) ReadBlob(req *gitv1.ReadBlobRequest, stream gitv1.GitService_ReadBlobServer) error {
	ctx := stream.Context()
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return err
	}
	err = s.svc.ReadBlob(ctx, p, req.GetRepo(), req.GetRev(), req.GetPath(), req.GetMaxBytes(), func(i BlobInfo) error {
		return stream.Send(&gitv1.ReadBlobResponse{Payload: &gitv1.ReadBlobResponse_Info{Info: &gitv1.BlobInfo{Sha: i.Sha, Size: i.Size}}})
	}, blobWriter{stream})
	return s.toStatus(ctx, err)
}

func (s *Server) Run(req *gitv1.RunRequest, stream gitv1.GitService_RunServer) error {
	ctx := stream.Context()
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return err
	}
	var mu sync.Mutex
	var sendErr error
	send := func(m *gitv1.RunResponse) {
		mu.Lock()
		defer mu.Unlock()
		if sendErr == nil {
			sendErr = stream.Send(m)
		}
	}
	res, err := s.svc.Run(ctx, p, req.GetOp(), json.RawMessage(req.GetParamsJson()), func(frac float64, msg string) {
		send(&gitv1.RunResponse{Progress: frac, Message: msg})
	})
	if err != nil {
		return s.toStatus(ctx, err)
	}
	b, err := json.Marshal(res)
	if err != nil {
		return s.toStatus(ctx, err)
	}
	send(&gitv1.RunResponse{Progress: 1, Message: "done", Done: true, ResultJson: string(b)})
	mu.Lock()
	defer mu.Unlock()
	return sendErr
}
