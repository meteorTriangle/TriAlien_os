package eda

import (
	"archive/zip"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"webos/internal/common"
	"webos/internal/vfs"
)

// fakeKicad 模擬 kicad-cli：依子命令在 -o 指定的位置寫出檔案。
// 工作目錄中的標記檔控制行為：fail.marker（失敗並輸出含路徑的訊息）、slow.marker（睡 30 秒）、
// multi.marker（sch svg 輸出兩張）。
const fakeKicad = `#!/bin/sh
set -e
[ "$1" = version ] && { echo "10.0.0-fake"; exit 0; }
if [ -e fail.marker ]; then echo "Failed to load $PWD/$(ls *.kicad_* | head -1): bad file"; exit 1; fi
if [ -e slow.marker ]; then sleep 30; fi
out=""; in=""; prev=""
for a in "$@"; do
  [ "$prev" = "-o" ] && out="$a"
  prev="$a"; in="$a"
done
cmd="$1 $2 $3"
case "$cmd" in
  "sch export pdf"|"pcb export pdf") printf '%%PDF-fake' > "$out" ;;
  "pcb export svg") printf '<svg/>' > "$out" ;;
  "sch export svg")
    stem=$(basename "$in" .kicad_sch)
    printf '<svg/>' > "${out}${stem}.svg"
    if [ -e multi.marker ]; then printf '<svg/>' > "${out}${stem}-sub.svg"; fi ;;
  "sch export bom") printf '"Refs","Value"\n"R1","10k"\n' > "$out" ;;
  "sch export netlist") printf '(export)' > "$out" ;;
  "sch erc "*) echo '{"sheets":[{"violations":[{"type":"a"},{"type":"b"}]},{"violations":[{"type":"c"}]}]}' > "$out" ;;
  "pcb export gerbers")
    stem=$(basename "$in" .kicad_pcb)
    printf 'G04*' > "${out}${stem}-F_Cu.gtl"; printf 'G04*' > "${out}${stem}-Edge_Cuts.gm1" ;;
  "pcb export drill")
    stem=$(basename "$in" .kicad_pcb)
    printf 'M48' > "${out}${stem}.drl" ;;
  "pcb drc --format") echo '{"violations":[{"type":"x"}],"unconnected_items":[{"a":1},{"a":2}]}' > "$out" ;;
  *) echo "fake kicad-cli: unsupported: $*" >&2; exit 2 ;;
esac
`

type edaEnv struct {
	vfs    *vfs.VFS
	home   string
	shared string
	exp    *Exporter
	work   string
}

var (
	alice = common.Principal{UserID: "alice", Groups: []string{"users"}}
	bob   = common.Principal{UserID: "bob", Groups: []string{"users"}}
	guest = common.Principal{UserID: "guest", Groups: []string{"visitors"}}
)

