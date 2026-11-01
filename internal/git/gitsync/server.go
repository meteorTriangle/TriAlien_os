package gitsync

import (
	"context"
	"errors"
	"log/slog"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	"webos/internal/eventbus"
	"webos/internal/git/cred"
	gitv1 "webos/internal/pb/webos/git/v1"
	"webos/internal/rpc"
	"webos/internal/vfs"
)

func toProto(s Sync) *gitv1.SyncInfo {
	i := &gitv1.SyncInfo{
		Id: s.ID, Name: s.Name, Url: s.URL, Dest: s.Dest, Mode: s.Mode, Branch: s.Branch, IntervalSeconds: int32(s.IntervalSeconds),
		CredentialId: s.CredentialID, AutoPull: s.AutoPull, Webhook: s.Webhook, State: s.State, Paused: s.Paused,
		LastError: s.LastError, Head: s.Head, RemoteHead: s.RemoteHead, Ahead: int32(s.Ahead), Behind: int32(s.Behind),
		Created: timestamppb.New(s.Created),
	}
	if !s.LastChecked.IsZero() {
		i.LastChecked = timestamppb.New(s.LastChecked)
	}
	if !s.LastSynced.IsZero() {
		i.LastSynced = timestamppb.New(s.LastSynced)
	}
	return i
}

// toStatus 把領域錯誤轉成 gRPC status；未知錯誤只回通用訊息（細節寫日誌）。
func toStatus(ctx context.Context, log *slog.Logger, err error) error {
	switch {
	case err == nil:
		return nil
	case errors.Is(err, ErrNotFound), errors.Is(err, cred.ErrNotFound):
		return status.Error(codes.NotFound, "not found")
	case errors.Is(err, ErrInvalid), errors.Is(err, cred.ErrInvalid), errors.Is(err, cred.ErrInvalidIdentity):
		return status.Error(codes.InvalidArgument, err.Error())
	case errors.Is(err, ErrQuota), errors.Is(err, cred.ErrQuota), errors.Is(err, ErrRateLimited):
		return status.Error(codes.ResourceExhausted, err.Error())
	case errors.Is(err, ErrExists):
		return status.Error(codes.AlreadyExists, err.Error())
	case errors.Is(err, ErrPaused):
		return status.Error(codes.FailedPrecondition, err.Error())
	case errors.Is(err, ErrWebhookDenied):
		return status.Error(codes.PermissionDenied, "webhook not accepted")
	}
	out := rpc.ToStatus(err)
	if status.Code(out) == codes.Internal {
		log.ErrorContext(ctx, "git sync rpc failed", "err", err)
	}
	return out
}

// Server 實作 gitv1.SyncServiceServer。
type Server struct {
	gitv1.UnimplementedSyncServiceServer
	m   *Manager
	bus *eventbus.Bus
	log *slog.Logger
}

// NewServer 建立 SyncService 實作；bus 用於 SubscribeEvents（Manager 的 Publish 應發布到同一個 bus 的 "git.sync.<owner>"）。
func NewServer(m *Manager, bus *eventbus.Bus, log *slog.Logger) *Server {
	return &Server{m: m, bus: bus, log: log}
}

func (s *Server) principal(ctx context.Context) (vfs.Principal, error) {
	return rpc.RequirePrincipal(ctx)
}

func (s *Server) Create(ctx context.Context, r *gitv1.SyncCreateRequest) (*gitv1.SyncCreateResponse, error) {
	p, err := s.principal(ctx)
	if err != nil {
		return nil, err
	}
	sy, secret, err := s.m.Create(ctx, p, CreateInput{Name: r.GetName(), URL: r.GetUrl(), Dest: r.GetDest(), Mode: r.GetMode(), Branch: r.GetBranch(),
		IntervalSeconds: int(r.GetIntervalSeconds()), CredentialID: r.GetCredentialId(), AutoPull: r.GetAutoPull(), Webhook: r.GetWebhook()})
	if err != nil {
		return nil, toStatus(ctx, s.log, err)
	}
	return &gitv1.SyncCreateResponse{Sync: toProto(sy), WebhookSecret: secret}, nil
}

