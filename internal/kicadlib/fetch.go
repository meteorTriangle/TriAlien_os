// Package kicadlib 在部署時下載 KiCad 官方函式庫（符號、封裝、3D 模型），
// 依 KiCad 安裝後的配置放在 `<dest>/{symbols,footprints,3dmodels,template}`，並產生符號索引。
// 由 cmd/kicad-libs 呼叫（compose 的一次性服務 kicad-libs）。
package kicadlib

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"
)

const (
	// DefaultVersion 與映像中的 kicad-cli（kicad/kicad:10.0.8）一致。
	DefaultVersion = "10.0.8"
	// DefaultBaseURL 是 KiCad 官方函式庫的 GitLab 群組。
	DefaultBaseURL = "https://gitlab.com/kicad/libraries"

	// 這些名稱以 VFS 的暫存前綴開頭，使用者經檔案管理員看不到也碰不到。
	stagingName = ".webos-tmp-staging"
	lockName    = ".webos-tmp-lock"
	// MetaDir 放清單與索引（使用者可讀）。
	MetaDir      = ".webos"
	manifestName = "manifest.json"
	// IndexName 是符號索引的檔名（在 MetaDir 中）。
	IndexName = "symbols-index.json"
	// FootprintIndexName 是封裝索引的檔名（在 MetaDir 中）。
	FootprintIndexName = "footprints-index.json"

	manifestFormat = 1
	userAgent      = "webos-kicad-libs"
)

const (
	kiB = int64(1) << 10
	miB = kiB << 10
	giB = miB << 10
)

// part 描述一個函式庫 repo 要下載什麼、留下哪些檔案、放到哪裡。
type part struct {
	repo       string
	dir        string // 安裝後的頂層目錄（symbols、footprints、3dmodels）
	maxArchive int64  // 壓縮檔上限
	maxTotal   int64  // 解壓後總量上限
	maxFile    int64  // 單一檔案上限
	maxFiles   int
	// place 把壓縮檔中的相對路徑對應到暫存區的位置；不需要的檔案回傳 false。
	place func(rel string) (string, bool)
	// post 在解壓後處理暫存區（符號：合併 .kicad_symdir）。
	post func(stage string) error
}

var (
	symdirRe  = regexp.MustCompile(`^[^/]+\.kicad_symdir/[^/]+\.kicad_sym$`)
	prettyRe  = regexp.MustCompile(`^[^/]+\.pretty/[^/]+\.kicad_mod$`)
	shapesRe  = regexp.MustCompile(`(?i)^[^/]+\.3dshapes/[^/]+\.(wrl|step|stp)$`)
	versionRe = regexp.MustCompile(`^[0-9]+\.[0-9]+\.[0-9]+(-rc[0-9]+)?$`)
)

var parts = map[string]*part{
	"symbols": {
		repo: "kicad-symbols", dir: "symbols",
		maxArchive: 512 * miB, maxTotal: 2 * giB, maxFile: 64 * miB, maxFiles: 100_000,
		place: func(rel string) (string, bool) {
			switch {
			case symdirRe.MatchString(rel):
				return "raw/" + rel, true
			case rel == "sym-lib-table":
				return "raw/sym-lib-table", true
			case rel == "LICENSE.md", rel == "Simulation_SPICE.sp":
				return "new/symbols/" + rel, true
			}
			return "", false
		},
		post: packSymbols,
	},
	"footprints": {
		repo: "kicad-footprints", dir: "footprints",
		maxArchive: 512 * miB, maxTotal: 4 * giB, maxFile: 64 * miB, maxFiles: 100_000,
		place: func(rel string) (string, bool) {
			switch {
			case prettyRe.MatchString(rel):
				return "new/footprints/" + rel, true
			case rel == "fp-lib-table":
				return "new/template/fp-lib-table", true
			case rel == "LICENSE.md":
				return "new/footprints/LICENSE.md", true
			}
			return "", false
		},
	},
	"3dmodels": {
		repo: "kicad-packages3D", dir: "3dmodels",
		maxArchive: 32 * giB, maxTotal: 64 * giB, maxFile: 1 * giB, maxFiles: 200_000,
		place: func(rel string) (string, bool) {
			switch {
			case shapesRe.MatchString(rel):
				return "new/3dmodels/" + rel, true
			case rel == "LICENSE.md":
				return "new/3dmodels/LICENSE.md", true
			}
			return "", false
		},
	},
}

// PartNames 是可下載的部分，依安裝順序。
var PartNames = []string{"symbols", "footprints", "3dmodels"}