func newEdaEnv(t *testing.T, kicad []string) *edaEnv {
	t.Helper()
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	home, shared, work := filepath.Join(base, "home"), filepath.Join(base, "shared"), filepath.Join(base, "work")
	for _, d := range []string{home, shared} {
		if err := os.MkdirAll(d, 0o750); err != nil {
			t.Fatal(err)
		}
	}
	v, err := vfs.New([]vfs.VolumeConfig{
		{Name: "user", Root: home, PerUser: true},
		{Name: "shared", Root: shared, ReadGroups: []string{"users", "visitors"}, WriteGroups: []string{"users"}},
	}, vfs.Options{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { v.Close() })
	if kicad == nil {
		script := filepath.Join(base, "kicad-cli")
		if err := os.WriteFile(script, []byte(fakeKicad), 0o755); err != nil {
			t.Fatal(err)
		}
		kicad = []string{script}
	}
	return &edaEnv{
		vfs: v, home: home, shared: shared, work: work,
		exp: &Exporter{
			VFS: v, Runner: &Runner{Command: kicad, Timeout: 20 * time.Second},
			Stager: &Stager{VFS: v, WorkRoot: work, MaxBytes: 1 << 20},
		},
	}
}

func (e *edaEnv) put(t *testing.T, p common.Principal, vpath, content string) {
	t.Helper()
	if _, err := e.vfs.Write(context.Background(), p, vpath, strings.NewReader(content)); err != nil {
		t.Fatalf("write %s: %v", vpath, err)
	}
}

func (e *edaEnv) mkdir(t *testing.T, p common.Principal, vpath string) {
	t.Helper()
	if _, err := e.vfs.Mkdir(context.Background(), p, vpath); err != nil {
		t.Fatal(err)
	}
}

func outputNames(res Result) []string {
	var out []string
	for _, o := range res.Outputs {
		out = append(out, o.Path)
	}
	return out
}

func (e *edaEnv) leftovers(t *testing.T) []string {
	t.Helper()
	ents, err := os.ReadDir(e.work)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, d := range ents {
		names = append(names, d.Name())
	}
	return names
}

func TestExportSchematicAllKinds(t *testing.T) {
	e := newEdaEnv(t, nil)
	e.mkdir(t, alice, "user:/proj")
	e.put(t, alice, "user:/proj/board.kicad_sch", "(kicad_sch)")
	e.put(t, alice, "user:/proj/board.kicad_pro", "{}")

	var steps []string
	res, err := e.exp.Export(context.Background(), alice, "user:/proj/board.kicad_sch", KindAll, "", func(f float64, m string) {
		steps = append(steps, fmt.Sprintf("%.2f %s", f, m))
	})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		"user:/proj/board-export/board-bom.csv",
		"user:/proj/board-export/board-erc.json",
		"user:/proj/board-export/board-sch.pdf",
		"user:/proj/board-export/board-sch.svg",
		"user:/proj/board-export/board.net",
	}
	if got := outputNames(res); strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("outputs\n got %v\nwant %v", got, want)
	}
	if res.Violations != 3 {
		t.Fatalf("ERC violations = %d, want 3", res.Violations)
	}
	// 結果真的寫入了使用者的檔案系統。
	if _, err := os.Stat(filepath.Join(e.home, "alice", "proj", "board-export", "board-sch.pdf")); err != nil {
		t.Fatal(err)
	}
	if len(steps) < 6 || !strings.HasPrefix(steps[0], "0.02") || !strings.HasPrefix(steps[len(steps)-1], "1.00") {
		t.Fatalf("progress steps: %v", steps)
	}
	for i := 1; i < len(steps); i++ {
		var a, b float64
		fmt.Sscanf(steps[i-1], "%f", &a)
		fmt.Sscanf(steps[i], "%f", &b)
		if b < a {
			t.Fatalf("progress went backwards: %v", steps)
		}
	}
	if left := e.leftovers(t); len(left) != 0 {
		t.Fatalf("staging directory not cleaned: %v", left)
	}
}

func TestExportPCBGerberCreatesZipAndDirectory(t *testing.T) {
	e := newEdaEnv(t, nil)
	e.put(t, alice, "user:/b.kicad_pcb", "(kicad_pcb)")
	res, err := e.exp.Export(context.Background(), alice, "user:/b.kicad_pcb", KindGerber, "user:/fab", nil)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		"user:/fab/b-gerber.zip",
		"user:/fab/b-gerber/b-Edge_Cuts.gm1",
		"user:/fab/b-gerber/b-F_Cu.gtl",
		"user:/fab/b-gerber/b.drl",
	}
	if got := outputNames(res); strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("outputs\n got %v\nwant %v", got, want)
	}
	if res.Violations != -1 {
		t.Fatalf("no check ran; violations must be -1, got %d", res.Violations)
	}
	zr, err := zip.OpenReader(filepath.Join(e.home, "alice", "fab", "b-gerber.zip"))
	if err != nil {
		t.Fatal(err)
	}
	defer zr.Close()
	if len(zr.File) != 3 {
		t.Fatalf("zip has %d entries", len(zr.File))
	}
}

