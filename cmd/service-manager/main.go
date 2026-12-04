// service-manager 依 services/<id>/service.yaml 管理各服務的生命週期（啟停、lease、閒置停止、依賴、記憶體預算）。
//
//	service-manager [-config file]           啟動管理器
//	service-manager validate [-config file]  只驗證 manifest 並列出服務（CI／安裝腳本使用）
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"google.golang.org/grpc"
	"google.golang.org/grpc/health"
	"google.golang.org/grpc/health/grpc_health_v1"

	"webos/internal/common"
	smv1 "webos/internal/pb/webos/servicemanager/v1"
	"webos/internal/rpc"
	"webos/internal/svcmgr"
	"webos/internal/version"
)

func main() {
	args := os.Args[1:]
	var err error
	if len(args) > 0 && (args[0] == "version" || args[0] == "-version" || args[0] == "--version") {
		fmt.Println("service-manager", version.String())
		return
	}
	if len(args) > 0 && args[0] == "validate" {
		err = runValidate(args[1:], os.Stdout)
	} else {
		err = run(args)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "service-manager:", err)
		os.Exit(1)
	}
}

func volumeRoots(cfg common.Config) []string {
	roots := make([]string, 0, len(cfg.Volumes))
	for _, v := range cfg.Volumes {
		roots = append(roots, v.Root)
	}
	return roots
}

// policyPath 回傳 SetPolicy 覆寫的保存位置 <data_dir>/svcmgr/policy.json。目錄的規則與 manifest 目錄相同
// （不在任何 VFS volume 內、只有 root 或目前使用者可寫），使用者無法經檔案管理員修改服務的啟動方式。
func policyPath(cfg common.Config) (string, error) {
	dir := filepath.Join(cfg.DataDir, "svcmgr")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	if err := svcmgr.CheckTrustedDir(dir, volumeRoots(cfg)); err != nil {
		return "", err
	}
	return filepath.Join(dir, "policy.json"), nil
}

func loadManifests(cfg common.Config) ([]*svcmgr.Manifest, error) {
	if err := svcmgr.CheckTrustedDir(cfg.SvcMgr.ServicesDir, volumeRoots(cfg)); err != nil {
		return nil, err
	}
	return svcmgr.LoadDir(cfg.SvcMgr.ServicesDir, svcmgr.Env{
		BinDir: cfg.SvcMgr.BinDir, SocketDir: cfg.SocketDir, DataDir: cfg.DataDir,
	})
}

func runValidate(args []string, out io.Writer) error {
	fl := flag.NewFlagSet("validate", flag.ContinueOnError)
	configPath := fl.String("config", "", "path to YAML config file (optional)")
	if err := fl.Parse(args); err != nil {
		return err
	}
	cfg, err := common.LoadConfig(*configPath)
	if err != nil {
		return err
	}
	ms, err := loadManifests(cfg)
	if err != nil {
		return err
	}
	for _, m := range ms {
		fmt.Fprintf(out, "%-16s %-9s %-10s mem=%dMB deps=%v\n", m.ID, m.Runtime, m.StartMode, m.MemoryMB, m.DependsOn)
	}
	fmt.Fprintf(out, "%d manifests OK\n", len(ms))
	return nil
}

func run(args []string) error {
	fl := flag.NewFlagSet("service-manager", flag.ContinueOnError)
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
	ms, err := loadManifests(cfg)
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	cfgPath := *configPath
	if cfgPath != "" {
		if cfgPath, err = filepath.Abs(cfgPath); err != nil {
			return err
		}
	}
	policyFile, err := policyPath(cfg)
	if err != nil {
		// 覆寫仍會生效，只是重啟後不保留；不讓 service-manager 因此無法啟動。
		logger.Warn("service policy overrides will not be persisted", "err", err)
	}
	switch cfg.SvcMgr.ResourceLimits {
	case svcmgr.LimitsAuto, svcmgr.LimitsScope, svcmgr.LimitsRSS:
	default:
		return fmt.Errorf("svcmgr.resource_limits must be auto, scope or rss")
	}
	drivers := map[string]svcmgr.Driver{
		svcmgr.RuntimeProcess: svcmgr.NewProcessDriver(cfg.SvcMgr.ResourceLimits),
		svcmgr.RuntimeDocker:  &svcmgr.DockerDriver{Socket: cfg.SvcMgr.DockerSocket},
		svcmgr.RuntimeRemote:  svcmgr.RemoteDriver{},
		svcmgr.RuntimeSystemd: svcmgr.SystemdDriver{},
	}
	mgr, err := svcmgr.New(ms, svcmgr.Options{
		Drivers:    drivers,
		ConfigPath: cfgPath, MemoryBudgetMB: cfg.SvcMgr.MemoryBudgetMB,
		StopGrace: cfg.SvcMgr.StopGrace, Logger: logger,
		PolicyFile: policyFile,
	})
	if err != nil {
		return err
	}

	ln, err := rpc.Listen(cfg.SocketPath("svcmgr"))
	if err != nil {
		return err
	}
	srv := grpc.NewServer(rpc.ServerOptions(logger)...)
	smv1.RegisterServiceManagerServiceServer(srv, svcmgr.NewServer(mgr, logger))
	hs := health.NewServer()
	grpc_health_v1.RegisterHealthServer(srv, hs)

	errCh := make(chan error, 1)
	go func() { errCh <- srv.Serve(svcmgr.PeerCredListener(ln, svcmgr.DefaultAllowedUIDs()...)) }()
	runCtx, cancelRun := context.WithCancel(ctx)
	defer cancelRun()
	go mgr.Run(runCtx)
	logger.Info("service-manager listening", "socket", "svcmgr.sock", "services", len(ms), "memory_budget_mb", cfg.SvcMgr.MemoryBudgetMB)

	select {
	case err := <-errCh:
		if err != nil && !errors.Is(err, grpc.ErrServerStopped) {
			mgr.Close()
			return err
		}
	case <-ctx.Done():
	}
	logger.Info("service-manager shutting down")
	cancelRun()
	hs.Shutdown()
	srv.Stop() // Watch 等長連線串流不阻擋關閉
	mgr.Close()
	return nil
}