func (s *Server) List(ctx context.Context, _ *gitv1.SyncListRequest) (*gitv1.SyncListResponse, error) {
	p, err := s.principal(ctx)
	if err != nil {
		return nil, err
	}
	all, err := s.m.List(ctx, p)
	if err != nil {
		return nil, toStatus(ctx, s.log, err)
	}
	out := &gitv1.SyncListResponse{Syncs: make([]*gitv1.SyncInfo, len(all))}
	for i, sy := range all {
		out.Syncs[i] = toProto(sy)
	}
	return out, nil
}

func (s *Server) Update(ctx context.Context, r *gitv1.SyncUpdateRequest) (*gitv1.SyncUpdateResponse, error) {
	p, err := s.principal(ctx)
	if err != nil {
		return nil, err
	}
	pt := Patch{Name: r.Name, CredentialID: r.CredentialId, AutoPull: r.AutoPull, Branch: r.Branch, Paused: r.Paused}
	if r.IntervalSeconds != nil {
		v := int(*r.IntervalSeconds)
		pt.IntervalSeconds = &v
	}
	sy, err := s.m.Update(ctx, p, r.GetId(), pt)
	if err != nil {
		return nil, toStatus(ctx, s.log, err)
	}
	return &gitv1.SyncUpdateResponse{Sync: toProto(sy)}, nil
}

func (s *Server) Delete(ctx context.Context, r *gitv1.SyncDeleteRequest) (*gitv1.SyncDeleteResponse, error) {
	p, err := s.principal(ctx)
	if err != nil {
		return nil, err
	}
	if err := s.m.Delete(ctx, p, r.GetId(), r.GetDeleteFiles()); err != nil {
		return nil, toStatus(ctx, s.log, err)
	}
	return &gitv1.SyncDeleteResponse{}, nil
}

func (s *Server) SyncNow(ctx context.Context, r *gitv1.SyncNowRequest) (*gitv1.SyncNowResponse, error) {
	p, err := s.principal(ctx)
	if err != nil {
		return nil, err
	}
	sy, err := s.m.Now(ctx, p, r.GetId())
	if err != nil {
		return nil, toStatus(ctx, s.log, err)
	}
	return &gitv1.SyncNowResponse{Sync: toProto(sy)}, nil
}

func (s *Server) History(ctx context.Context, r *gitv1.SyncHistoryRequest) (*gitv1.SyncHistoryResponse, error) {
	p, err := s.principal(ctx)
	if err != nil {
		return nil, err
	}
	h, err := s.m.History(ctx, p, r.GetId(), int(r.GetLimit()))
	if err != nil {
		return nil, toStatus(ctx, s.log, err)
	}
	out := &gitv1.SyncHistoryResponse{Events: make([]*gitv1.SyncHistoryEntry, len(h))}
	for i, e := range h {
		out.Events[i] = &gitv1.SyncHistoryEntry{Time: timestamppb.New(e.Time), Trigger: e.Trigger, OldHead: e.OldHead, NewHead: e.NewHead,
			NewCommits: int32(e.NewCommits), Result: e.Result, Message: e.Message}
	}
	return out, nil
}

func (s *Server) SubscribeEvents(_ *gitv1.SyncSubscribeRequest, stream grpc.ServerStreamingServer[gitv1.SyncEvent]) error {
	p, err := s.principal(stream.Context())
	if err != nil {
		return err
	}
	sub := s.bus.Subscribe(eventbus.SubscribeOptions{Topics: []string{TopicPrefix + p.UserID}, Buffer: 64, Policy: eventbus.DropOldest})
	defer sub.Close()
	if err := stream.SendHeader(metadata.MD{}); err != nil {
		return err
	}
	for {
		select {
		case <-stream.Context().Done():
			return nil
		case msg, ok := <-sub.C():
			if !ok {
				return nil
			}
			ev, ok := msg.Data.(Event)
			if !ok {
				continue
			}
			if err := stream.Send(&gitv1.SyncEvent{Id: ev.ID, Name: ev.Name, State: ev.State, OldHead: ev.OldHead, NewHead: ev.NewHead,
				NewCommits: int32(ev.NewCommits), Error: ev.Error, Time: timestamppb.New(ev.Time)}); err != nil {
				return err
			}
		}
	}
}

