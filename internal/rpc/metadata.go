package rpc

import (
	"context"
	"log/slog"
	"strings"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"

	"webos/internal/common"
)

// gRPC metadata 鍵。Gateway 驗證 Session 後填入，各服務信任（socket 只有服務帳號可連線）。
const (
	MDUserID    = "x-user-id"
	MDGroups    = "x-groups"
	MDRequestID = "x-request-id"
)

const maxGroups = 64

type principalKey struct{}

// OutgoingContext 把呼叫者身分與 ctx 中的 request id 放進送出的 metadata。
func OutgoingContext(ctx context.Context, p common.Principal) context.Context {
	kv := []string{MDUserID, p.UserID, MDGroups, strings.Join(p.Groups, ",")}
	if id, ok := common.RequestIDFromContext(ctx); ok {
		kv = append(kv, MDRequestID, id)
	}
	return metadata.AppendToOutgoingContext(ctx, kv...)
}

// PrincipalFromContext 回傳伺服器端攔截器解析出的呼叫者身分。
func PrincipalFromContext(ctx context.Context) (common.Principal, bool) {
	p, ok := ctx.Value(principalKey{}).(common.Principal)
	return p, ok
}

// RequirePrincipal 與 PrincipalFromContext 相同，但缺少身分時回傳 Unauthenticated。
func RequirePrincipal(ctx context.Context) (common.Principal, error) {
	p, ok := PrincipalFromContext(ctx)
	if !ok {
		return common.Principal{}, status.Error(codes.Unauthenticated, "missing caller identity")
	}
	return p, nil
}

// identity 從收到的 metadata 解析身分與 request id。沒有 x-user-id 時不設定身分；
// 格式不正確時回傳 Unauthenticated。
func identity(ctx context.Context) (context.Context, error) {
	md, _ := metadata.FromIncomingContext(ctx)
	if ids := md.Get(MDRequestID); len(ids) == 1 && common.ValidRequestID(ids[0]) {
		ctx = common.WithRequestID(ctx, ids[0])
	}
	users := md.Get(MDUserID)
	if len(users) == 0 {
		return ctx, nil
	}
	if len(users) != 1 || !common.ValidUserID(users[0]) {
		return nil, status.Error(codes.Unauthenticated, "invalid caller identity")
	}
	p := common.Principal{UserID: users[0]}
	gs := md.Get(MDGroups)
	if len(gs) > 1 {
		return nil, status.Error(codes.Unauthenticated, "invalid caller groups")
	}
	if len(gs) == 1 && gs[0] != "" {
		p.Groups = strings.Split(gs[0], ",")
		if len(p.Groups) > maxGroups {
			return nil, status.Error(codes.Unauthenticated, "invalid caller groups")
		}
		for _, g := range p.Groups {
			if !common.ValidUserID(g) {
				return nil, status.Error(codes.Unauthenticated, "invalid caller groups")
			}
		}
	}
	return context.WithValue(ctx, principalKey{}, p), nil
}

// ServerOptions 回傳解析身分並記錄錯誤的攔截器。
func ServerOptions(logger *slog.Logger) []grpc.ServerOption {
	return []grpc.ServerOption{
		grpc.ChainUnaryInterceptor(func(ctx context.Context, req any, info *grpc.UnaryServerInfo, h grpc.UnaryHandler) (any, error) {
			ctx, err := identity(ctx)
			if err != nil {
				return nil, err
			}
			resp, err := h(ctx, req)
			logRPC(ctx, logger, info.FullMethod, err)
			return resp, err
		}),
		grpc.ChainStreamInterceptor(func(srv any, ss grpc.ServerStream, info *grpc.StreamServerInfo, h grpc.StreamHandler) error {
			ctx, err := identity(ss.Context())
			if err != nil {
				return err
			}
			err = h(srv, &wrappedStream{ServerStream: ss, ctx: ctx})
			logRPC(ctx, logger, info.FullMethod, err)
			return err
		}),
	}
}

func logRPC(ctx context.Context, logger *slog.Logger, method string, err error) {
	if logger == nil {
		return
	}
	code := status.Code(err)
	attrs := []any{"method", method, "code", code.String()}
	if p, ok := PrincipalFromContext(ctx); ok {
		attrs = append(attrs, "user", p.UserID)
	}
	switch code {
	case codes.OK, codes.Canceled:
		logger.DebugContext(ctx, "rpc", attrs...)
	case codes.Internal, codes.Unknown, codes.DataLoss:
		logger.ErrorContext(ctx, "rpc", append(attrs, "err", err)...)
	default:
		logger.InfoContext(ctx, "rpc", attrs...)
	}
}

type wrappedStream struct {
	grpc.ServerStream
	ctx context.Context
}

func (w *wrappedStream) Context() context.Context { return w.ctx }
