package eda

import (
	"archive/zip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"

	"webos/internal/common"
	"webos/internal/vfs"
)

// 匯出種類。
const (
	KindGerber  = "gerber"
	KindPDF     = "pdf"
	KindSVG     = "svg"
	KindBOM     = "bom"
	KindNetlist = "netlist"
	KindDRC     = "drc"
	KindERC     = "erc"
	KindAll     = "all"
)

// ErrInvalidRequest 表示匯出請求本身不合法（副檔名、種類不符等）。
var ErrInvalidRequest = errors.New("invalid export request")

// ExportError 是 kicad-cli 對該專案執行失敗；Message 已去除暫存路徑，可顯示給使用者。
type ExportError struct {
	Kind    string
	Message string
	Err     error
}

func (e *ExportError) Error() string { return fmt.Sprintf("export %s failed: %s", e.Kind, e.Message) }
func (e *ExportError) Unwrap() error { return e.Err }

const pcbPlotLayers = "F.Cu,B.Cu,F.SilkS,B.SilkS,Edge.Cuts"

// SchKinds 與 PcbKinds 是各檔案類型支援的匯出種類。
func SchKinds() []string { return []string{KindPDF, KindSVG, KindBOM, KindNetlist, KindERC} }
func PcbKinds() []string { return []string{KindGerber, KindPDF, KindSVG, KindDRC} }

// Output 是寫回 VFS 的檔案。
type Output struct {
	Path string
	Size int64
}

// Result 是一次匯出的結果。Violations 為 DRC／ERC 的違規數；未執行檢查時為 -1。
type Result struct {
	Outputs    []Output
	Violations int
}

// Progress 回報進度（0..1）與訊息。
type Progress func(frac float64, msg string)

// Exporter 以 kicad-cli 匯出專案。
type Exporter struct {
	VFS    *vfs.VFS
	Runner *Runner
	Stager *Stager
}

type job struct {
	e        *Exporter
	p        common.Principal
	stem     string
	isPCB    bool
	staged   Staged
	outDir   vfs.VPath
	outputs  []Output
	violated int
	ranCheck bool
}

// Export 匯出 input（虛擬路徑；.kicad_sch 或 .kicad_pcb）。outputDir 空字串表示 <輸入所在目錄>/<檔名>-export。
func (e *Exporter) Export(ctx context.Context, p common.Principal, input, kind, outputDir string, progress Progress) (Result, error) {
	if progress == nil {
		progress = func(float64, string) {}
	}
	in, err := vfs.ParsePath(input)
	if err != nil {
		return Result{}, fmt.Errorf("%w: input path", ErrInvalidRequest)
	}
	base := path.Base(in.Path)
	var isPCB bool
	switch strings.ToLower(path.Ext(base)) {
	case ".kicad_sch":
	case ".kicad_pcb":
		isPCB = true
	default:
		return Result{}, fmt.Errorf("%w: only .kicad_sch and .kicad_pcb files can be exported", ErrInvalidRequest)
	}
	kinds, err := resolveKinds(kind, isPCB)
	if err != nil {
		return Result{}, err
	}
	stem := strings.TrimSuffix(base, path.Ext(base))

	out := vfs.VPath{Volume: in.Volume, Path: path.Join(path.Dir(in.Path), stem+"-export")}
	if outputDir != "" {
		if out, err = vfs.ParsePath(outputDir); err != nil {
			return Result{}, fmt.Errorf("%w: output directory", ErrInvalidRequest)
		}
	}
	if fi, err := e.VFS.Stat(ctx, p, in.String()); err != nil {
		return Result{}, err
	} else if fi.IsDir {
		return Result{}, fmt.Errorf("%w: input is a directory", ErrInvalidRequest)
	}

	progress(0.02, "staging project files")
	staged, err := e.Stager.Stage(ctx, p, in)
	if err != nil {
		return Result{}, err
	}
	defer os.RemoveAll(staged.Dir)

	j := &job{e: e, p: p, stem: stem, isPCB: isPCB, staged: staged, outDir: out}
	if err := os.MkdirAll(filepath.Join(staged.Dir, ".webos-out"), 0o700); err != nil {
		return Result{}, err
	}
	const stagedFrac, runFrac = 0.1, 0.75
	for i, k := range kinds {
		progress(stagedFrac+runFrac*float64(i)/float64(len(kinds)), "running kicad-cli: "+k)
		if err := j.run(ctx, k); err != nil {
			return Result{}, err
		}
	}
	progress(stagedFrac+runFrac, "saving results")
	if err := j.publish(ctx, kinds); err != nil {
		return Result{}, err
	}
	res := Result{Outputs: j.outputs, Violations: -1}
	if j.ranCheck {
		res.Violations = j.violated
	}
	progress(1, "done")
	return res, nil
}

