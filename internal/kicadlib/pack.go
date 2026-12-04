package kicadlib

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

// KiCad 10 的 kicad-symbols repo 以 `<庫>.kicad_symdir/`（每個符號一個 .kicad_sym）保存，安裝時由
// tools/kicad_lib_pack.py 合併成單一 `<庫>.kicad_sym`，sym-lib-table 也改指向合併後的檔案。
// 這裡逐行照搬該腳本的規則，輸出與 KiCad 安裝的檔案逐位元組相同（測試以 kicad/kicad 映像比對）。

var quotedRe = regexp.MustCompile(`"(.*?)"`)

type packedSym struct {
	name  string
	lines []string
}

type packParse struct {
	header, footer []string
	syms           []packedSym
}

// splitLines 等同 Python 文字模式的 readlines()：先把 \r\n、\r 轉成 \n，每行保留結尾的 \n。
func splitLines(b []byte) []string {
	s := strings.ReplaceAll(string(b), "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	var out []string
	for s != "" {
		i := strings.IndexByte(s, '\n')
		if i < 0 {
			out = append(out, s)
			break
		}
		out = append(out, s[:i+1])
		s = s[i+1:]
	}
	return out
}

// parsePackFile 是 KicadSymParser.parse：符號從 "\t(symbol " 開頭的行開始，")\n" 結束整個檔案。
func parsePackFile(lines []string) (packParse, error) {
	const (
		header = iota
		symbol
		footer
	)
	var p packParse
	state := header
	var cur *packedSym
	start := func(line string) error {
		m := quotedRe.FindStringSubmatch(line)
		if m == nil {
			return fmt.Errorf("could not parse symbol name from %q", line)
		}
		cur = &packedSym{name: m[1], lines: []string{line}}
		return nil
	}
	for _, line := range lines {
		switch state {
		case header:
			if strings.HasPrefix(line, "\t(symbol ") {
				state = symbol
				if err := start(line); err != nil {
					return p, err
				}
			} else {
				p.header = append(p.header, line)
			}
		case symbol:
			switch {
			case strings.HasPrefix(line, "\t(symbol "):
				p.syms = append(p.syms, *cur)
				if err := start(line); err != nil {
					return p, err
				}
			case line == ")\n":
				p.syms = append(p.syms, *cur)
				p.footer = append(p.footer, line)
				state = footer
			default:
				cur.lines = append(cur.lines, line)
			}
		}
	}
	return p, nil
}

// packSymdir 合併一個 .kicad_symdir（LibPacker.pack），回傳檔案內容與符號數。
func packSymdir(dir string) ([]byte, int, error) {
	ents, err := os.ReadDir(dir) // 依檔名排序，與 sorted(iterdir()) 相同
	if err != nil {
		return nil, 0, err
	}
	var header, footer []string
	var syms []packedSym
	for _, e := range ents {
		if !e.Type().IsRegular() || filepath.Ext(e.Name()) != ".kicad_sym" {
			continue
		}
		b, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err != nil {
			return nil, 0, err
		}
		p, err := parsePackFile(splitLines(b))
		if err != nil {
			return nil, 0, fmt.Errorf("%s: %w", e.Name(), err)
		}
		if len(header) == 0 {
			header = p.header
		}
		if len(footer) == 0 {
			footer = p.footer
		}
		syms = append(syms, p.syms...)
	}
	if len(syms) == 0 {
		return nil, 0, errors.New("no symbols")
	}
	sort.SliceStable(syms, func(i, j int) bool { return syms[i].name < syms[j].name })
	var buf bytes.Buffer
	for _, l := range header {
		buf.WriteString(l)
	}
	for _, s := range syms {
		for _, l := range s.lines {
			buf.WriteString(l)
		}
	}
	for _, l := range footer {
		buf.WriteString(l)
	}
	return buf.Bytes(), len(syms), nil
}

// packTable 改寫 sym-lib-table：提到已合併庫名的行把 .kicad_symdir 換成 .kicad_sym（與腳本的 --table 相同）。
func packTable(table []byte, packed []string) ([]byte, error) {
	lines := splitLines(table)
	if len(lines) == 0 || !strings.HasPrefix(lines[0], "(sym_lib_table") {
		return nil, errors.New("not a symbol library table")
	}
	var buf bytes.Buffer
	for _, line := range lines {
		for _, name := range packed {
			if strings.Contains(line, name) {
				line = strings.ReplaceAll(line, ".kicad_symdir", ".kicad_sym")
				break
			}
		}
		buf.WriteString(line)
	}
	return buf.Bytes(), nil
}
