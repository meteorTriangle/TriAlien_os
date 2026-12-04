package svcmgr

import (
	"context"
	"fmt"
	"net"
	"strings"
	"time"

	"google.golang.org/grpc/health/grpc_health_v1"

	"webos/internal/rpc"
)

// HealthChecker 判斷服務是否 ready。可替換以便測試。
type HealthChecker func(ctx context.Context, m *Manifest) error

// DefaultHealth 依 manifest.health 檢查：socket 只確認可連線；grpc 呼叫 grpc.health.v1。
func DefaultHealth(ctx context.Context, m *Manifest) error {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if !strings.Contains(m.Socket, "://") { // Unix socket：先確認可連線（socket 健康檢查只做這一步）
		var d net.Dialer
		c, err := d.DialContext(ctx, "unix", m.Socket)
		if err != nil {
			return err
		}
		c.Close()
		if m.Health == HealthSocket {
			return nil
		}
	}
	conn, err := rpc.DialAddr(m.Socket)
	if err != nil {
		return err
	}
	defer conn.Close()
	resp, err := grpc_health_v1.NewHealthClient(conn).Check(ctx, &grpc_health_v1.HealthCheckRequest{})
	if err != nil {
		return err
	}
	if resp.GetStatus() != grpc_health_v1.HealthCheckResponse_SERVING {
		return fmt.Errorf("health status %s", resp.GetStatus())
	}
	return nil
}