func resolveKinds(kind string, isPCB bool) ([]string, error) {
	valid := SchKinds()
	if isPCB {
		valid = PcbKinds()
	}
	if kind == KindAll {
		return valid, nil
	}
	for _, k := range valid {
		if k == kind {
			return []string{kind}, nil
		}
	}
	return nil, fmt.Errorf("%w: kind %q is not supported for this file type (supported: %s, all)", ErrInvalidRequest, kind, strings.Join(valid, ", "))
}

func (j *job) outRel(kind string) string { return filepath.Join(".webos-out", kind) }

func (j *job) run(ctx context.Context, kind string) error {
	dir := j.outRel(kind)
	if err := os.MkdirAll(filepath.Join(j.staged.Dir, dir), 0o700); err != nil {
		return err
	}
	in := j.staged.InputRel
	var steps [][]string
	switch {
	case !j.isPCB && kind == KindPDF:
		steps = [][]string{{"sch", "export", "pdf", "-o", dir + "/" + j.stem + "-sch.pdf", in}}
	case !j.isPCB && kind == KindSVG:
		steps = [][]string{{"sch", "export", "svg", "-o", dir + "/", in}}
	case !j.isPCB && kind == KindBOM:
		steps = [][]string{{"sch", "export", "bom", "-o", dir + "/" + j.stem + "-bom.csv", in}}
	case !j.isPCB && kind == KindNetlist:
		steps = [][]string{{"sch", "export", "netlist", "-o", dir + "/" + j.stem + ".net", in}}
	case !j.isPCB && kind == KindERC:
		steps = [][]string{{"sch", "erc", "--format", "json", "--severity-all", "-o", dir + "/" + j.stem + "-erc.json", in}}
	case j.isPCB && kind == KindGerber:
		steps = [][]string{
			{"pcb", "export", "gerbers", "-o", dir + "/", in},
			{"pcb", "export", "drill", "-o", dir + "/", in},
		}
	case j.isPCB && kind == KindPDF:
		steps = [][]string{{"pcb", "export", "pdf", "--layers", pcbPlotLayers, "-o", dir + "/" + j.stem + "-pcb.pdf", in}}
	case j.isPCB && kind == KindSVG:
		steps = [][]string{{"pcb", "export", "svg", "--mode-single", "--layers", pcbPlotLayers, "-o", dir + "/" + j.stem + "-pcb.svg", in}}
	case j.isPCB && kind == KindDRC:
		steps = [][]string{{"pcb", "drc", "--format", "json", "--severity-all", "-o", dir + "/" + j.stem + "-drc.json", in}}
	default:
		return fmt.Errorf("%w: %s", ErrInvalidRequest, kind)
	}
	for _, args := range steps {
		if _, err := j.e.Runner.Run(ctx, j.staged.Dir, args...); err != nil {
			return j.wrapRunError(ctx, kind, err)
		}
	}
	if kind == KindDRC || kind == KindERC {
		n, err := countViolations(filepath.Join(j.staged.Dir, dir, j.checkFile(kind)))
		if err != nil {
			return &ExportError{Kind: kind, Message: "could not read the " + strings.ToUpper(kind) + " report", Err: err}
		}
		j.violated += n
		j.ranCheck = true
	}
	return nil
}

func (j *job) checkFile(kind string) string { return j.stem + "-" + kind + ".json" }

func (j *job) wrapRunError(ctx context.Context, kind string, err error) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	var re *RunError
	if errors.As(err, &re) {
		msg := strings.ReplaceAll(re.Output, j.staged.Dir, ".")
		msg = strings.TrimSpace(msg)
		if len(msg) > 400 {
			msg = "…" + msg[len(msg)-400:]
		}
		if msg == "" {
			msg = re.Err.Error()
		}
		return &ExportError{Kind: kind, Message: msg, Err: err}
	}
	return err
}

