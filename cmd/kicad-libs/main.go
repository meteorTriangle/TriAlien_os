// kicad-libs 在部署時下載 KiCad 官方函式庫（符號、封裝，選用 3D 模型）到 kicad volume，
// 配置與 KiCad 安裝後的 /usr/share/kicad 相同，並產生符號索引。已是指定版本的部分不會重新下載。
//
//	kicad-libs [-config f] [-parts symbols,footprints|all|none] [-version 10.0.8] [-force]
//	kicad-libs -status
//
// compose.yaml 的一次性服務 kicad-libs 在 `docker compose up -d` 時執行它（WEBOS_KICAD_LIBS 選擇部分）。
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"webos/internal/common"
	"webos/internal/kicadlib"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	err := run(ctx, os.Args[1:], os.Getenv, os.Stdout)
	stop()
	if err != nil {
		fmt.Fprintln(os.Stderr, "kicad-libs:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string, getenv func(string) string, stdout io.Writer) error {
	envOr := func(k, def string) string {
		if v := getenv(k); v != "" {
			return v
		}
		return def
	}
	fl := flag.NewFlagSet("kicad-libs", flag.ContinueOnError)
	configPath := fl.String("config", "", "path to YAML config file (optional)")
	dest := fl.String("dest", "", "install directory (default: root of the \"kicad\" volume, else <data_dir>/kicad)")
	version := fl.String("version", envOr("WEBOS_KICAD_LIBS_VERSION", kicadlib.DefaultVersion), "KiCad library release tag (env WEBOS_KICAD_LIBS_VERSION)")
	partsFlag := fl.String("parts", getenv("WEBOS_KICAD_LIBS"), "symbols,footprints,3dmodels | all | none; empty = symbols,footprints (env WEBOS_KICAD_LIBS)")
	baseURL := fl.String("base-url", envOr("WEBOS_KICAD_LIBS_URL", kicadlib.DefaultBaseURL), "https base URL of the KiCad library repositories (env WEBOS_KICAD_LIBS_URL)")
	timeout := fl.Duration("timeout", 2*time.Hour, "give up after this long")
	force := fl.Bool("force", false, "download again even if the version is already installed")
	status := fl.Bool("status", false, "print the installed parts and exit")
	if err := fl.Parse(args); err != nil {
		return err
	}
	if fl.NArg() > 0 {
		return fmt.Errorf("unexpected argument %q", fl.Arg(0))
	}
	cfg, err := common.LoadConfig(*configPath)
	if err != nil {
		return err
	}
	logger, err := common.NewLogger(cfg.Log, os.Stderr)
	if err != nil {
		return err
	}
	dir := *dest
	if dir == "" {
		dir = libDir(cfg)
	}
	if dir, err = filepath.Abs(dir); err != nil {
		return err
	}

	if *status {
		got := kicadlib.InstalledParts(dir)
		if len(got) == 0 {
			fmt.Fprintf(stdout, "no KiCad libraries installed in %s\n", dir)
			return nil
		}
		for _, name := range kicadlib.PartNames {
			if r, ok := got[name]; ok {
				fmt.Fprintf(stdout, "%-10s %s  %d files  %d bytes  installed %s\n", name, r.Version, r.Files, r.Bytes, r.Installed.Format(time.RFC3339))
			}
		}
		return nil
	}

	parts, err := kicadlib.ParseParts(*partsFlag)
	if err != nil {
		return err
	}
	if len(parts) == 0 {
		logger.Info("kicad library download disabled", "WEBOS_KICAD_LIBS", *partsFlag)
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, *timeout)
	defer cancel()
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.ResponseHeaderTimeout = 2 * time.Minute
	res, err := kicadlib.Install(ctx, kicadlib.Options{
		Dest: dir, Version: *version, Parts: parts, BaseURL: *baseURL,
		Client: &http.Client{Transport: tr}, Logger: logger, Force: *force,
	})
	if errors.Is(err, kicadlib.ErrBusy) {
		logger.Warn("another kicad-libs run is in progress; nothing to do")
		return nil
	}
	if err != nil {
		return err
	}
	logger.Info("kicad libraries ready", "dir", dir, "version", *version, "installed", res.Installed, "up_to_date", res.Skipped, "indexed", res.Indexed)
	return nil
}

// libDir 是名為 kicad 的 volume 的根目錄；設定中沒有這個 volume 時用 <data_dir>/kicad。
func libDir(cfg common.Config) string {
	for _, v := range cfg.Volumes {
		if v.Name == common.KicadVolume {
			return v.Root
		}
	}
	return filepath.Join(cfg.DataDir, common.KicadVolume)
}
