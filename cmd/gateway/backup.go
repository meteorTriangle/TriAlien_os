package main

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"

	"webos/internal/common"
)

// 備份封存檔的版面：
//
//	manifest.json                 版本與來源資訊
//	db/<name>.db                  SQLite 資料庫（以 VACUUM INTO 取得一致的快照，服務執行中也能備份）
//	data/<相對路徑>               data_dir 底下的檔案（預設 volume 在其中）
//	volume/<名稱>/<相對路徑>      位於 data_dir 之外的 volume 根目錄
//
// 不備份：run/（socket）、.webos-cache/（可重建的快取）、tmp/、backups/（備份檔本身）。
const backupFormat = 1

type backupManifest struct {
	Format  int      `json:"format"`
	Created string   `json:"created"`
	DataDir string   `json:"data_dir"`
	Volumes []string `json:"external_volumes,omitempty"`
}

// kicad/ 是 kicad-libs 下載的官方函式庫，可重新下載，不備份。
var skipTopLevel = map[string]bool{"run": true, ".webos-cache": true, "tmp": true, "backups": true, common.KicadVolume: true}

func isDBSidecar(name string) bool {
	return strings.HasSuffix(name, ".db-wal") || strings.HasSuffix(name, ".db-shm") || strings.HasSuffix(name, ".db-journal")
}

// runBackup 實作 `gateway backup [-config f] -o <file.tar.gz>`。
func runBackup(ctx context.Context, args []string, stdout io.Writer) error {
	fl := flag.NewFlagSet("backup", flag.ContinueOnError)
	configPath := fl.String("config", "", "path to YAML config file (optional)")
	out := fl.String("o", "", "output archive (.tar.gz)")
	if err := fl.Parse(args); err != nil {
		return err
	}
	if *out == "" || fl.NArg() != 0 {
		return errors.New("usage: gateway backup [-config file] -o <backup.tar.gz>")
	}
	cfg, err := common.LoadConfig(*configPath)
	if err != nil {
		return err
	}
	return backupTo(ctx, cfg, *out, stdout)
}