// DefaultParts 是預設下載的部分（3D 模型有數 GB，需另外指定）。
var DefaultParts = []string{"symbols", "footprints"}

// ParseParts 解析逗號分隔的清單：空字串＝預設；none／off／false＝不下載；all＝全部。
func ParseParts(s string) ([]string, error) {
	s = strings.ToLower(strings.TrimSpace(s))
	switch s {
	case "":
		return slices.Clone(DefaultParts), nil
	case "none", "off", "false", "0":
		return nil, nil
	case "all":
		return slices.Clone(PartNames), nil
	}
	seen := map[string]bool{}
	for _, p := range strings.Split(s, ",") {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		if parts[p] == nil {
			return nil, fmt.Errorf("unknown library part %q (want %s, all or none)", p, strings.Join(PartNames, ", "))
		}
		seen[p] = true
	}
	var out []string
	for _, p := range PartNames {
		if seen[p] {
			out = append(out, p)
		}
	}
	return out, nil
}

// Options 是一次安裝的設定。
type Options struct {
	Dest    string // 安裝目錄（kicad volume 的根）
	Version string
	Parts   []string
	BaseURL string
	Client  *http.Client
	Logger  *slog.Logger
	Force   bool // 即使清單顯示已安裝也重新下載
}

// PartRecord 是清單中一個已安裝部分的紀錄。
type PartRecord struct {
	Version   string    `json:"version"`
	Source    string    `json:"source"`
	SHA256    string    `json:"sha256"`
	Files     int       `json:"files"`
	Bytes     int64     `json:"bytes"`
	Installed time.Time `json:"installed"`
}

// Manifest 記錄已安裝的部分（`<dest>/.webos/manifest.json`）。
type Manifest struct {
	Format int                   `json:"format"`
	Parts  map[string]PartRecord `json:"parts"`
}

// Result 回報這次安裝做了什麼。
type Result struct {
	Installed []string
	Skipped   []string
	Indexed   bool
}

// ErrBusy 表示另一個安裝正在進行。
var ErrBusy = errors.New("another kicad-libs run holds the lock")

// ErrNotFound 表示伺服器上沒有這個版本。
var ErrNotFound = errors.New("not found")

// Install 下載並安裝 o.Parts 中尚未安裝（或版本不同）的部分，必要時重建符號索引。
// 可重複執行：已是指定版本的部分不會重新下載。
func Install(ctx context.Context, o Options) (Result, error) {
	var res Result
	if !versionRe.MatchString(o.Version) {
		return res, fmt.Errorf("invalid KiCad library version %q", o.Version)
	}
	base, err := url.Parse(o.BaseURL)
	if err != nil || base.Scheme != "https" || base.Host == "" || base.RawQuery != "" || base.Fragment != "" {
		return res, fmt.Errorf("library base URL must be an https URL: %q", o.BaseURL)
	}
	if o.Client == nil {
		o.Client = &http.Client{Timeout: 0}
	}
	if o.Logger == nil {
		o.Logger = slog.New(slog.DiscardHandler)
	}
	if o.Dest == "" || !filepath.IsAbs(o.Dest) {
		return res, fmt.Errorf("destination must be an absolute path: %q", o.Dest)
	}
	if err := os.MkdirAll(filepath.Join(o.Dest, MetaDir), 0o755); err != nil {
		return res, err
	}
	unlock, err := lock(filepath.Join(o.Dest, lockName))
	if err != nil {
		return res, err
	}
	defer unlock()

	stage := filepath.Join(o.Dest, stagingName)
	if err := os.RemoveAll(stage); err != nil {
		return res, err
	}
	if err := os.Mkdir(stage, 0o750); err != nil {
		return res, err
	}
	defer os.RemoveAll(stage)

	man := readManifest(o.Dest)
	for _, name := range o.Parts {
		p := parts[name]
		if p == nil {
			return res, fmt.Errorf("unknown library part %q", name)
		}
		if rec, ok := man.Parts[name]; ok && !o.Force && rec.Version == o.Version && isDir(filepath.Join(o.Dest, p.dir)) {
			res.Skipped = append(res.Skipped, name)
			continue
		}
		rec, err := installPart(ctx, o, p, filepath.Join(stage, name))
		if err != nil {
			return res, fmt.Errorf("%s: %w", name, err)
		}
		man.Parts[name] = rec
		if err := writeJSON(filepath.Join(o.Dest, MetaDir, manifestName), stage, man); err != nil {
			return res, err
		}
		res.Installed = append(res.Installed, name)
		o.Logger.Info("kicad library installed", "part", name, "version", o.Version, "files", rec.Files, "bytes", rec.Bytes)
	}

	if rec, ok := man.Parts["symbols"]; ok && isDir(filepath.Join(o.Dest, "symbols")) {
		idxPath := filepath.Join(o.Dest, MetaDir, IndexName)
		if slices.Contains(res.Installed, "symbols") || !indexCurrent(idxPath, rec.Version, IndexFormat) {
			idx, err := BuildSymbolIndex(filepath.Join(o.Dest, "symbols"), rec.Version)
			if err != nil {
				return res, fmt.Errorf("symbol index: %w", err)
			}
			if err := writeJSON(idxPath, stage, idx); err != nil {
				return res, err
			}
			res.Indexed = true
			n := 0
			for _, l := range idx.Libraries {
				n += len(l.Symbols)
			}
			o.Logger.Info("kicad symbol index written", "libraries", len(idx.Libraries), "symbols", n)
		}
	}
	if rec, ok := man.Parts["footprints"]; ok && isDir(filepath.Join(o.Dest, "footprints")) {
		idxPath := filepath.Join(o.Dest, MetaDir, FootprintIndexName)
		if slices.Contains(res.Installed, "footprints") || !indexCurrent(idxPath, rec.Version, FootprintIndexFormat) {
			idx, err := BuildFootprintIndex(filepath.Join(o.Dest, "footprints"), rec.Version)
			if err != nil {
				return res, fmt.Errorf("footprint index: %w", err)
			}
			if err := writeJSON(idxPath, stage, idx); err != nil {
				return res, err
			}
			res.Indexed = true
			n := 0
			for _, l := range idx.Libraries {
				n += len(l.Footprints)
			}
			o.Logger.Info("kicad footprint index written", "libraries", len(idx.Libraries), "footprints", n)
		}
	}
	return res, nil
}

