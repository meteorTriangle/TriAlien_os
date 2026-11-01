// fs-service 以 gRPC（Unix socket）提供 FileService，並向 Gateway 註冊。
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"google.golang.org/grpc"

	"webos/internal/common"
	"webos/internal/eventbus"
	"webos/internal/fsservice"
	fsv1 "webos/internal/pb/webos/fs/v1"
	registryv1 "webos/internal/pb/webos/registry/v1"
	"webos/internal/rpc"
	"webos/internal/vfs"
)

const version = "0.4.0"

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "fs-service:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	fl := flag.NewFlagSet("fs-service", flag.ContinueOnError)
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

	bus := eventbus.New()
	defer bus.Close()
	if err := cfg.EnsureVolumeRoots(); err != nil {
		return err
	}
	v, err := vfs.New(cfg.Volumes, vfs.Options{OnEvent: fsservice.PublishTo(bus)})
	if err != nil {
		return err
	}
	defer v.Close()

	ln, err := rpc.Listen(cfg.SocketPath("fs"))
	if err != nil {
		return err
	}
	srv := grpc.NewServer(rpc.ServerOptions(logger)...)
	fsv1.RegisterFileServiceServer(srv, fsservice.New(v, bus, logger))

	gw, err := rpc.Dial(cfg.SocketPath("gateway"))
	if err != nil {
		return err
	}
	defer gw.Close()
	go rpc.KeepRegistered(ctx, gw, &registryv1.RegisterRequest{Name: "fs", Version: version}, logger)

	errCh := make(chan error, 1)
	go func() { errCh <- srv.Serve(ln) }()
	logger.Info("fs-service listening", "socket", "fs.sock")
	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
	}
	logger.Info("fs-service shutting down")
	bus.Close() // 結束所有 Watch 串流，讓 GracefulStop 不被卡住
	srv.GracefulStop()
	return nil
}
