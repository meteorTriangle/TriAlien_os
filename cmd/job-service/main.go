// job-service 以 gRPC（Unix socket）提供 JobService：SQLite 持久化的背景任務佇列。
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

	"webos/internal/common"
	"webos/internal/jobs"
	edav1 "webos/internal/pb/webos/eda/v1"
	gitv1 "webos/internal/pb/webos/git/v1"
	jobv1 "webos/internal/pb/webos/job/v1"
	registryv1 "webos/internal/pb/webos/registry/v1"
	smv1 "webos/internal/pb/webos/servicemanager/v1"
	"webos/internal/rpc"
	"webos/internal/svcmgr"
)

const version = "0.10.0"

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "job-service:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	fl := flag.NewFlagSet("job-service", flag.ContinueOnError)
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

	m, err := jobs.Open(ctx, filepath.Join(cfg.DataDir, "jobs.db"), jobs.Options{
		Concurrency: cfg.Jobs.Concurrency, Retention: cfg.Jobs.Retention, Logger: logger,
	})
	if err != nil {
		return err
	}
	defer m.Close()
	m.Register(jobs.DemoSleepType, jobs.DemoSleep)

	// eda.export：任務期間向 service-manager 持有 eda-service 的 lease。
	mgrConn, err := rpc.Dial(cfg.SocketPath("svcmgr"))
	if err != nil {
		return err
	}
	defer mgrConn.Close()
	mgr := smv1.NewServiceManagerServiceClient(mgrConn)
	services := svcmgr.NewServiceClient(mgr)
	defer services.Close()
	eda := &jobs.EdaExport{
		Mgr: mgr, Logger: logger,
		Dial: func(socket string) (edav1.EdaServiceClient, error) {
			conn, err := services.Dial(socket)
			if err != nil {
				return nil, err
			}
			return edav1.NewEdaServiceClient(conn), nil
		},
	}
	m.Register(jobs.EdaExportType, eda.Handle)
	// git.clone／fetch／pull／push：以擁有者身分呼叫 git-service（always 服務；Conn 會確保它已啟動）。
	for typ, h := range jobs.NewGitOps(func(ctx context.Context) (gitv1.GitServiceClient, error) {
		conn, err := services.Conn(ctx, jobs.GitServiceID)
		if err != nil {
			return nil, svcmgr.FriendlyError(err)
		}
		return gitv1.NewGitServiceClient(conn), nil
	}, logger) {
		m.Register(typ, h)
	}
	if err := m.Start(ctx); err != nil {
		return err
	}

	ln, err := rpc.Listen(cfg.SocketPath("job"))
	if err != nil {
		return err
	}
	srv := grpc.NewServer(rpc.ServerOptions(logger)...)
	jobv1.RegisterJobServiceServer(srv, jobs.NewGRPCServer(m, logger))

	gw, err := rpc.Dial(cfg.SocketPath("gateway"))
	if err != nil {
		return err
	}
	defer gw.Close()
	go rpc.KeepRegistered(ctx, gw, &registryv1.RegisterRequest{Name: "job", Version: version}, logger)

	errCh := make(chan error, 1)
	go func() { errCh <- srv.Serve(ln) }()
	logger.Info("job-service listening", "socket", "job.sock", "concurrency", cfg.Jobs.Concurrency)
	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
	}
	logger.Info("job-service shutting down")
	m.Close() // 中止執行中任務（保留 queued）並關閉匯流排，結束 Watch 串流
	srv.GracefulStop()
	return nil
}
