// git-service 以 gRPC（Unix socket）提供 GitService：圖形化 Git 的 repo 操作（docs/GIT_API.md）。
// 由 service-manager 依 services/git-service/service.yaml 以 always 方式啟動（自動同步排程器需要常駐）。
//
// 它同時是 git 的 GIT_ASKPASS 協助程式：git 以 WEBOS_GIT_ASKPASS=1 重新執行本程式來取得 HTTPS 帳密
// （帳密只存在於該 git 行程的環境變數，見 internal/git/safe）。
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
	"webos/internal/git"
	"webos/internal/git/gitsync"
	"webos/internal/git/safe"
	gitv1 "webos/internal/pb/webos/git/v1"
	registryv1 "webos/internal/pb/webos/registry/v1"
	"webos/internal/rpc"
	"webos/internal/vfs"
)

func main() {
	if safe.RunAskpassIfRequested(os.Args, os.Getenv, os.Stdout) {
		return
	}
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "git-service:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	fl := flag.NewFlagSet("git-service", flag.ContinueOnError)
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
	v, err := vfs.New(cfg.Volumes, vfs.Options{}) // 只用來解析 RealDir 與檢查權限
	if err != nil {
		return err
	}
	defer v.Close()

	gcfg := git.ConfigFrom(cfg.Git, cfg.DataDir)
	if exe, err := os.Executable(); err == nil {
		gcfg.Askpass = exe
	}
	svc, err := git.New(v, gcfg, logger)
	if err != nil {
		return err
	}
	// 預設值：只能存取公開 repo；身分為 <id>/<id>@webos.local。整合憑證儲存時在下方替換。
	svc.Creds = git.NoCredentials{}
	svc.Identity = git.DefaultIdentity{}

	ln, err := rpc.Listen(cfg.SocketPath("git"))
	if err != nil {
		return err
	}
	srv := grpc.NewServer(rpc.ServerOptions(logger)...)
	gitv1.RegisterGitServiceServer(srv, git.NewServer(svc, logger))

	// 憑證儲存與自動同步：建立後取代預設的憑證／身分提供者，並註冊 Sync／Credential 服務。
	stopSync, creds, ids, err := gitsync.RegisterSync(srv, gitsync.Deps{
		DataDir: cfg.DataDir, Config: gitsync.ConfigFromCommon(cfg.Git),
		Logger: logger, VFS: v, Runner: svc.Runner,
	})
	if err != nil {
		return err
	}
	defer stopSync()
	svc.Creds, svc.Identity = creds, ids

	hs := health.NewServer()
	grpc_health_v1.RegisterHealthServer(srv, hs)

	gw, err := rpc.Dial(cfg.SocketPath("gateway"))
	if err != nil {
		return err
	}
	defer gw.Close()
	go rpc.KeepRegistered(ctx, gw, &registryv1.RegisterRequest{Name: "git", Version: git.Version}, logger)

	errCh := make(chan error, 1)
	go func() { errCh <- srv.Serve(ln) }()
	logger.Info("git-service listening", "socket", "git.sock", "git", cfg.Git.Binary)
	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
	}
	logger.Info("git-service shutting down")
	hs.Shutdown()
	srv.Stop() // 取消進行中的操作（git 行程隨 ctx 結束）
	return nil
}
