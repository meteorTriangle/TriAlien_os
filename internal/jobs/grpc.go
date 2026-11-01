package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	"webos/internal/common"
	"webos/internal/eventbus"
	jobv1 "webos/internal/pb/webos/job/v1"
	"webos/internal/rpc"
)

// GRPCServer 以 jobv1.JobServiceServer 暴露 Manager。一般使用者只能存取自己的任務，admin 可存取全部。
type GRPCServer struct {
	jobv1.UnimplementedJobServiceServer
	m      *Manager
	logger *slog.Logger
}

// NewGRPCServer 建立 gRPC 介面。
func NewGRPCServer(m *Manager, logger *slog.Logger) *GRPCServer {
	return &GRPCServer{m: m, logger: logger}
}

// ToProto 轉換 Job。
func ToProto(j Job) *jobv1.Job {
	return &jobv1.Job{
		Id: j.ID, Owner: j.Owner, Type: j.Type, Params: string(j.Params), State: string(j.State),
		Progress: j.Progress, Message: j.Message, Result: string(j.Result), Error: j.Error,
		CreatedAt: timestamppb.New(j.CreatedAt), UpdatedAt: timestamppb.New(j.UpdatedAt),
	}
}

// FromProto 轉換 Job。
func FromProto(p *jobv1.Job) Job {
	j := Job{
		ID: p.GetId(), Owner: p.GetOwner(), Type: p.GetType(), Params: json.RawMessage(p.GetParams()),
		State: State(p.GetState()), Progress: p.GetProgress(), Message: p.GetMessage(), Error: p.GetError(),
		CreatedAt: p.GetCreatedAt().AsTime(), UpdatedAt: p.GetUpdatedAt().AsTime(),
	}
	if p.GetResult() != "" {
		j.Result = json.RawMessage(p.GetResult())
	}
	return j
}

func canAccess(p common.Principal, j Job) bool { return p.IsAdmin() || j.Owner == p.UserID }

func (s *GRPCServer) fail(ctx context.Context, err error) error {
	switch {
	case errors.Is(err, ErrNotFound):
		return status.Error(codes.NotFound, "job not found")
	case errors.Is(err, ErrUnknownType):
		return status.Error(codes.InvalidArgument, "unknown job type")
	case errors.Is(err, ErrInvalidInput):
		return status.Error(codes.InvalidArgument, "invalid job parameters")
	case errors.Is(err, ErrFinished):
		return status.Error(codes.FailedPrecondition, "job already finished")
	case errors.Is(err, ErrClosed):
		return status.Error(codes.Unavailable, "job service shutting down")
	case errors.Is(err, context.Canceled):
		return status.Error(codes.Canceled, "canceled")
	}
	s.logger.ErrorContext(ctx, "job service error", "err", err)
	return status.Error(codes.Internal, "internal error")
}

// lookup 取得任務並檢查權限；無權限時回傳 NotFound（不洩漏任務存在）。
func (s *GRPCServer) lookup(ctx context.Context, p common.Principal, id string) (Job, error) {
	j, err := s.m.Get(ctx, id)
	if err != nil {
		return Job{}, s.fail(ctx, err)
	}
	if !canAccess(p, j) {
		return Job{}, s.fail(ctx, ErrNotFound)
	}
	return j, nil
}

func (s *GRPCServer) Submit(ctx context.Context, req *jobv1.SubmitRequest) (*jobv1.SubmitResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	j, err := s.m.Submit(ctx, p.UserID, req.GetType(), json.RawMessage(req.GetParams()))
	if err != nil {
		return nil, s.fail(ctx, err)
	}
	return &jobv1.SubmitResponse{Job: ToProto(j)}, nil
}

func (s *GRPCServer) Get(ctx context.Context, req *jobv1.GetRequest) (*jobv1.GetResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	j, err := s.lookup(ctx, p, req.GetId())
	if err != nil {
		return nil, err
	}
	return &jobv1.GetResponse{Job: ToProto(j)}, nil
}

func (s *GRPCServer) List(ctx context.Context, req *jobv1.ListRequest) (*jobv1.ListResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	owner := p.UserID
	if p.IsAdmin() {
		owner = ""
	}
	l, err := s.m.List(ctx, owner, int(req.GetLimit()))
	if err != nil {
		return nil, s.fail(ctx, err)
	}
	out := make([]*jobv1.Job, len(l))
	for i, j := range l {
		out[i] = ToProto(j)
	}
	return &jobv1.ListResponse{Jobs: out}, nil
}

func (s *GRPCServer) Cancel(ctx context.Context, req *jobv1.CancelRequest) (*jobv1.CancelResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if _, err := s.lookup(ctx, p, req.GetId()); err != nil {
		return nil, err
	}
	j, err := s.m.Cancel(ctx, req.GetId())
	if err != nil {
		return nil, s.fail(ctx, err)
	}
	return &jobv1.CancelResponse{Job: ToProto(j)}, nil
}

// Watch 串流呼叫者可見任務的更新；緩衝滿時丟棄最舊的更新。
func (s *GRPCServer) Watch(_ *jobv1.WatchRequest, stream jobv1.JobService_WatchServer) error {
	ctx := stream.Context()
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return err
	}
	sub := s.m.Bus().Subscribe(eventbus.SubscribeOptions{
		Topics: []string{UpdateTopic}, Buffer: 256, Policy: eventbus.DropOldest,
		Filter: func(m eventbus.Message) bool { j, ok := m.Data.(Job); return ok && canAccess(p, j) },
	})
	defer sub.Close()
	if err := stream.SendHeader(nil); err != nil {
		return err
	}
	for {
		select {
		case <-ctx.Done():
			return nil
		case m, ok := <-sub.C():
			if !ok {
				return nil
			}
			if err := stream.Send(&jobv1.WatchResponse{Job: ToProto(m.Data.(Job))}); err != nil {
				return err
			}
		}
	}
}
