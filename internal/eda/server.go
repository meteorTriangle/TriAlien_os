package eda

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	edav1 "webos/internal/pb/webos/eda/v1"
	"webos/internal/rpc"
)

// Version 是 eda-service 的版本。
const Version = "0.10.0"

const kicadProbeTTL = time.Minute

// Server 實作 edav1.EdaServiceServer。
type Server struct {
	edav1.UnimplementedEdaServiceServer
	exp    *Exporter
	index  *Index
	logger *slog.Logger

	probeMu  sync.Mutex
	probedAt time.Time
	kicadVer string
	kicadErr error
}

// NewServer 建立服務。
func NewServer(exp *Exporter, index *Index, logger *slog.Logger) *Server {
	return &Server{exp: exp, index: index, logger: logger}
}

func (s *Server) probe(ctx context.Context) (string, error) {
	s.probeMu.Lock()
	defer s.probeMu.Unlock()
	if !s.probedAt.IsZero() && time.Since(s.probedAt) < kicadProbeTTL {
		return s.kicadVer, s.kicadErr
	}
	s.kicadVer, s.kicadErr = s.exp.Runner.Version(ctx)
	s.probedAt = time.Now()
	return s.kicadVer, s.kicadErr
}

func (s *Server) Info(ctx context.Context, _ *edav1.InfoRequest) (*edav1.InfoResponse, error) {
	if _, err := rpc.RequirePrincipal(ctx); err != nil {
		return nil, err
	}
	ver, err := s.probe(ctx)
	return &edav1.InfoResponse{
		Version: Version, KicadCliAvailable: err == nil, KicadCliVersion: ver,
		SchKinds: SchKinds(), PcbKinds: PcbKinds(),
	}, nil
}

func (s *Server) Export(req *edav1.ExportRequest, stream edav1.EdaService_ExportServer) error {
	ctx := stream.Context()
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return err
	}
	var sendErr error
	progress := func(frac float64, msg string) {
		if sendErr == nil {
			sendErr = stream.Send(&edav1.ExportResponse{Progress: frac, Message: msg, Violations: -1})
		}
	}
	res, err := s.exp.Export(ctx, p, req.GetInput(), req.GetKind(), req.GetOutputDir(), progress)
	if err != nil {
		return s.exportStatus(ctx, err)
	}
	if sendErr != nil {
		return sendErr
	}
	out := &edav1.ExportResponse{Progress: 1, Message: "done", Done: true, Violations: int32(res.Violations)}
	for _, o := range res.Outputs {
		out.Outputs = append(out.Outputs, &edav1.OutputFile{Path: o.Path, Size: o.Size})
	}
	return stream.Send(out)
}

func (s *Server) exportStatus(ctx context.Context, err error) error {
	var ee *ExportError
	switch {
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return rpc.ToStatus(err)
	case errors.Is(err, ErrInvalidRequest):
		return status.Error(codes.InvalidArgument, err.Error())
	case errors.Is(err, ErrKicadUnavailable):
		return status.Error(codes.FailedPrecondition, "kicad-cli is not installed on this server")
	case errors.Is(err, ErrProjectTooLarge):
		return status.Error(codes.FailedPrecondition, err.Error())
	case errors.As(err, &ee):
		s.logger.WarnContext(ctx, "kicad-cli failed", "kind", ee.Kind, "err", ee.Err)
		return status.Error(codes.FailedPrecondition, ee.Error())
	}
	var re *RunError
	if errors.As(err, &re) {
		s.logger.WarnContext(ctx, "kicad-cli failed", "err", re)
		return status.Error(codes.Internal, "kicad-cli failed")
	}
	if _, ok := status.FromError(err); ok {
		return err
	}
	st := rpc.ToStatus(err)
	if status.Code(st) == codes.Internal {
		s.logger.ErrorContext(ctx, "export error", "err", err)
	}
	return st
}

func (s *Server) IndexParts(ctx context.Context, req *edav1.IndexPartsRequest) (*edav1.IndexPartsResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if !p.IsAdmin() {
		return nil, status.Error(codes.PermissionDenied, "admin only")
	}
	parts := make([]Part, 0, len(req.GetParts()))
	for _, pp := range req.GetParts() {
		parts = append(parts, Part{Lib: pp.GetLib(), Kind: pp.GetKind(), Name: pp.GetName(), Description: pp.GetDescription(), Keywords: pp.GetKeywords()})
	}
	n, err := s.index.Upsert(ctx, parts)
	if err != nil {
		return nil, s.indexStatus(ctx, err)
	}
	return &edav1.IndexPartsResponse{Indexed: int32(n)}, nil
}

func (s *Server) SearchParts(ctx context.Context, req *edav1.SearchPartsRequest) (*edav1.SearchPartsResponse, error) {
	if _, err := rpc.RequirePrincipal(ctx); err != nil {
		return nil, err
	}
	parts, err := s.index.Search(ctx, req.GetQuery(), req.GetKind(), int(req.GetLimit()))
	if err != nil {
		return nil, s.indexStatus(ctx, err)
	}
	out := &edav1.SearchPartsResponse{}
	for _, p := range parts {
		out.Parts = append(out.Parts, &edav1.Part{Lib: p.Lib, Kind: p.Kind, Name: p.Name, Description: p.Description, Keywords: p.Keywords})
	}
	return out, nil
}

func (s *Server) IndexStats(ctx context.Context, _ *edav1.IndexStatsRequest) (*edav1.IndexStatsResponse, error) {
	if _, err := rpc.RequirePrincipal(ctx); err != nil {
		return nil, err
	}
	n, err := s.index.Count(ctx)
	if err != nil {
		return nil, s.indexStatus(ctx, err)
	}
	return &edav1.IndexStatsResponse{Parts: n}, nil
}

func (s *Server) indexStatus(ctx context.Context, err error) error {
	if errors.Is(err, ErrInvalidPart) {
		return status.Error(codes.InvalidArgument, err.Error())
	}
	s.logger.ErrorContext(ctx, "index error", "err", err)
	return status.Error(codes.Internal, "internal error")
}