func TestExportPCBChecksAndOtherKinds(t *testing.T) {
	e := newEdaEnv(t, nil)
	e.put(t, alice, "user:/b.kicad_pcb", "(kicad_pcb)")
	res, err := e.exp.Export(context.Background(), alice, "user:/b.kicad_pcb", KindDRC, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Violations != 3 || len(res.Outputs) != 1 || res.Outputs[0].Path != "user:/b-export/b-drc.json" {
		t.Fatalf("%+v", res)
	}
	for _, kind := range []string{KindPDF, KindSVG} {
		res, err := e.exp.Export(context.Background(), alice, "user:/b.kicad_pcb", kind, "", nil)
		if err != nil || len(res.Outputs) != 1 {
			t.Fatalf("%s: %+v %v", kind, res, err)
		}
	}
	all, err := e.exp.Export(context.Background(), alice, "user:/b.kicad_pcb", KindAll, "user:/all", nil)
	if err != nil || all.Violations != 3 {
		t.Fatalf("%+v %v", all, err)
	}
}

func TestExportMultiSheetSVGGoesToSubdirectory(t *testing.T) {
	e := newEdaEnv(t, nil)
	e.mkdir(t, alice, "user:/p")
	e.put(t, alice, "user:/p/s.kicad_sch", "(kicad_sch)")
	e.put(t, alice, "user:/p/multi.marker", "")
	res, err := e.exp.Export(context.Background(), alice, "user:/p/s.kicad_sch", KindSVG, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(outputNames(res), ","); got != "user:/p/s-export/s-sch-svg/s-sub.svg,user:/p/s-export/s-sch-svg/s.svg" {
		t.Fatal(got)
	}
}

func TestExportRejectsBadRequests(t *testing.T) {
	e := newEdaEnv(t, nil)
	e.put(t, alice, "user:/b.kicad_pcb", "(kicad_pcb)")
	e.put(t, alice, "user:/s.kicad_sch", "(kicad_sch)")
	e.put(t, alice, "user:/notes.txt", "hi")
	e.mkdir(t, alice, "user:/dir.kicad_pcb")
	cases := map[string][3]string{
		"wrong extension":      {"user:/notes.txt", KindPDF, ""},
		"gerber for schematic": {"user:/s.kicad_sch", KindGerber, ""},
		"erc for pcb":          {"user:/b.kicad_pcb", KindERC, ""},
		"unknown kind":         {"user:/b.kicad_pcb", "rm -rf", ""},
		"empty kind":           {"user:/b.kicad_pcb", "", ""},
		"invalid input path":   {"user:/../x.kicad_pcb", KindPDF, ""},
		"relative input":       {"b.kicad_pcb", KindPDF, ""},
		"invalid output dir":   {"user:/b.kicad_pcb", KindPDF, "user:/a/../../b"},
		"directory as input":   {"user:/dir.kicad_pcb", KindPDF, ""},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			_, err := e.exp.Export(context.Background(), alice, c[0], c[1], c[2], nil)
			if err == nil {
				t.Fatal("expected an error")
			}
			if !errors.Is(err, ErrInvalidRequest) {
				t.Fatalf("want ErrInvalidRequest, got %v", err)
			}
		})
	}
	if left := e.leftovers(t); len(left) != 0 {
		t.Fatalf("rejected requests must not leave staging directories: %v", left)
	}
}

func TestExportEnforcesVFSPermissions(t *testing.T) {
	e := newEdaEnv(t, nil)
	e.put(t, alice, "user:/private.kicad_pcb", "(kicad_pcb)")
	e.put(t, alice, "shared:/team.kicad_pcb", "(kicad_pcb)")

	// bob 讀不到 alice 的 per-user volume 內容（他的 user: 是自己的目錄）。
	if _, err := e.exp.Export(context.Background(), bob, "user:/private.kicad_pcb", KindPDF, "", nil); !errors.Is(err, vfs.ErrNotFound) {
		t.Fatalf("other user's file must not be reachable: %v", err)
	}
	// guest 只有 shared 的讀取權限：可讀輸入，但不能寫入結果。
	_, err := e.exp.Export(context.Background(), guest, "shared:/team.kicad_pcb", KindPDF, "", nil)
	if !errors.Is(err, vfs.ErrPermission) {
		t.Fatalf("read-only user must not be able to write export results: %v", err)
	}
	if _, err := os.Stat(filepath.Join(e.shared, "team-export")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("nothing may be written for a read-only user")
	}
	// 完全沒有權限的 principal。
	nobody := common.Principal{UserID: "nobody"}
	if _, err := e.exp.Export(context.Background(), nobody, "shared:/team.kicad_pcb", KindPDF, "", nil); !errors.Is(err, vfs.ErrPermission) {
		t.Fatalf("no access: %v", err)
	}
	// 有寫入權限的使用者可以輸出到 shared。
	if _, err := e.exp.Export(context.Background(), alice, "shared:/team.kicad_pcb", KindPDF, "", nil); err != nil {
		t.Fatal(err)
	}
	// 不能把結果寫到沒有權限的 volume／目錄：guest 讀自己的檔案，輸出到 shared 被拒。
	e.put(t, guest, "user:/g.kicad_pcb", "(kicad_pcb)")
	if _, err := e.exp.Export(context.Background(), guest, "user:/g.kicad_pcb", KindPDF, "shared:/out", nil); !errors.Is(err, vfs.ErrPermission) {
		t.Fatalf("writing outside permitted volume: %v", err)
	}
}

