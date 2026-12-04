// sys-service 以 gRPC（Unix socket）提供系統資源使用狀況（CPU、記憶體、磁碟、溫度、網路），並週期推送。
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
	sysv1 "webos/internal/pb/webos/sys/v1"
	"webos/internal/rpc"
	"webos/internal/svcmgr"
	"webos/internal/sysinfo"
)

const version = "0.6.0"

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "sys-service:", err)
		os.Exit(1)
	}
}

// diskSpecs 回報 data_dir 與各 volume 所在檔案系統的容量；只以名稱對外顯示。
func diskSpecs(cfg common.Config) []sysinfo.DiskSpec {
	out := []sysinfo.DiskSpec{{Name: "data", Dir: cfg.DataDir}}
	for _, v := range cfg.Volumes {
		out = append(out, sysinfo.DiskSpec{Name: v.Name, Dir: v.Root})
	}
	return out
}

func run(args []string) error {
	fl := flag.NewFlagSet("sys-service", flag.ContinueOnError)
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

	svc := sysinfo.NewService(sysinfo.NewCollector(sysinfo.Options{Disks: diskSpecs(cfg)}), cfg.Sys.Interval, logger)
	defer svc.Close()
	go svc.Run(ctx)

	ln, err := rpc.Listen(cfg.SocketPath("sys"))
	if err != nil {
		return err
	}
	// R5：有進行中的串流（Watch）時對 service-manager 回報使用中，全部結束後才開始閒置倒數。
	mgrConn, err := rpc.Dial(cfg.SocketPath("svcmgr"))
	if err != nil {
		return err
	}
	defer mgrConn.Close()
	usage := svcmgr.NewUsageReporter(smv1.NewServiceManagerServiceClient(mgrConn), "sys-service", logger)
	defer usage.Close()
	srv := grpc.NewServer(append(rpc.ServerOptions(logger), grpc.ChainStreamInterceptor(usage.StreamInterceptor()))...)
	sysv1.RegisterSysServiceServer(srv, svc)

	gw, err := rpc.Dial(cfg.SocketPath("gateway"))
	if err != nil {
		return err
	}
	defer gw.Close()
	go rpc.KeepRegistered(ctx, gw, &registryv1.RegisterRequest{Name: "sys", Version: version}, logger)

	errCh := make(chan error, 1)
	go func() { errCh <- srv.Serve(ln) }()
	logger.Info("sys-service listening", "socket", "sys.sock", "interval", cfg.Sys.Interval.String())
	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
	}
	logger.Info("sys-service shutting down")
	svc.Close() // 結束所有 Watch 串流
	srv.GracefulStop()
	return nil
}
