// term-service 以 gRPC（Unix socket）提供 pty 終端機（僅限 admin），並向 Gateway 註冊。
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
	registryv1 "webos/internal/pb/webos/registry/v1"
	smv1 "webos/internal/pb/webos/servicemanager/v1"
	termv1 "webos/internal/pb/webos/term/v1"
	"webos/internal/rpc"
	"webos/internal/svcmgr"
	"webos/internal/term"
)

const version = "0.6.0"

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "term-service:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	fl := flag.NewFlagSet("term-service", flag.ContinueOnError)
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

	svc, err := term.New(term.Options{Shell: cfg.Term.Shell, IdleTimeout: cfg.Term.IdleTimeout, Logger: logger})
	if err != nil {
		return err
	}
	defer svc.Close()

	ln, err := rpc.Listen(cfg.SocketPath("term"))
	if err != nil {
		return err
	}
	// R5：有進行中的串流（pty session）時對 service-manager 回報使用中，全部結束後才開始閒置倒數。
	mgrConn, err := rpc.Dial(cfg.SocketPath("svcmgr"))
	if err != nil {
		return err
	}
	defer mgrConn.Close()
	usage := svcmgr.NewUsageReporter(smv1.NewServiceManagerServiceClient(mgrConn), "term-service", logger)
	defer usage.Close()
	srv := grpc.NewServer(append(rpc.ServerOptions(logger), grpc.ChainStreamInterceptor(usage.StreamInterceptor()))...)
	termv1.RegisterTermServiceServer(srv, svc)

	gw, err := rpc.Dial(cfg.SocketPath("gateway"))
	if err != nil {
		return err
	}
	defer gw.Close()
	go rpc.KeepRegistered(ctx, gw, &registryv1.RegisterRequest{Name: "term", Version: version}, logger)

	errCh := make(chan error, 1)
	go func() { errCh <- srv.Serve(ln) }()
	logger.Info("term-service listening", "socket", "term.sock", "shell", cfg.Term.Shell, "idle_timeout", cfg.Term.IdleTimeout.String())
	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
	}
	logger.Info("term-service shutting down")
	svc.Close() // 結束所有終端機，讓 GracefulStop 不被卡住
	srv.GracefulStop()
	return nil
}
