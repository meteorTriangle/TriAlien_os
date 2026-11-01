package rpc

import (
	"context"
	"log/slog"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	registryv1 "webos/internal/pb/webos/registry/v1"
)

// KeepRegistered 向 Gateway 註冊服務並持續心跳，直到 ctx 結束（結束時嘗試取消註冊）。
// Gateway 尚未啟動、重啟或判定逾時時會自動重新註冊。
func KeepRegistered(ctx context.Context, conn grpc.ClientConnInterface, req *registryv1.RegisterRequest, logger *slog.Logger) {
	cl := registryv1.NewRegistryServiceClient(conn)
	const (
		minRetry = 200 * time.Millisecond
		maxRetry = 10 * time.Second
	)
	retry := minRetry
	for ctx.Err() == nil {
		resp, err := cl.Register(ctx, req)
		if err != nil {
			if status.Code(err) == codes.InvalidArgument {
				logger.Error("service registration rejected", "service", req.GetName(), "err", err)
				return
			}
			logger.Debug("service registration failed; retrying", "service", req.GetName(), "err", err)
			if !sleep(ctx, retry) {
				return
			}
			retry = min(retry*2, maxRetry)
			continue
		}
		retry = minRetry
		logger.Info("service registered", "service", req.GetName())
		interval := max(time.Duration(resp.GetHeartbeatIntervalMs())*time.Millisecond, 50*time.Millisecond)
		heartbeat(ctx, cl, req.GetName(), resp.GetInstanceId(), interval, logger)
		if ctx.Err() != nil {
			uctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second)
			_, _ = cl.Unregister(uctx, &registryv1.UnregisterRequest{Name: req.GetName(), InstanceId: resp.GetInstanceId()})
			cancel()
		}
	}
}

// heartbeat 定期心跳；回傳表示需要重新註冊或 ctx 結束。
func heartbeat(ctx context.Context, cl registryv1.RegistryServiceClient, name, id string, interval time.Duration, logger *slog.Logger) {
	for sleep(ctx, interval) {
		_, err := cl.Heartbeat(ctx, &registryv1.HeartbeatRequest{Name: name, InstanceId: id})
		if err != nil {
			if ctx.Err() == nil {
				logger.Warn("heartbeat failed; re-registering", "service", name, "code", status.Code(err).String())
			}
			return
		}
	}
}

func sleep(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}
