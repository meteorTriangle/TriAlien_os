package registry

import (
	"context"
	"errors"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	registryv1 "webos/internal/pb/webos/registry/v1"
)

// GRPCServer 把 Registry 暴露為 registryv1.RegistryServiceServer。
type GRPCServer struct {
	registryv1.UnimplementedRegistryServiceServer
	r *Registry
}

// NewGRPCServer 建立 gRPC 介面。
func NewGRPCServer(r *Registry) *GRPCServer { return &GRPCServer{r: r} }

func (s *GRPCServer) Register(_ context.Context, req *registryv1.RegisterRequest) (*registryv1.RegisterResponse, error) {
	svc := Service{Name: req.GetName(), Version: req.GetVersion(), Extensions: req.GetExtensions()}
	for _, a := range req.GetActions() {
		svc.Actions = append(svc.Actions, Action{ID: a.GetId(), Title: a.GetTitle(), Extensions: a.GetExtensions()})
	}
	id, err := s.r.Register(svc)
	if err != nil {
		return nil, toStatus(err)
	}
	return &registryv1.RegisterResponse{InstanceId: id, HeartbeatIntervalMs: (s.r.TTL() / 3).Milliseconds()}, nil
}

func (s *GRPCServer) Heartbeat(_ context.Context, req *registryv1.HeartbeatRequest) (*registryv1.HeartbeatResponse, error) {
	if err := s.r.Heartbeat(req.GetName(), req.GetInstanceId()); err != nil {
		return nil, toStatus(err)
	}
	return &registryv1.HeartbeatResponse{}, nil
}

func (s *GRPCServer) Unregister(_ context.Context, req *registryv1.UnregisterRequest) (*registryv1.UnregisterResponse, error) {
	if err := s.r.Unregister(req.GetName(), req.GetInstanceId()); err != nil {
		return nil, toStatus(err)
	}
	return &registryv1.UnregisterResponse{}, nil
}

func toStatus(err error) error {
	switch {
	case errors.Is(err, ErrInvalid):
		return status.Error(codes.InvalidArgument, err.Error())
	case errors.Is(err, ErrNotFound):
		return status.Error(codes.NotFound, err.Error())
	default:
		return status.Error(codes.Internal, "internal error")
	}
}