func backupTo(ctx context.Context, cfg common.Config, outPath string, stdout io.Writer) (err error) {
	tmpDB, err := os.MkdirTemp("", "webos-backup-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmpDB)

	tmp := outPath + ".partial"
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	defer func() {
		if err != nil {
			f.Close()
			os.Remove(tmp)
		}
	}()
	gz := gzip.NewWriter(f)
	tw := tar.NewWriter(gz)

	man := backupManifest{Format: backupFormat, Created: time.Now().UTC().Format(time.RFC3339), DataDir: cfg.DataDir}
	var external []common.VolumeConfig
	for _, v := range cfg.Volumes {
		if !within(cfg.DataDir, v.Root) && v.Name != common.KicadVolume {
			external = append(external, v)
			man.Volumes = append(man.Volumes, v.Name)
		}
	}
	mb, _ := json.MarshalIndent(man, "", "  ")
	if err := tarBytes(tw, "manifest.json", mb); err != nil {
		return err
	}

	var files, dbs, skipped int
	entries, err := os.ReadDir(cfg.DataDir)
	if err != nil {
		return fmt.Errorf("read data_dir: %w", err)
	}
	for _, e := range entries {
		if e.Type().IsRegular() && strings.HasSuffix(e.Name(), ".db") {
			snap := filepath.Join(tmpDB, e.Name())
			if err := sqliteSnapshot(ctx, filepath.Join(cfg.DataDir, e.Name()), snap); err != nil {
				return fmt.Errorf("snapshot %s: %w", e.Name(), err)
			}
			if err := tarFile(tw, "db/"+e.Name(), snap); err != nil {
				return err
			}
			dbs++
		}
	}
	add := func(root, prefix string, top bool) error {
		return filepath.WalkDir(root, func(p string, d fs.DirEntry, werr error) error {
			if werr != nil {
				return werr
			}
			rel, _ := filepath.Rel(root, p)
			if rel == "." {
				return nil
			}
			if top && skipTopLevel[strings.SplitN(filepath.ToSlash(rel), "/", 2)[0]] {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
			name := prefix + filepath.ToSlash(rel)
			switch {
			case d.IsDir():
				return tarDir(tw, name)
			case d.Type().IsRegular():
				if top && !strings.Contains(rel, string(filepath.Separator)) && (strings.HasSuffix(rel, ".db") || isDBSidecar(rel)) {
					return nil
				}
				files++
				return tarFile(tw, name, p)
			default:
				skipped++
				return nil
			}
		})
	}
	if err := add(cfg.DataDir, "data/", true); err != nil {
		return err
	}
	for _, v := range external {
		if _, serr := os.Stat(v.Root); serr != nil {
			continue
		}
		if err := add(v.Root, "volume/"+v.Name+"/", false); err != nil {
			return err
		}
	}
	if err := tw.Close(); err != nil {
		return err
	}
	if err := gz.Close(); err != nil {
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmp, outPath); err != nil {
		return err
	}
	st, _ := os.Stat(outPath)
	fmt.Fprintf(stdout, "backup written: %s (%d databases, %d files, %d special files skipped, %d bytes)\n", outPath, dbs, files, skipped, st.Size())
	return nil
}

// sqliteSnapshot 以 VACUUM INTO 取得資料庫的一致快照（讀取連線，不干擾寫入端）。
func sqliteSnapshot(ctx context.Context, src, dst string) error {
	d, err := sql.Open("sqlite", "file:"+src+"?mode=ro&_pragma=busy_timeout(5000)")
	if err != nil {
		return err
	}
	defer d.Close()
	_, err = d.ExecContext(ctx, "VACUUM INTO ?", dst)
	return err
}

func within(base, p string) bool {
	rel, err := filepath.Rel(base, p)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func tarBytes(tw *tar.Writer, name string, b []byte) error {
	if err := tw.WriteHeader(&tar.Header{Name: name, Mode: 0o600, Size: int64(len(b)), ModTime: time.Now()}); err != nil {
		return err
	}
	_, err := tw.Write(b)
	return err
}

func tarDir(tw *tar.Writer, name string) error {
	return tw.WriteHeader(&tar.Header{Typeflag: tar.TypeDir, Name: name + "/", Mode: 0o750, ModTime: time.Now()})
}

func tarFile(tw *tar.Writer, name, path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return err
	}
	if err := tw.WriteHeader(&tar.Header{Name: name, Mode: int64(st.Mode().Perm()), Size: st.Size(), ModTime: st.ModTime()}); err != nil {
		return err
	}
	// 檔案在備份期間可能成長；只寫入標頭宣告的長度。
	n, err := io.Copy(tw, io.LimitReader(f, st.Size()))
	if err == nil && n != st.Size() {
		err = fmt.Errorf("%s changed size while reading", path)
	}
	return err
}

// runRestore 實作 `gateway restore [-config f] [-force] <backup.tar.gz>`。
// 必須在服務停止時執行；目標 data_dir 已有資料時需要 -force（既有的資料庫與備份中同名的檔案會被覆寫）。
func runRestore(ctx context.Context, args []string, stdout io.Writer) error {
	fl := flag.NewFlagSet("restore", flag.ContinueOnError)
	configPath := fl.String("config", "", "path to YAML config file (optional)")
	force := fl.Bool("force", false, "overwrite an existing data_dir")
	if err := fl.Parse(args); err != nil {
		return err
	}
	if fl.NArg() != 1 {
		return errors.New("usage: gateway restore [-config file] [-force] <backup.tar.gz>")
	}
	cfg, err := common.LoadConfig(*configPath)
	if err != nil {
		return err
	}
	return restoreFrom(ctx, cfg, fl.Arg(0), *force, stdout)
}

func gatewayRunning(cfg common.Config) bool {
	c, err := net.DialTimeout("unix", cfg.SocketPath("svcmgr"), 500*time.Millisecond)
	if err != nil {
		return false
	}
	c.Close()
	return true
}

func restoreFrom(ctx context.Context, cfg common.Config, archive string, force bool, stdout io.Writer) error {
	if gatewayRunning(cfg) {
		return errors.New("services appear to be running (service-manager socket is live); stop them before restoring")
	}
	if _, err := os.Stat(filepath.Join(cfg.DataDir, "auth.db")); err == nil && !force {
		return fmt.Errorf("%s already contains data; pass -force to overwrite", cfg.DataDir)
	}
	f, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return fmt.Errorf("not a gzip archive: %w", err)
	}
	tr := tar.NewReader(gz)
	roots := map[string]string{}
	for _, v := range cfg.Volumes {
		roots[v.Name] = v.Root
	}
	if err := os.MkdirAll(cfg.DataDir, 0o700); err != nil {
		return err
	}

	var sawManifest bool
	var files, dbs int
	for {
		h, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		var dst string
		switch {
		case h.Name == "manifest.json":
			var m backupManifest
			if err := json.NewDecoder(io.LimitReader(tr, 1<<20)).Decode(&m); err != nil || m.Format != backupFormat {
				return fmt.Errorf("unsupported backup (format %d): %v", m.Format, err)
			}
			sawManifest = true
			continue
		case strings.HasPrefix(h.Name, "db/"):
			dst, err = safeJoin(cfg.DataDir, strings.TrimPrefix(h.Name, "db/"))
			if err == nil && strings.Contains(strings.TrimPrefix(h.Name, "db/"), "/") {
				err = errors.New("nested database path")
			}
		case strings.HasPrefix(h.Name, "data/"):
			dst, err = safeJoin(cfg.DataDir, strings.TrimPrefix(h.Name, "data/"))
		case strings.HasPrefix(h.Name, "volume/"):
			name, rest, _ := strings.Cut(strings.TrimPrefix(h.Name, "volume/"), "/")
			root, ok := roots[name]
			if !ok {
				return fmt.Errorf("backup contains volume %q which is not in the configuration", name)
			}
			dst, err = safeJoin(root, rest)
		default:
			err = errors.New("unexpected entry")
		}
		if err != nil {
			return fmt.Errorf("%q: %w", h.Name, err)
		}
		if !sawManifest {
			return errors.New("not a WebOS backup (manifest.json must be first)")
		}
		switch h.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(dst, 0o750); err != nil {
				return err
			}
		case tar.TypeReg:
			if strings.HasPrefix(h.Name, "db/") {
				for _, s := range []string{"-wal", "-shm"} {
					os.Remove(dst + s)
				}
				dbs++
			} else {
				files++
			}
			if err := writeFileFrom(dst, tr, os.FileMode(h.Mode).Perm()); err != nil {
				return err
			}
		default:
			return fmt.Errorf("%q: unsupported entry type %c", h.Name, h.Typeflag)
		}
	}
	if !sawManifest {
		return errors.New("not a WebOS backup (manifest.json missing)")
	}
	fmt.Fprintf(stdout, "restored %d databases and %d files into %s\n", dbs, files, cfg.DataDir)
	return nil
}

