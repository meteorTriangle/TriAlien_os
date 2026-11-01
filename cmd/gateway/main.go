package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"

	"google.golang.org/grpc"

	"webos/internal/auth"
	"webos/internal/common"
	"webos/internal/eventbus"
	"webos/internal/fsservice"
	fsv1 "webos/internal/pb/webos/fs/v1"
	jobv1 "webos/internal/pb/webos/job/v1"
	registryv1 "webos/internal/pb/webos/registry/v1"
	smv1 "webos/internal/pb/webos/servicemanager/v1"
	sysv1 "webos/internal/pb/webos/sys/v1"
	termv1 "webos/internal/pb/webos/term/v1"
	"webos/internal/registry"
	"webos/internal/rpc"
	"webos/internal/svcmgr"
	"webos/internal/version"
	"webos/internal/vfs"
)

func main() {
	var err error
	sub := ""
	if len(os.Args) > 1 {
		sub = os.Args[1]
	}
	switch sub {
	case "version", "-version", "--version":
		fmt.Println("gateway", version.String())
	case "useradd":
		err = runUserAdd(context.Background(), os.Args[2:], os.Stdin, os.Stdout)
	case "backup":
		err = runBackup(context.Background(), os.Args[2:], os.Stdout)
	case "restore":
		err = runRestore(context.Background(), os.Args[2:], os.Stdout)
	case "healthcheck":
		err = runHealthcheck(os.Args[2:], os.Stdout)
	default:
		err = run(os.Args[1:])
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "gateway:", err)
		os.Exit(1)
	}
}

func authDBPath(cfg common.Config) string {
	return filepath.Join(cfg.DataDir, "auth.db")
}

func run(args []string) error {
	fs := flag.NewFlagSet("gateway", flag.ContinueOnError)
	configPath := fs.String("config", "", "path to YAML config file (optional)")
	if err := fs.Parse(args); err != nil {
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

	authSvc, err := auth.Open(ctx, authDBPath(cfg), cfg.Auth)
	if err != nil {
		return err
	}
	defer authSvc.Close()
	if users, err := authSvc.ListUsers(ctx); err == nil && len(users) == 0 {
		logger.Warn("no users exist; create an admin with: gateway useradd -groups admin,users <name>")
	}

	if err := cfg.EnsureVolumeRoots(); err != nil {
		return err
	}
	bus := eventbus.New()
	defer bus.Close()
	v, err := vfs.New(cfg.Volumes, vfs.Options{OnEvent: fsservice.PublishTo(bus)})
	if err != nil {
		return err
	}
	defer v.Close()

	reg := registry.New(registry.Options{OnChange: func(ev registry.Event) {
		logger.Info("registry change", "type", string(ev.Type), "service", ev.Service)
	}})
	rln, err := rpc.Listen(cfg.SocketPath("gateway"))
	if err != nil {
		return err
	}
	rsrv := grpc.NewServer(rpc.ServerOptions(logger)...)
	registryv1.RegisterRegistryServiceServer(rsrv, registry.NewGRPCServer(reg))
	go func() {
		if err := rsrv.Serve(rln); err != nil {
			logger.Error("registry server stopped", "err", err)
		}
	}()
	defer rsrv.Stop()

	fsConn, err := rpc.Dial(cfg.SocketPath("fs"))
	if err != nil {
		return err
	}
	defer fsConn.Close()
	jobConn, err := rpc.Dial(cfg.SocketPath("job"))
	if err != nil {
		return err
	}
	defer jobConn.Close()
	sysConn, err := rpc.Dial(cfg.SocketPath("sys"))
	if err != nil {
		return err
	}
	defer sysConn.Close()
	termConn, err := rpc.Dial(cfg.SocketPath("term"))
	if err != nil {
		return err
	}
	defer termConn.Close()
	// git-service（Phase 21 的憑證與自動同步；延遲連線，服務未啟動時相關端點回 503）。
	gitSyncConn, err := rpc.Dial(cfg.SocketPath("git"))
	if err != nil {
		return err
	}
	defer gitSyncConn.Close()

	// service-manager 連線（延遲連線）；on-demand 服務的 socket 路徑一律由它回報。
	svcConn, err := rpc.Dial(cfg.SocketPath("svcmgr"))
	if err != nil {
		return err
	}
	defer svcConn.Close()
	svcClient := smv1.NewServiceManagerServiceClient(svcConn)
	services := svcmgr.NewServiceClient(svcClient)
	defer services.Close()

	ln, err := net.Listen("tcp", cfg.Gateway.Listen)
	if err != nil {
		return fmt.Errorf("listen: %w", err)
	}
	g := &gateway{cfg: cfg, logger: logger, auth: authSvc, vfs: v, bus: bus, reg: reg,
		fs: fsv1.NewFileServiceClient(fsConn), jobs: jobv1.NewJobServiceClient(jobConn),
		sys: sysv1.NewSysServiceClient(sysConn), term: termv1.NewTermServiceClient(termConn),
		svc: svcClient, services: services, gitsync: newGitSyncClients(gitSyncConn, cfg.Git.Webhook.RatePerMin)}
	return g.serve(ctx, ln)
}

// runUserAdd 實作 `gateway useradd [-config f] [-groups a,b] <name>`；密碼從 stdin 第一行讀取，
// 避免出現在指令列（ps）或 shell 歷史中。
func runUserAdd(ctx context.Context, args []string, stdin io.Reader, stdout io.Writer) error {
	fs := flag.NewFlagSet("useradd", flag.ContinueOnError)
	configPath := fs.String("config", "", "path to YAML config file (optional)")
	groups := fs.String("groups", common.DefaultUserGroup, "comma-separated groups (use admin,users for an administrator)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() != 1 {
		return errors.New("usage: gateway useradd [-config file] [-groups a,b] <username>  (password on stdin)")
	}
	cfg, err := common.LoadConfig(*configPath)
	if err != nil {
		return err
	}
	pw, err := readPassword(stdin)
	if err != nil {
		return err
	}
	svc, err := auth.Open(ctx, authDBPath(cfg), cfg.Auth)
	if err != nil {
		return err
	}
	defer svc.Close()
	if err := svc.CreateUser(ctx, fs.Arg(0), pw, splitList(*groups)); err != nil {
		return fmt.Errorf("create user: %w", err)
	}
	fmt.Fprintf(stdout, "user %q created\n", fs.Arg(0))
	return nil
}

// readPassword 讀取第一行（去除結尾換行）。
func readPassword(r io.Reader) (string, error) {
	buf := make([]byte, 0, 128)
	one := make([]byte, 1)
	for len(buf) <= 1024 {
		n, err := r.Read(one)
		if n == 1 {
			if one[0] == '\n' {
				break
			}
			buf = append(buf, one[0])
		}
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return "", err
		}
	}
	if len(buf) > 0 && buf[len(buf)-1] == '\r' {
		buf = buf[:len(buf)-1]
	}
	if len(buf) == 0 {
		return "", errors.New("empty password on stdin")
	}
	return string(buf), nil
}

func splitList(s string) []string {
	var out []string
	for _, v := range strings.Split(s, ",") {
		if v = strings.TrimSpace(v); v != "" {
			out = append(out, v)
		}
	}
	return out
}