func TestExportSanitizesKicadErrors(t *testing.T) {
	e := newEdaEnv(t, nil)
	e.put(t, alice, "user:/b.kicad_pcb", "(kicad_pcb)")
	e.put(t, alice, "user:/fail.marker", "")
	_, err := e.exp.Export(context.Background(), alice, "user:/b.kicad_pcb", KindPDF, "", nil)
	var ee *ExportError
	if !errors.As(err, &ee) {
		t.Fatalf("want ExportError, got %v", err)
	}
	if strings.Contains(ee.Message, e.work) || strings.Contains(ee.Message, e.home) {
		t.Fatalf("error message leaks the physical path: %q", ee.Message)
	}
	if !strings.Contains(ee.Message, "bad file") {
		t.Fatalf("error message should keep kicad-cli's reason: %q", ee.Message)
	}
	if left := e.leftovers(t); len(left) != 0 {
		t.Fatalf("staging directory not cleaned after failure: %v", left)
	}
}

func TestExportCancelKillsKicadAndCleansUp(t *testing.T) {
	e := newEdaEnv(t, nil)
	e.put(t, alice, "user:/b.kicad_pcb", "(kicad_pcb)")
	e.put(t, alice, "user:/slow.marker", "")
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := e.exp.Export(ctx, alice, "user:/b.kicad_pcb", KindPDF, "", func(_ float64, m string) {
			if strings.HasPrefix(m, "running") {
				time.AfterFunc(200*time.Millisecond, cancel)
			}
		})
		done <- err
	}()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("want context.Canceled, got %v", err)
		}
	case <-time.After(15 * time.Second):
		t.Fatal("cancellation did not stop the export")
	}
	if left := e.leftovers(t); len(left) != 0 {
		t.Fatalf("staging directory not cleaned after cancel: %v", left)
	}
}

func TestExportKicadMissing(t *testing.T) {
	e := newEdaEnv(t, []string{"/nonexistent/kicad-cli"})
	e.put(t, alice, "user:/b.kicad_pcb", "(kicad_pcb)")
	_, err := e.exp.Export(context.Background(), alice, "user:/b.kicad_pcb", KindPDF, "", nil)
	if !errors.Is(err, ErrKicadUnavailable) {
		t.Fatalf("want ErrKicadUnavailable, got %v", err)
	}
	if _, err := e.exp.Runner.Version(context.Background()); !errors.Is(err, ErrKicadUnavailable) {
		t.Fatalf("version: %v", err)
	}
}