func installPart(ctx context.Context, o Options, p *part, stage string) (PartRecord, error) {
	if err := os.Mkdir(stage, 0o750); err != nil {
		return PartRecord{}, err
	}
	src := fmt.Sprintf("%s/%s/-/archive/%s/%s-%s.tar.gz", strings.TrimRight(o.BaseURL, "/"), p.repo, o.Version, p.repo, o.Version)
	archive := filepath.Join(stage, "archive.tar.gz")
	o.Logger.Info("downloading kicad library", "url", src)
	start := time.Now()
	sum, size, err := download(ctx, o.Client, src, archive, p.maxArchive, o.Logger)
	if err != nil {
		return PartRecord{}, err
	}
	o.Logger.Info("downloaded kicad library", "repo", p.repo, "bytes", size, "seconds", int(time.Since(start).Seconds()))
	files, total, err := extract(ctx, archive, stage, p)
	if err != nil {
		return PartRecord{}, err
	}
	if err := os.Remove(archive); err != nil {
		return PartRecord{}, err
	}
	if p.post != nil {
		if err := p.post(stage); err != nil {
			return PartRecord{}, err
		}
	}
	if !isDir(filepath.Join(stage, "new", p.dir)) {
		return PartRecord{}, fmt.Errorf("archive has no %s", p.dir)
	}
	if err := swapIn(filepath.Join(stage, "new"), o.Dest, stage); err != nil {
		return PartRecord{}, err
	}
	return PartRecord{Version: o.Version, Source: src, SHA256: sum, Files: files, Bytes: total, Installed: time.Now().UTC().Truncate(time.Second)}, nil
}

// retryWait 是第 n 次重試前的等待（5 秒、20 秒）；測試中改成 0。
var retryWait = func(n int) time.Duration { return time.Duration(n*n) * 5 * time.Second }

// download 以 GET 下載到 dst（最多 maxBytes），網路錯誤與 5xx／429 重試兩次。回傳 SHA-256 與大小。
func download(ctx context.Context, client *http.Client, src, dst string, maxBytes int64, log *slog.Logger) (string, int64, error) {
	var lastErr error
	for attempt := range 3 {
		if attempt > 0 {
			wait := retryWait(attempt)
			log.Warn("download failed, retrying", "err", lastErr, "in", wait.String())
			select {
			case <-ctx.Done():
				return "", 0, ctx.Err()
			case <-time.After(wait):
			}
		}
		sum, n, retry, err := downloadOnce(ctx, client, src, dst, maxBytes)
		if err == nil {
			return sum, n, nil
		}
		lastErr = err
		if !retry || ctx.Err() != nil {
			break
		}
	}
	return "", 0, lastErr
}