// safeJoin 把封存檔內的相對路徑接到 base 底下，拒絕絕對路徑與 `..`。
func safeJoin(base, rel string) (string, error) {
	if rel == "" {
		return base, nil
	}
	clean := filepath.Clean(filepath.FromSlash(rel))
	if filepath.IsAbs(clean) || clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
		return "", errors.New("path escapes the target directory")
	}
	return filepath.Join(base, clean), nil
}

func writeFileFrom(dst string, r io.Reader, mode os.FileMode) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0o750); err != nil {
		return err
	}
	tmp := dst + ".restore"
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, mode|0o600)
	if err != nil {
		return err
	}
	if _, err := io.Copy(f, r); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, dst)
}

// runHealthcheck 實作 `gateway healthcheck [-url u]`：給容器的 HEALTHCHECK 使用（映像內沒有 curl）。
func runHealthcheck(args []string, stdout io.Writer) error {
	fl := flag.NewFlagSet("healthcheck", flag.ContinueOnError)
	url := fl.String("url", "", "URL to probe (default: http://<gateway.listen>/healthz)")
	configPath := fl.String("config", "", "path to YAML config file (optional)")
	if err := fl.Parse(args); err != nil {
		return err
	}
	target := *url
	if target == "" {
		cfg, err := common.LoadConfig(*configPath)
		if err != nil {
			return err
		}
		host, port, err := net.SplitHostPort(cfg.Gateway.Listen)
		if err != nil {
			return err
		}
		if host == "" || host == "0.0.0.0" || host == "::" {
			host = "127.0.0.1"
		}
		target = "http://" + net.JoinHostPort(host, port) + "/healthz"
	}
	c := http.Client{Timeout: 3 * time.Second}
	resp, err := c.Get(target)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%s: %s", target, resp.Status)
	}
	fmt.Fprintln(stdout, "ok")
	return nil
}