func TestStagingLimitsAndSkips(t *testing.T) {
	e := newEdaEnv(t, nil)
	e.mkdir(t, alice, "user:/p")
	e.put(t, alice, "user:/p/b.kicad_pcb", "(kicad_pcb)")
	e.mkdir(t, alice, "user:/p/.git")
	e.put(t, alice, "user:/p/.git/config", "secret")
	e.mkdir(t, alice, "user:/p/old-export")
	e.put(t, alice, "user:/p/old-export/x.pdf", "old")
	e.mkdir(t, alice, "user:/p/lib")
	e.put(t, alice, "user:/p/lib/part.kicad_mod", "(footprint)")
	// 符號連結（指向 volume 之外）不可被跟隨。
	outside := filepath.Join(filepath.Dir(e.home), "outside.txt")
	if err := os.WriteFile(outside, []byte("outside"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(e.home, "alice", "p", "link.txt")); err != nil {
		t.Fatal(err)
	}

	in, _ := vfs.ParsePath("user:/p/b.kicad_pcb")
	st, err := e.exp.Stager.Stage(context.Background(), alice, in)
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(st.Dir)
	if st.InputRel != "b.kicad_pcb" {
		t.Fatal(st.InputRel)
	}
	exists := func(rel string) bool { _, err := os.Lstat(filepath.Join(st.Dir, rel)); return err == nil }
	if !exists("b.kicad_pcb") || !exists("lib/part.kicad_mod") {
		t.Fatal("project files must be staged")
	}
	if exists(".git") || exists("old-export") || exists("link.txt") {
		t.Fatal("hidden dirs, previous exports and symlinks must not be staged")
	}

	// 專案過大。
	e.put(t, alice, "user:/p/huge.bin", strings.Repeat("x", 2<<20))
	if _, err := e.exp.Stager.Stage(context.Background(), alice, in); !errors.Is(err, ErrProjectTooLarge) {
		t.Fatalf("want ErrProjectTooLarge, got %v", err)
	}
	if left := e.leftovers(t); len(left) != 1 { // 只剩上一個成功暫存的 st.Dir
		t.Fatalf("failed staging must clean up: %v", left)
	}
}

func TestCountViolations(t *testing.T) {
	dir := t.TempDir()
	write := func(name, body string) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
		return p
	}
	if n, err := countViolations(write("a.json", `{"violations":[{}],"unconnected_items":[{},{}]}`)); err != nil || n != 3 {
		t.Fatalf("%d %v", n, err)
	}
	if n, err := countViolations(write("b.json", `{"sheets":[{"violations":[{}]},{"violations":[]}]}`)); err != nil || n != 1 {
		t.Fatalf("%d %v", n, err)
	}
	if _, err := countViolations(write("c.json", `not json`)); err == nil {
		t.Fatal("malformed report must error")
	}
	if _, err := countViolations(filepath.Join(dir, "missing.json")); err == nil {
		t.Fatal("missing report must error")
	}
}

// TestRealKicadCLI 以真正的 kicad-cli 匯出範例專案（需要設定 WEBOS_TEST_KICAD_CLI，例如 scripts/kicad-cli-docker.sh）。
func TestRealKicadCLI(t *testing.T) {
	cli := os.Getenv("WEBOS_TEST_KICAD_CLI")
	if cli == "" {
		t.Skip("set WEBOS_TEST_KICAD_CLI to a kicad-cli command (e.g. scripts/kicad-cli-docker.sh) to run")
	}
	e := newEdaEnv(t, strings.Fields(cli))
	e.exp.Runner.Timeout = 3 * time.Minute
	e.mkdir(t, alice, "user:/sample")
	for _, f := range []string{"sample.kicad_pro", "sample.kicad_sch", "sample.kicad_pcb"} {
		data, err := os.ReadFile(filepath.Join("testdata", "sample", f))
		if err != nil {
			t.Fatal(err)
		}
		e.put(t, alice, "user:/sample/"+f, string(data))
	}
	ver, err := e.exp.Runner.Version(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	t.Log("kicad-cli version:", ver)

	sch, err := e.exp.Export(context.Background(), alice, "user:/sample/sample.kicad_sch", KindAll, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	pcb, err := e.exp.Export(context.Background(), alice, "user:/sample/sample.kicad_pcb", KindAll, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("schematic outputs: %v (ERC violations: %d)", outputNames(sch), sch.Violations)
	t.Logf("pcb outputs: %v (DRC violations: %d)", outputNames(pcb), pcb.Violations)
	for _, res := range []Result{sch, pcb} {
		for _, o := range res.Outputs {
			if o.Size == 0 {
				t.Errorf("%s is empty", o.Path)
			}
		}
	}
	if sch.Violations < 0 || pcb.Violations < 0 {
		t.Fatal("ERC and DRC must have run")
	}
	need := []string{
		"user:/sample/sample-export/sample-bom.csv", "user:/sample/sample-export/sample-erc.json",
		"user:/sample/sample-export/sample.net", "user:/sample/sample-export/sample-sch.pdf", "user:/sample/sample-export/sample-sch.svg",
		"user:/sample/sample-export/sample-pcb.pdf", "user:/sample/sample-export/sample-pcb.svg",
		"user:/sample/sample-export/sample-drc.json", "user:/sample/sample-export/sample-gerber.zip",
		"user:/sample/sample-export/sample-gerber/sample-F_Cu.gtl", "user:/sample/sample-export/sample-gerber/sample.drl",
	}
	all := strings.Join(append(outputNames(sch), outputNames(pcb)...), "\n")
	for _, n := range need {
		if !strings.Contains(all, n+"\n") && !strings.HasSuffix(all, n) {
			t.Errorf("missing output %s", n)
		}
	}
}
