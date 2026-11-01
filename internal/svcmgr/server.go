package svcmgr

import (
	"context"
	"log/slog"
	"net"
	"os"
	"time"

	"golang.org/x/sys/unix"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	smv1 "webos/internal/pb/webos/servicemanager/v1"
)

// Server 以 gRPC 暴露 Manager。只應該在受 SO_PEERCRED 保護的 socket 上提供（見 PeerCredListener）。
type Server struct {
	smv1.UnimplementedServiceManagerServiceServer
	m      *Manager
	logger *slog.Logger
}

// NewServer 建立 gRPC 介面。
func NewServer(m *Manager, logger *slog.Logger) *Server { return &Server{m: m, logger: logger} }

// ToProto 轉換 Info。
func ToProto(in Info) *smv1.ServiceInfo {
	return &smv1.ServiceInfo{
		Id: in.ID, DisplayName: in.DisplayName, Runtime: in.Runtime, StartMode: in.StartMode,
		State: string(in.State), Pid: int32(in.PID), MemoryMbEstimate: int32(in.MemoryMBEst),
		MemoryMbUsed: in.MemoryMBUsed, CpuPercent: in.CPUPercent, Leases: int32(in.Leases),
		Restarts: int32(in.Restarts), LastError: in.LastError, IdleTimeout: in.IdleTimeout.String(),
		UsedByApps: in.UsedByApps, DependsOn: in.DependsOn, Socket: in.Socket,
		StateSince: timestamppb.New(in.StateSince), LastStartMs: in.LastStartMS,
		IdleStopInSeconds: int32(in.IdleStopInSec),
	}
}

func (s *Server) Ensure(ctx context.Context, req *smv1.EnsureRequest) (*smv1.EnsureResponse, error) {
	in, err := s.m.Ensure(ctx, req.GetService())
	if err != nil {
		return nil, err
	}
	return &smv1.EnsureResponse{Info: ToProto(in)}, nil
}

func (s *Server) Acquire(ctx context.Context, req *smv1.AcquireRequest) (*smv1.AcquireResponse, error) {
	if req.GetTtlSeconds() < 0 {
		return nil, status.Error(codes.InvalidArgument, "ttl_seconds must not be negative")
	}
	in, err := s.m.Acquire(ctx, req.GetService(), req.GetLeaseId(), req.GetOwner(), time.Duration(req.GetTtlSeconds())*time.Second)
	if err != nil {
		return nil, err
	}
	return &smv1.AcquireResponse{Info: ToProto(in)}, nil
}

func (s *Server) Heartbeat(_ context.Context, req *smv1.HeartbeatRequest) (*smv1.HeartbeatResponse, error) {
	if err := s.m.Heartbeat(req.GetLeaseId()); err != nil {
		return nil, err
	}
	return &smv1.HeartbeatResponse{}, nil
}

func (s *Server) Release(_ context.Context, req *smv1.ReleaseRequest) (*smv1.ReleaseResponse, error) {
	s.m.Release(req.GetLeaseId())
	return &smv1.ReleaseResponse{}, nil
}

func (s *Server) Start(ctx context.Context, req *smv1.StartRequest) (*smv1.StartResponse, error) {
	in, err := s.m.Start(ctx, req.GetService())
	if err != nil {
		return nil, err
	}
	return &smv1.StartResponse{Info: ToProto(in)}, nil
}

func (s *Server) Stop(ctx context.Context, req *smv1.StopRequest) (*smv1.StopResponse, error) {
	in, err := s.m.Stop(ctx, req.GetService())
	if err != nil {
		return nil, err
	}
	return &smv1.StopResponse{Info: ToProto(in)}, nil
}

func (s *Server) Restart(ctx context.Context, req *smv1.RestartRequest) (*smv1.RestartResponse, error) {
	in, err := s.m.Restart(ctx, req.GetService())
	if err != nil {
		return nil, err
	}
	return &smv1.RestartResponse{Info: ToProto(in)}, nil
}

func (s *Server) List(context.Context, *smv1.ListRequest) (*smv1.ListResponse, error) {
	infos, budget, used := s.m.List()
	out := &smv1.ListResponse{MemoryBudgetMb: int32(budget), MemoryInUseMb: used}
	for _, in := range infos {
		out.Services = append(out.Services, ToProto(in))
	}
	return out, nil
}

func (s *Server) Get(_ context.Context, req *smv1.GetRequest) (*smv1.GetResponse, error) {
	in, err := s.m.Get(req.GetService())
	if err != nil {
		return nil, err
	}
	return &smv1.GetResponse{Info: ToProto(in)}, nil
}

func (s *Server) Watch(_ *smv1.WatchRequest, stream smv1.ServiceManagerService_WatchServer) error {
	ctx, cancel := context.WithCancel(stream.Context())
	defer cancel()
	for in := range s.m.Watch(ctx) {
		if err := stream.Send(&smv1.WatchResponse{Info: ToProto(in)}); err != nil {
			return err
		}
	}
	return status.FromContextError(ctx.Err()).Err()
}

func (s *Server) SetPolicy(_ context.Context, req *smv1.SetPolicyRequest) (*smv1.SetPolicyResponse, error) {
	var idle time.Duration
	if v := req.GetIdleTimeout(); v != "" {
		d, err := time.ParseDuration(v)
		if err != nil || d <= 0 {
			return nil, status.Error(codes.InvalidArgument, "idle_timeout must be a positive duration")
		}
		idle = d
	}
	in, err := s.m.SetPolicy(req.GetService(), req.GetStartMode(), idle)
	if err != nil {
		return nil, err
	}
	return &smv1.SetPolicyResponse{Info: ToProto(in)}, nil
}

func (s *Server) Logs(_ context.Context, req *smv1.LogsRequest) (*smv1.LogsResponse, error) {
	n := int(req.GetLines())
	if n <= 0 {
		n = 200
	}
	n = min(n, logRingLines)
	lines, err := s.m.Logs(req.GetService(), n)
	if err != nil {
		return nil, err
	}
	return &smv1.LogsResponse{Lines: lines}, nil
}

// PeerCredListener 包裝 Unix socket listener：只接受 uid 在 allowed 內（通常是 root 與服務帳號自己）的連線，
// 其餘在 Accept 時直接關閉（SO_PEERCRED）。
func PeerCredListener(ln net.Listener, allowed ...int) net.Listener {
	m := make(map[int]bool, len(allowed))
	for _, u := range allowed {
		m[u] = true
	}
	return &peerListener{Listener: ln, allowed: m}
}

type peerListener struct {
	net.Listener
	allowed map[int]bool
}

func (l *peerListener) Accept() (net.Conn, error) {
	for {
		c, err := l.Listener.Accept()
		if err != nil {
			return nil, err
		}
		if uid, ok := peerUID(c); ok && l.allowed[uid] {
			return c, nil
		}
		c.Close()
	}
}

func peerUID(c net.Conn) (int, bool) {
	uc, ok := c.(*net.UnixConn)
	if !ok {
		return 0, false
	}
	raw, err := uc.SyscallConn()
	if err != nil {
		return 0, false
	}
	var (
		cred *unix.Ucred
		cerr error
	)
	if err := raw.Control(func(fd uintptr) {
		cred, cerr = unix.GetsockoptUcred(int(fd), unix.SOL_SOCKET, unix.SO_PEERCRED)
	}); err != nil || cerr != nil || cred == nil {
		return 0, false
	}
	return int(cred.Uid), true
}

// DefaultAllowedUIDs 是 manager socket 預設允許的 uid：root 與目前使用者。
func DefaultAllowedUIDs() []int { return []int{0, os.Getuid()} }