func downloadOnce(ctx context.Context, client *http.Client, src, dst string, maxBytes int64) (sum string, n int64, retry bool, err error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, src, nil)
	if err != nil {
		return "", 0, false, err
	}
	req.Header.Set("User-Agent", userAgent)
	resp, err := client.Do(req)
	if err != nil {
		return "", 0, true, err
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusNotFound:
		return "", 0, false, fmt.Errorf("%s: %w", src, ErrNotFound)
	case resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500:
		return "", 0, true, fmt.Errorf("%s: HTTP %d", src, resp.StatusCode)
	case resp.StatusCode != http.StatusOK:
		return "", 0, false, fmt.Errorf("%s: HTTP %d", src, resp.StatusCode)
	}
	f, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o640)
	if err != nil {
		return "", 0, false, err
	}
	h := sha256.New()
	n, err = io.Copy(io.MultiWriter(f, h), io.LimitReader(resp.Body, maxBytes+1))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return "", 0, true, err
	}
	if n > maxBytes {
		return "", 0, false, fmt.Errorf("%s: archive larger than %d bytes", src, maxBytes)
	}
	return hex.EncodeToString(h.Sum(nil)), n, false, nil
}

// extract 解開 GitLab 的 tar.gz（單一頂層目錄），只留下 p.place 接受的一般檔案。
// 路徑穿越、絕對路徑或多個頂層目錄視為壓縮檔被竄改，整個失敗；連結與裝置檔略過。
func extract(ctx context.Context, archive, stage string, p *part) (int, int64, error) {
	f, err := os.Open(archive)
	if err != nil {
		return 0, 0, err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return 0, 0, fmt.Errorf("not a gzip archive: %w", err)
	}
	defer gz.Close()
	root, err := os.OpenRoot(stage)
	if err != nil {
		return 0, 0, err
	}
	defer root.Close()
	tr := tar.NewReader(gz)
	top := ""
	files := 0
	var total int64
	for {
		h, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return 0, 0, fmt.Errorf("read archive: %w", err)
		}
		if err := ctx.Err(); err != nil {
			return 0, 0, err
		}
		if h.Typeflag == tar.TypeXGlobalHeader {
			continue // git archive 的 pax 全域標頭（commit id）
		}
		segs, err := splitArchivePath(h.Name)
		if err != nil {
			return 0, 0, err
		}
		if top == "" {
			top = segs[0]
		} else if segs[0] != top {
			return 0, 0, fmt.Errorf("unexpected archive layout: %q outside %q", h.Name, top)
		}
		if len(segs) == 1 || h.Typeflag == tar.TypeDir || !h.FileInfo().Mode().IsRegular() {
			continue
		}
		dst, ok := p.place(strings.Join(segs[1:], "/"))
		if !ok {
			continue
		}
		if h.Size < 0 || h.Size > p.maxFile {
			return 0, 0, fmt.Errorf("%s: file too large (%d bytes)", h.Name, h.Size)
		}
		total += h.Size
		files++
		if total > p.maxTotal || files > p.maxFiles {
			return 0, 0, fmt.Errorf("archive exceeds the size limit (%d files, %d bytes)", files, total)
		}
		if err := root.MkdirAll(path.Dir(dst), 0o755); err != nil {
			return 0, 0, err
		}
		w, err := root.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
		if err != nil {
			return 0, 0, err
		}
		_, err = io.CopyN(w, tr, h.Size)
		if cerr := w.Close(); err == nil {
			err = cerr
		}
		if err != nil {
			return 0, 0, fmt.Errorf("%s: %w", h.Name, err)
		}
	}
	if top == "" {
		return 0, 0, errors.New("empty archive")
	}
	return files, total, nil
}

// splitArchivePath 驗證壓縮檔中的路徑並拆成片段。
func splitArchivePath(name string) ([]string, error) {
	n := strings.TrimSuffix(name, "/")
	bad := n == "" || strings.HasPrefix(n, "/") || strings.ContainsAny(n, "\\\x00")
	segs := strings.Split(n, "/")
	for _, s := range segs {
		if bad {
			break
		}
		bad = s == "" || s == "." || s == ".." || len(s) > 255 || strings.HasPrefix(s, ".webos-tmp-")
		for _, r := range s {
			if r < 0x20 || r == 0x7f {
				bad = true
			}
		}
	}
	if bad {
		return nil, fmt.Errorf("unsafe path in archive: %q", name)
	}
	return segs, nil
}