// Webhook 不需要呼叫者身分；驗證失敗與未知 id 的回應完全相同。
func (s *Server) Webhook(ctx context.Context, r *gitv1.SyncWebhookRequest) (*gitv1.SyncWebhookResponse, error) {
	err := s.m.Webhook(ctx, r.GetId(), r.GetBody(), WebhookHeaders{GitHubSignature256: r.GetGithubSignature_256(), GiteaSignature: r.GetGiteaSignature(), GitLabToken: r.GetGitlabToken()})
	if err != nil {
		return nil, toStatus(ctx, s.log, err)
	}
	return &gitv1.SyncWebhookResponse{}, nil
}

func (s *Server) OwnerRemoved(ctx context.Context, r *gitv1.SyncOwnerRemovedRequest) (*gitv1.SyncOwnerRemovedResponse, error) {
	p, err := s.principal(ctx)
	if err != nil {
		return nil, err
	}
	if !p.IsAdmin() {
		return nil, status.Error(codes.PermissionDenied, "admin only")
	}
	if err := s.m.OwnerRemoved(ctx, r.GetOwner()); err != nil {
		return nil, toStatus(ctx, s.log, err)
	}
	return &gitv1.SyncOwnerRemovedResponse{}, nil
}

// CredServer 實作 gitv1.CredentialServiceServer。
type CredServer struct {
	gitv1.UnimplementedCredentialServiceServer
	st  *cred.Store
	log *slog.Logger
}

func credProto(m cred.Meta) *gitv1.CredInfo {
	return &gitv1.CredInfo{Id: m.ID, Label: m.Label, Kind: m.Kind, Host: m.Host, Username: m.Username, Fingerprint: m.Fingerprint,
		PublicKey: m.PublicKey, Created: timestamppb.New(m.Created)}
}

func (s *CredServer) List(ctx context.Context, _ *gitv1.CredListRequest) (*gitv1.CredListResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	l, err := s.st.List(ctx, p.UserID)
	if err != nil {
		return nil, toStatus(ctx, s.log, err)
	}
	out := &gitv1.CredListResponse{Credentials: make([]*gitv1.CredInfo, len(l))}
	for i, m := range l {
		out.Credentials[i] = credProto(m)
	}
	return out, nil
}

func (s *CredServer) Create(ctx context.Context, r *gitv1.CredCreateRequest) (*gitv1.CredCreateResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	m, err := s.st.Create(ctx, p.UserID, cred.New{Kind: r.GetKind(), Label: r.GetLabel(), Host: r.GetHost(), Username: r.GetUsername(), Secret: r.GetSecret()})
	if err != nil {
		return nil, toStatus(ctx, s.log, err)
	}
	return &gitv1.CredCreateResponse{Credential: credProto(m)}, nil
}

func (s *CredServer) GenerateSSH(ctx context.Context, r *gitv1.CredGenerateSSHRequest) (*gitv1.CredCreateResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	m, err := s.st.GenerateSSH(ctx, p.UserID, r.GetLabel())
	if err != nil {
		return nil, toStatus(ctx, s.log, err)
	}
	return &gitv1.CredCreateResponse{Credential: credProto(m)}, nil
}

func (s *CredServer) Delete(ctx context.Context, r *gitv1.CredDeleteRequest) (*gitv1.CredDeleteResponse, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if err := s.st.Delete(ctx, p.UserID, r.GetId()); err != nil {
		return nil, toStatus(ctx, s.log, err)
	}
	return &gitv1.CredDeleteResponse{}, nil
}

func (s *CredServer) GetIdentity(ctx context.Context, _ *gitv1.CredGetIdentityRequest) (*gitv1.CredIdentity, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	n, e, err := s.st.Identity(ctx, p.UserID)
	if err != nil {
		return nil, toStatus(ctx, s.log, err)
	}
	return &gitv1.CredIdentity{Name: n, Email: e}, nil
}

func (s *CredServer) SetIdentity(ctx context.Context, r *gitv1.CredIdentity) (*gitv1.CredIdentity, error) {
	p, err := rpc.RequirePrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if err := s.st.SetIdentity(ctx, p.UserID, r.GetName(), r.GetEmail()); err != nil {
		return nil, toStatus(ctx, s.log, err)
	}
	n, e, err := s.st.Identity(ctx, p.UserID)
	if err != nil {
		return nil, toStatus(ctx, s.log, err)
	}
	return &gitv1.CredIdentity{Name: n, Email: e}, nil
}
