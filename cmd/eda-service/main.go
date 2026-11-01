// eda-service 以 gRPC（Unix socket）提供 EdaService：kicad-cli 匯出與函式庫索引（SQLite FTS5）。
// 由 service-manager 依 services/eda-service/service.yaml 以 on_demand 方式啟停。
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"google.golang.org/grpc"
	"google.golang.org/grpc/health"
	"google.golang.org/grpc/health/grpc_health_v1"

	"webos/internal/common"
	"webos/internal/eda"
	edav1 "webos/internal/pb/webos/eda/v1"
	registryv1 "webos/internal/pb/webos/registry/v1"
	"webos/internal/rpc"
	"webos/internal/vfs"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "eda-service:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	fl := flag.NewFlagSet("eda-service", flag.ContinueOnError)
	configPath := fl.String("config", "", "path to YAML config file (optional)")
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

	if err := cfg.EnsureVolumeRoots(); err != nil {
		return err
	}
	v, err := vfs.New(cfg.Volumes, vfs.Options{})
	if err != nil {
		return err
	}
	defer v.Close()

	index, err := eda.OpenIndex(ctx, filepath.Join(cfg.DataDir, "eda.db"))
	if err != nil {
		return err
	}
	defer index.Close()

	runner := &eda.Runner{Command: cfg.Eda.KicadCLI, Timeout: cfg.Eda.ExportTimeout}
	exp := &eda.Exporter{
		VFS: v, Runner: runner,
		Stager: &eda.Stager{VFS: v, WorkRoot: filepath.Join(cfg.DataDir, "tmp", "eda"), MaxBytes: int64(cfg.Eda.MaxProjectMB) << 20},
	}
	// 上次異常結束可能留下暫存專案。
	_ = os.RemoveAll(exp.Stager.WorkRoot)

	ln, err := rpc.Listen(cfg.SocketPath("eda"))
	if err != nil {
		return err
	}
	srv := grpc.NewServer(rpc.ServerOptions(logger)...)
	edav1.RegisterEdaServiceServer(srv, eda.NewServer(exp, index, logger))
	hs := health.NewServer()
	grpc_health_v1.RegisterHealthServer(srv, hs)

	gw, err := rpc.Dial(cfg.SocketPath("gateway"))
	if err != nil {
		return err
	}
	defer gw.Close()
	go rpc.KeepRegistered(ctx, gw, &registryv1.RegisterRequest{Name: "eda", Version: eda.Version}, logger)

	errCh := make(chan error, 1)
	go func() { errCh <- srv.Serve(ln) }()
	logger.Info("eda-service listening", "socket", "eda.sock", "kicad_cli", cfg.Eda.KicadCLI)
	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
	}
	logger.Info("eda-service shutting down")
	hs.Shutdown()
	srv.Stop() // 取消進行中的匯出（kicad-cli 隨 ctx 結束）
	_ = os.RemoveAll(exp.Stager.WorkRoot)
	return nil
}