// packSymbols 把 raw/ 的 .kicad_symdir 合併到 new/symbols/，庫表寫到 new/template/sym-lib-table。
func packSymbols(stage string) error {
	raw := filepath.Join(stage, "raw")
	ents, err := os.ReadDir(raw)
	if err != nil {
		return fmt.Errorf("archive has no symbol libraries: %w", err)
	}
	out := filepath.Join(stage, "new", "symbols")
	if err := os.MkdirAll(out, 0o755); err != nil {
		return err
	}
	var packed []string
	for _, e := range ents {
		if !e.IsDir() || !strings.HasSuffix(e.Name(), ".kicad_symdir") {
			continue
		}
		name := strings.TrimSuffix(e.Name(), ".kicad_symdir")
		b, _, err := packSymdir(filepath.Join(raw, e.Name()))
		if err != nil {
			return fmt.Errorf("pack %s: %w", e.Name(), err)
		}
		if err := os.WriteFile(filepath.Join(out, name+".kicad_sym"), b, 0o644); err != nil {
			return err
		}
		packed = append(packed, name)
	}
	if len(packed) == 0 {
		return errors.New("archive has no symbol libraries")
	}
	table, err := os.ReadFile(filepath.Join(raw, "sym-lib-table"))
	if err != nil {
		return fmt.Errorf("archive has no sym-lib-table: %w", err)
	}
	t, err := packTable(table, packed)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Join(stage, "new", "template"), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(stage, "new", "template", "sym-lib-table"), t, 0o644); err != nil {
		return err
	}
	return os.RemoveAll(raw)
}

// swapIn 把 newDir 的內容換進 dest：頂層目錄整個替換（舊的先改名到 trash 再刪），
// template/ 中的檔案逐一以 rename 取代（符號與封裝各自提供不同的庫表）。
func swapIn(newDir, dest, trash string) error {
	ents, err := os.ReadDir(newDir)
	if err != nil {
		return err
	}
	for _, e := range ents {
		src := filepath.Join(newDir, e.Name())
		dst := filepath.Join(dest, e.Name())
		if e.Name() == "template" {
			if err := os.MkdirAll(dst, 0o755); err != nil {
				return err
			}
			files, err := os.ReadDir(src)
			if err != nil {
				return err
			}
			for _, f := range files {
				if err := os.Rename(filepath.Join(src, f.Name()), filepath.Join(dst, f.Name())); err != nil {
					return err
				}
			}
			continue
		}
		old := filepath.Join(trash, "old-"+e.Name())
		if err := os.Rename(dst, old); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		if err := os.Rename(src, dst); err != nil {
			return err
		}
		if err := os.RemoveAll(old); err != nil {
			return err
		}
	}
	return nil
}

func readManifest(dest string) Manifest {
	m := Manifest{Format: manifestFormat, Parts: map[string]PartRecord{}}
	b, err := os.ReadFile(filepath.Join(dest, MetaDir, manifestName))
	if err != nil {
		return m
	}
	var got Manifest
	if json.Unmarshal(b, &got) != nil || got.Format != manifestFormat || got.Parts == nil {
		return m // 讀不懂就當作沒有安裝，全部重新下載
	}
	return got
}

func indexCurrent(p, version string, format int) bool {
	b, err := os.ReadFile(p)
	if err != nil {
		return false
	}
	var head struct {
		Format  int    `json:"format"`
		Version string `json:"version"`
	}
	return json.Unmarshal(b, &head) == nil && head.Format == format && head.Version == version
}

// writeJSON 先寫到暫存區（同一個檔案系統）再 rename，讀者不會看到寫到一半的檔案。
func writeJSON(dst, stage string, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(stage, "json-*")
	if err != nil {
		return err
	}
	if _, err := tmp.Write(b); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Chmod(0o644); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), dst)
}

func isDir(p string) bool {
	fi, err := os.Stat(p)
	return err == nil && fi.IsDir()
}

// lock 以 flock 取得排他鎖；同一時間只允許一個安裝（例如 compose 重啟時）。
func lock(p string) (func(), error) {
	f, err := os.OpenFile(p, os.O_RDWR|os.O_CREATE, 0o640)
	if err != nil {
		return nil, err
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		f.Close()
		if errors.Is(err, syscall.EWOULDBLOCK) {
			return nil, ErrBusy
		}
		return nil, err
	}
	return func() {
		_ = syscall.Flock(int(f.Fd()), syscall.LOCK_UN)
		f.Close()
	}, nil
}

// InstalledParts 回傳 dest 中已安裝的部分（依清單），供狀態顯示。
func InstalledParts(dest string) map[string]PartRecord {
	m := readManifest(dest)
	out := make(map[string]PartRecord, len(m.Parts))
	for k, rec := range m.Parts {
		if p := parts[k]; p != nil && isDir(filepath.Join(dest, p.dir)) {
			out[k] = rec
		}
	}
	return out
}