// countViolations 計算 DRC／ERC JSON 報告中的違規數（含未連接項目）。
func countViolations(file string) (int, error) {
	data, err := os.ReadFile(file)
	if err != nil {
		return 0, err
	}
	var rep struct {
		Violations  []json.RawMessage `json:"violations"`
		Unconnected []json.RawMessage `json:"unconnected_items"`
		Sheets      []struct {
			Violations []json.RawMessage `json:"violations"`
		} `json:"sheets"`
	}
	if err := json.Unmarshal(data, &rep); err != nil {
		return 0, err
	}
	n := len(rep.Violations) + len(rep.Unconnected)
	for _, s := range rep.Sheets {
		n += len(s.Violations)
	}
	return n, nil
}

// publish 把暫存目錄中的結果經 VFS 寫回使用者目錄。
func (j *job) publish(ctx context.Context, kinds []string) error {
	if err := j.mkdir(ctx, j.outDir); err != nil {
		return err
	}
	for _, kind := range kinds {
		dir := filepath.Join(j.staged.Dir, j.outRel(kind))
		files, err := listFiles(dir)
		if err != nil {
			return err
		}
		switch {
		case kind == KindGerber:
			sub := vfs.VPath{Volume: j.outDir.Volume, Path: path.Join(j.outDir.Path, j.stem+"-gerber")}
			if err := j.mkdir(ctx, sub); err != nil {
				return err
			}
			for _, f := range files {
				if err := j.put(ctx, filepath.Join(dir, f), sub, f); err != nil {
					return err
				}
			}
			zipPath := filepath.Join(j.staged.Dir, ".webos-out", j.stem+"-gerber.zip")
			if err := zipFiles(zipPath, dir, files); err != nil {
				return err
			}
			if err := j.put(ctx, zipPath, j.outDir, j.stem+"-gerber.zip"); err != nil {
				return err
			}
		case kind == KindSVG && !j.isPCB && len(files) > 1:
			sub := vfs.VPath{Volume: j.outDir.Volume, Path: path.Join(j.outDir.Path, j.stem+"-sch-svg")}
			if err := j.mkdir(ctx, sub); err != nil {
				return err
			}
			for _, f := range files {
				if err := j.put(ctx, filepath.Join(dir, f), sub, f); err != nil {
					return err
				}
			}
		case kind == KindSVG && !j.isPCB && len(files) == 1:
			if err := j.put(ctx, filepath.Join(dir, files[0]), j.outDir, j.stem+"-sch.svg"); err != nil {
				return err
			}
		default:
			for _, f := range files {
				if err := j.put(ctx, filepath.Join(dir, f), j.outDir, f); err != nil {
					return err
				}
			}
		}
	}
	sort.Slice(j.outputs, func(a, b int) bool { return j.outputs[a].Path < j.outputs[b].Path })
	return nil
}

func (j *job) mkdir(ctx context.Context, v vfs.VPath) error {
	if _, err := j.e.VFS.Mkdir(ctx, j.p, v.String()); err != nil && !errors.Is(err, vfs.ErrExist) {
		return err
	}
	return nil
}

func (j *job) put(ctx context.Context, src string, dir vfs.VPath, name string) error {
	dst := path.Join(dir.Path, name)
	vp, err := vfs.ParsePath(dir.Volume + ":" + dst)
	if err != nil {
		return nil // kicad-cli 產生了不合法的名稱：略過而不是讓整個匯出失敗
	}
	f, err := os.Open(src)
	if err != nil {
		return err
	}
	defer f.Close()
	fi, err := j.e.VFS.Write(ctx, j.p, vp.String(), f)
	if err != nil {
		return err
	}
	j.outputs = append(j.outputs, Output{Path: fi.Path, Size: fi.Size})
	return nil
}

// listFiles 回傳 dir 之下所有一般檔案的相對路徑（依名稱排序）；子目錄內的檔案以 "/" 串接。
func listFiles(dir string) ([]string, error) {
	var out []string
	err := filepath.WalkDir(dir, func(p string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.Type().IsRegular() {
			rel, _ := filepath.Rel(dir, p)
			out = append(out, filepath.ToSlash(rel))
		}
		return nil
	})
	sort.Strings(out)
	return out, err
}

func zipFiles(dst, base string, files []string) (err error) {
	f, err := os.Create(dst)
	if err != nil {
		return err
	}
	defer func() {
		if cerr := f.Close(); err == nil {
			err = cerr
		}
	}()
	zw := zip.NewWriter(f)
	for _, name := range files {
		w, err := zw.Create(name)
		if err != nil {
			return err
		}
		src, err := os.Open(filepath.Join(base, filepath.FromSlash(name)))
		if err != nil {
			return err
		}
		_, err = io.Copy(w, src)
		src.Close()
		if err != nil {
			return err
		}
	}
	return zw.Close()
}
