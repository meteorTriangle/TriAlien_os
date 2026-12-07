package kicadlib

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

type entry struct {
	name, body string
	typ        byte
}

func tarGz(t *testing.T, entries []entry) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for _, e := range entries {
		h := &tar.Header{Name: e.name, Mode: 0o644, Size: int64(len(e.body)), Typeflag: e.typ, ModTime: time.Unix(0, 0)}
		switch e.typ {
		case 0:
			h.Typeflag = tar.TypeReg
		case tar.TypeDir:
			h.Size = 0
		case tar.TypeSymlink:
			h.Size, h.Linkname = 0, "/etc/passwd"
		case tar.TypeXGlobalHeader:
			h = &tar.Header{Typeflag: tar.TypeXGlobalHeader, PAXRecords: map[string]string{"comment": "deadbeef"}}
		}
		if err := tw.WriteHeader(h); err != nil {
			t.Fatal(err)
		}
		if h.Size > 0 {
			if _, err := tw.Write([]byte(e.body)); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

const symHeader = "(kicad_symbol_lib\n\t(version 20251024)\n\t(generator \"kicad_symbol_editor\")\n"

func symFile(body string) string { return symHeader + body + ")\n" }

const symR = "\t(symbol \"R\"\n\t\t(property \"Description\" \"Resistor \\\"thin\\\"\"\n\t\t\t(at 0 0 0)\n\t\t)\n\t\t(property \"ki_keywords\" \"R res\")\n\t\t(symbol \"R_0_1\"\n\t\t\t(rectangle)\n\t\t)\n\t\t(symbol \"R_1_1\")\n\t)\n"
const symDual = "\t(symbol \"Dual\"\n\t\t(property \"Description\" \"two units\")\n\t\t(symbol \"Dual_1_1\")\n\t\t(symbol \"Dual_2_1\")\n\t)\n"
const symDerived = "\t(symbol \"Dual2\"\n\t\t(extends \"Dual\")\n\t\t(property \"Description\" \"derived\")\n\t)\n"
const symPwr = "\t(symbol \"GND\"\n\t\t(power)\n\t\t(property \"Description\" \"ground\")\n\t)\n"

func symbolsArchive(t *testing.T, top string, extra ...entry) []byte {
	es := []entry{
		{name: "pax_global_header", typ: tar.TypeXGlobalHeader},
		{name: top + "/", typ: tar.TypeDir},
		{name: top + "/.gitignore", body: "x"},
		{name: top + "/LICENSE.md", body: "CC-BY-SA 4.0"},
		{name: top + "/Simulation_SPICE.sp", body: ".model"},
		{name: top + "/sym-lib-table", body: "(sym_lib_table\n\t(version 7)\n\t(lib (name \"Lib\") (type \"KiCad\") (uri \"${KICAD10_SYMBOL_DIR}/Lib.kicad_symdir\") (options \"\") (descr \"\"))\n\t(lib (name \"Other\") (type \"KiCad\") (uri \"${KICAD10_SYMBOL_DIR}/Other.kicad_symdir\") (options \"\") (descr \"\"))\n)\n"},
		{name: top + "/Lib.kicad_symdir/", typ: tar.TypeDir},
		// 檔名順序與符號名稱順序不同：合併後依符號名稱排序
		{name: top + "/Lib.kicad_symdir/a.kicad_sym", body: symFile(symR)},
		{name: top + "/Lib.kicad_symdir/b.kicad_sym", body: symFile(symDual + symDerived)},
		{name: top + "/Lib.kicad_symdir/link.kicad_sym", typ: tar.TypeSymlink},
		{name: top + "/Other.kicad_symdir/GND.kicad_sym", body: symFile(symPwr)},
		{name: top + "/tools/kicad_lib_pack.py", body: "print()"},
	}
	return tarGz(t, append(es, extra...))
}

func footprintsArchive(t *testing.T, top string) []byte {
	return tarGz(t, []entry{
		{name: top + "/fp-lib-table", body: "(fp_lib_table\n)\n"},
		{name: top + "/LICENSE.md", body: "CC-BY-SA 4.0"},
		{name: top + "/R.pretty/R_0402.kicad_mod", body: "(footprint \"R_0402\"\n\t(version 20260206)\n\t(descr \"Resistor SMD 0402 \\\"thin\\\"\")\n\t(tags \"resistor\")\n\t(property \"Description\" \"not this\")\n\t(fp_text user \"(descr no)\" (at 0 0) (layer \"F.Fab\"))\n)\n"},
		{name: top + "/R.pretty/README.md", body: "readme"},
	})
}

type fakeGitLab struct {
	mu       sync.Mutex
	archives map[string][]byte // 路徑 → 內容
	status   map[string][]int  // 路徑 → 依序回應的狀態碼（用完後回 200）
	hits     map[string]int
}

func (f *fakeGitLab) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.hits[r.URL.Path]++
	if r.Header.Get("User-Agent") != userAgent {
		http.Error(w, "ua", http.StatusBadRequest)
		return
	}
	if s := f.status[r.URL.Path]; len(s) > 0 {
		f.status[r.URL.Path] = s[1:]
		w.WriteHeader(s[0])
		return
	}
	b, ok := f.archives[r.URL.Path]
	if !ok {
		http.NotFound(w, r)
		return
	}
	_, _ = w.Write(b)
}

func newFake(t *testing.T) (*fakeGitLab, *httptest.Server) {
	f := &fakeGitLab{archives: map[string][]byte{}, status: map[string][]int{}, hits: map[string]int{}}
	srv := httptest.NewTLSServer(f)
	t.Cleanup(srv.Close)
	retryWait = func(int) time.Duration { return 0 }
	return f, srv
}

func archivePath(repo, ver string) string {
	return "/kicad/libraries/" + repo + "/-/archive/" + ver + "/" + repo + "-" + ver + ".tar.gz"
}

func opts(srv *httptest.Server, dest, ver string, parts ...string) Options {
	return Options{Dest: dest, Version: ver, Parts: parts, BaseURL: srv.URL + "/kicad/libraries", Client: srv.Client()}
}

func read(t *testing.T, p string) string {
	t.Helper()
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func exists(p string) bool {
	_, err := os.Lstat(p)
	return err == nil
}

func TestInstallSymbolsAndFootprints(t *testing.T) {
	f, srv := newFake(t)
	f.archives[archivePath("kicad-symbols", "1.2.3")] = symbolsArchive(t, "kicad-symbols-1.2.3")
	f.archives[archivePath("kicad-footprints", "1.2.3")] = footprintsArchive(t, "kicad-footprints-1.2.3")
	dest := t.TempDir()

	res, err := Install(context.Background(), opts(srv, dest, "1.2.3", "symbols", "footprints"))
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(res.Installed, []string{"symbols", "footprints"}) || !res.Indexed {
		t.Fatalf("result = %+v", res)
	}
	// 合併：標頭取第一個檔、符號依名稱排序、結尾 ")\n"
	if got, want := read(t, filepath.Join(dest, "symbols", "Lib.kicad_sym")), symHeader+symDual+symDerived+symR+")\n"; got != want {
		t.Fatalf("packed library:\n%s\nwant:\n%s", got, want)
	}
	table := read(t, filepath.Join(dest, "template", "sym-lib-table"))
	if strings.Contains(table, "kicad_symdir") || !strings.Contains(table, `${KICAD10_SYMBOL_DIR}/Other.kicad_sym"`) {
		t.Fatalf("table not rewritten:\n%s", table)
	}
	for _, p := range []string{"symbols/LICENSE.md", "symbols/Simulation_SPICE.sp", "footprints/LICENSE.md", "footprints/R.pretty/R_0402.kicad_mod", "template/fp-lib-table"} {
		if !exists(filepath.Join(dest, p)) {
			t.Fatalf("missing %s", p)
		}
	}
	// 不需要的檔案、連結與暫存區都不會留下
	for _, p := range []string{"symbols/.gitignore", ".gitignore", "tools", "raw", "symbols/link.kicad_sym", "footprints/R.pretty/README.md", stagingName, "Lib.kicad_symdir"} {
		if exists(filepath.Join(dest, p)) {
			t.Fatalf("unexpected %s", p)
		}
	}

	var idx SymbolIndex
	if err := json.Unmarshal([]byte(read(t, filepath.Join(dest, MetaDir, IndexName))), &idx); err != nil {
		t.Fatal(err)
	}
	want := SymbolIndex{Format: IndexFormat, Version: "1.2.3", Libraries: []SymbolLibrary{
		{Name: "Lib", Symbols: []SymbolEntry{
			{Name: "Dual", Description: "two units", Units: 2},
			{Name: "Dual2", Description: "derived", Units: 2, Extends: "Dual"},
			{Name: "R", Description: `Resistor "thin"`, Keywords: "R res"},
		}},
		{Name: "Other", Symbols: []SymbolEntry{{Name: "GND", Description: "ground", Power: true}}},
	}}
	if !reflect.DeepEqual(idx, want) {
		t.Fatalf("index = %+v", idx)
	}
	var fidx FootprintIndex
	if err := json.Unmarshal([]byte(read(t, filepath.Join(dest, MetaDir, FootprintIndexName))), &fidx); err != nil {
		t.Fatal(err)
	}
	fwant := FootprintIndex{Format: FootprintIndexFormat, Version: "1.2.3", Libraries: []FootprintLibrary{
		{Name: "R", Footprints: []FootprintEntry{{Name: "R_0402", Description: `Resistor SMD 0402 "thin"`, Tags: "resistor"}}},
	}}
	if !reflect.DeepEqual(fidx, fwant) {
		t.Fatalf("footprint index = %+v", fidx)
	}
	got := InstalledParts(dest)
	if got["symbols"].Version != "1.2.3" || got["symbols"].SHA256 == "" || got["footprints"].Files != 3 {
		t.Fatalf("manifest = %+v", got)
	}

	// 再執行一次：已是同一版本，不下載
	before := f.hits[archivePath("kicad-symbols", "1.2.3")]
	res, err = Install(context.Background(), opts(srv, dest, "1.2.3", "symbols", "footprints"))
	if err != nil || len(res.Installed) != 0 || len(res.Skipped) != 2 || res.Indexed {
		t.Fatalf("rerun = %+v, %v", res, err)
	}
	if f.hits[archivePath("kicad-symbols", "1.2.3")] != before {
		t.Fatal("rerun downloaded again")
	}

	// 索引被刪掉時只重建索引
	_ = os.Remove(filepath.Join(dest, MetaDir, IndexName))
	if res, err = Install(context.Background(), opts(srv, dest, "1.2.3", "symbols")); err != nil || !res.Indexed || len(res.Installed) != 0 {
		t.Fatalf("reindex = %+v, %v", res, err)
	}

	// 新版本：整個目錄換掉，舊版才有的庫消失
	f.archives[archivePath("kicad-symbols", "1.2.4")] = tarGz(t, []entry{
		{name: "kicad-symbols-1.2.4/sym-lib-table", body: "(sym_lib_table\n\t(lib (name \"New\") (uri \"${KICAD10_SYMBOL_DIR}/New.kicad_symdir\"))\n)\n"},
		{name: "kicad-symbols-1.2.4/New.kicad_symdir/x.kicad_sym", body: symFile(symR)},
	})
	if res, err = Install(context.Background(), opts(srv, dest, "1.2.4", "symbols")); err != nil || !reflect.DeepEqual(res.Installed, []string{"symbols"}) {
		t.Fatalf("upgrade = %+v, %v", res, err)
	}
	if exists(filepath.Join(dest, "symbols", "Lib.kicad_sym")) || !exists(filepath.Join(dest, "symbols", "New.kicad_sym")) {
		t.Fatal("old version not replaced")
	}
	if !exists(filepath.Join(dest, "template", "fp-lib-table")) || InstalledParts(dest)["footprints"].Version != "1.2.3" {
		t.Fatal("upgrading symbols touched footprints")
	}
}

func TestInstallRejectsTamperedArchives(t *testing.T) {
	cases := map[string][]entry{
		"traversal":     {{name: "kicad-symbols-1.0.0/../../evil.kicad_sym", body: "x"}},
		"absolute":      {{name: "/etc/kicad-symbols-1.0.0/x", body: "x"}},
		"two top dirs":  {{name: "other/Lib.kicad_symdir/a.kicad_sym", body: "x"}},
		"control chars": {{name: "kicad-symbols-1.0.0/a\x01.kicad_symdir/a.kicad_sym", body: "x"}},
		"backslash":     {{name: "kicad-symbols-1.0.0/..\\x", body: "x"}},
	}
	for name, extra := range cases {
		t.Run(name, func(t *testing.T) {
			f, srv := newFake(t)
			f.archives[archivePath("kicad-symbols", "1.0.0")] = symbolsArchive(t, "kicad-symbols-1.0.0", extra...)
			dest := filepath.Join(t.TempDir(), "kicad")
			_, err := Install(context.Background(), opts(srv, dest, "1.0.0", "symbols"))
			if err == nil || !(strings.Contains(err.Error(), "unsafe path") || strings.Contains(err.Error(), "unexpected archive layout")) {
				t.Fatalf("tampered archive: %v", err)
			}
			if exists(filepath.Join(dest, "symbols")) || exists(filepath.Join(filepath.Dir(dest), "evil.kicad_sym")) || exists(filepath.Join(dest, stagingName)) {
				t.Fatal("tampered archive left files behind")
			}
		})
	}
}

func TestInstallErrors(t *testing.T) {
	f, srv := newFake(t)
	dest := t.TempDir()

	// 沒有這個版本：不重試
	_, err := Install(context.Background(), opts(srv, dest, "9.9.9", "symbols"))
	if !errors.Is(err, ErrNotFound) || f.hits[archivePath("kicad-symbols", "9.9.9")] != 1 {
		t.Fatalf("404: %v, hits %d", err, f.hits[archivePath("kicad-symbols", "9.9.9")])
	}

	// 5xx 重試後成功
	p := archivePath("kicad-symbols", "1.0.0")
	f.archives[p] = symbolsArchive(t, "kicad-symbols-1.0.0")
	f.status[p] = []int{http.StatusBadGateway, http.StatusTooManyRequests}
	if _, err := Install(context.Background(), opts(srv, dest, "1.0.0", "symbols")); err != nil || f.hits[p] != 3 {
		t.Fatalf("retry: %v, hits %d", err, f.hits[p])
	}

	for _, o := range []Options{
		{Dest: dest, Version: "10.0", Parts: []string{"symbols"}, BaseURL: DefaultBaseURL},
		{Dest: dest, Version: "1.0.0/../x", Parts: []string{"symbols"}, BaseURL: DefaultBaseURL},
		{Dest: dest, Version: "1.0.0", Parts: []string{"symbols"}, BaseURL: "http://gitlab.com/kicad/libraries"},
		{Dest: "relative", Version: "1.0.0", Parts: []string{"symbols"}, BaseURL: DefaultBaseURL},
		{Dest: dest, Version: "1.0.0", Parts: []string{"nope"}, BaseURL: DefaultBaseURL},
	} {
		if _, err := Install(context.Background(), o); err == nil {
			t.Fatalf("accepted %+v", o)
		}
	}

	// 另一個安裝持有鎖
	unlock, err := lock(filepath.Join(dest, lockName))
	if err != nil {
		t.Fatal(err)
	}
	defer unlock()
	if _, err := Install(context.Background(), opts(srv, dest, "1.0.0", "symbols")); !errors.Is(err, ErrBusy) {
		t.Fatalf("lock: %v", err)
	}
}

func TestParseParts(t *testing.T) {
	for in, want := range map[string][]string{
		"":                        {"symbols", "footprints"},
		"none":                    nil,
		"OFF":                     nil,
		"all":                     {"symbols", "footprints", "3dmodels"},
		"3dmodels, symbols":       {"symbols", "3dmodels"},
		"footprints,footprints,,": {"footprints"},
	} {
		got, err := ParseParts(in)
		if err != nil || !reflect.DeepEqual(got, want) {
			t.Fatalf("ParseParts(%q) = %v, %v", in, got, err)
		}
	}
	if _, err := ParseParts("symbols,models"); err == nil {
		t.Fatal("unknown part accepted")
	}
}

func TestPackRules(t *testing.T) {
	// Python 文字模式：\r\n 轉成 \n；沒有 ")\n" 結尾時最後一個符號不會寫出（與 KiCad 的腳本相同）
	p, err := parsePackFile(splitLines([]byte(symHeader + "\t(symbol \"A\"\r\n\t)\r\n)\r\n")))
	if err != nil || len(p.syms) != 1 || p.syms[0].name != "A" || p.footer[0] != ")\n" {
		t.Fatalf("crlf: %+v %v", p, err)
	}
	p, _ = parsePackFile(splitLines([]byte(symHeader + "\t(symbol \"A\"\n\t)\n)")))
	if len(p.syms) != 0 {
		t.Fatalf("missing footer: %+v", p)
	}
	if _, err := parsePackFile(splitLines([]byte(symHeader + "\t(symbol A\n"))); err == nil {
		t.Fatal("unquoted name accepted")
	}
	got, err := packTable([]byte("(sym_lib_table\n(lib (uri \"${X}/A.kicad_symdir\"))\n(lib (uri \"${X}/B.kicad_symdir\"))\n)\n"), []string{"A"})
	if err != nil || string(got) != "(sym_lib_table\n(lib (uri \"${X}/A.kicad_sym\"))\n(lib (uri \"${X}/B.kicad_symdir\"))\n)\n" {
		t.Fatalf("table = %q, %v", got, err)
	}
	if _, err := packTable([]byte("(fp_lib_table\n)\n"), nil); err == nil {
		t.Fatal("wrong table kind accepted")
	}
	if _, err := scanSymbolLib([]byte("(kicad_symbol_lib (symbol \"A\" (property \"Description\" \"x)")); err == nil {
		t.Fatal("unterminated string accepted")
	}
	if _, err := scanSymbolLib([]byte("(kicad_symbol_lib))")); err == nil {
		t.Fatal("unbalanced accepted")
	}
}

func TestScanFootprintMeta(t *testing.T) {
	d, k := scanFootprintMeta([]byte("(footprint \"X\" (descr \"a (b)\") (tags \"t1 t2\") (fp_text user \"x\" (descr \"deep\")))"))
	if d != "a (b)" || k != "t1 t2" {
		t.Fatalf("got %q %q", d, k)
	}
	// 壞檔：已讀到的部分照留
	d, k = scanFootprintMeta([]byte("(footprint \"X\" (descr \"ok\") (tags \"broken"))
	if d != "ok" || k != "" {
		t.Fatalf("broken: got %q %q", d, k)
	}
}

// 官方語料（KICAD_CORPUS，預設 ~/kicad-corpus）存在時：整個封裝庫建索引，數量與已知封裝的說明要對。
func TestBuildFootprintIndexCorpus(t *testing.T) {
	root := os.Getenv("KICAD_CORPUS")
	if root == "" {
		home, _ := os.UserHomeDir()
		root = filepath.Join(home, "kicad-corpus")
	}
	dir := filepath.Join(root, "footprints")
	if !isDir(dir) {
		t.Skip("no corpus")
	}
	idx, err := BuildFootprintIndex(dir, "10.0.0")
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	var r *FootprintEntry
	for _, l := range idx.Libraries {
		n += len(l.Footprints)
		if l.Name == "Resistor_SMD" {
			for i := range l.Footprints {
				if l.Footprints[i].Name == "R_0603_1608Metric" {
					r = &l.Footprints[i]
				}
			}
		}
	}
	if len(idx.Libraries) != 155 || n != 15468 {
		t.Fatalf("libraries=%d footprints=%d", len(idx.Libraries), n)
	}
	if r == nil || !strings.HasPrefix(r.Description, "Resistor SMD 0603") || r.Tags == "" {
		t.Fatalf("R_0603_1608Metric = %+v", r)
	}
}
