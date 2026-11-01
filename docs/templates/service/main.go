//go:build ignore

// hello-service：外掛服務範本。複製到 cmd/<你的服務>/main.go（見 docs/SERVICES.md）即可被 `make build` 與 Dockerfile 建置。
//
// 一個服務要做的事只有三件：
//  1. 在 cfg.SocketPath("<名稱>") 建立 Unix socket 並提供 gRPC（至少有 grpc.health.v1，manifest 設 health: grpc；
//     只想確認「能連線」可設 health: socket，此時不需要 health 服務）。
//  2. 向 Gateway 註冊（rpc.KeepRegistered），讓它出現在服務註冊表。
//  3. 收到 SIGTERM 時優雅結束。
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"google.golang.org/grpc"
	"google.golang.org/grpc/health"
	"google.golang.org/grpc/health/grpc_health_v1"

	"webos/internal/common"
	registryv1 "webos/internal/pb/webos/registry/v1"
	"webos/internal/rpc"
)

const (
	name    = "hello" // socket 檔名：<socket_dir>/hello.sock，要與 service.yaml 的 socket 一致
	version = "0.1.0"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "hello-service:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	fl := flag.NewFlagSet("hello-service", flag.ContinueOnError)
	configPath := fl.String("config", "", "path to YAML config file (optional)") // pass_config: true 時由 service-manager 帶入
	if err := fl.Parse(args); err != nil {
		return err
	}
	cfg, err := common.LoadConfig(*configPath)
	if err != nil {
		return err
	}
	logger, err := common.NewLogger(cfg.Log, os.Stderr)
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	ln, err := rpc.Listen(cfg.SocketPath(name))
	if err != nil {
		return err
	}
	srv := grpc.NewServer(rpc.ServerOptions(logger)...)
	hs := health.NewServer()
	hs.SetServingStatus("", grpc_health_v1.HealthCheckResponse_SERVING)
	grpc_health_v1.RegisterHealthServer(srv, hs)
	// 在這裡註冊你自己的 gRPC 服務（proto 放在 proto/webos/<名稱>/，以 `make proto` 產生）。

	gw, err := rpc.Dial(cfg.SocketPath("gateway"))
	if err != nil {
		return err
	}
	defer gw.Close()
	go rpc.KeepRegistered(ctx, gw, &registryv1.RegisterRequest{Name: name, Version: version}, logger)

	errCh := make(chan error, 1)
	go func() { errCh <- srv.Serve(ln) }()
	logger.Info("hello-service listening", "socket", name+".sock")
	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
		srv.GracefulStop()
		return nil
	}
}
