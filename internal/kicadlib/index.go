package kicadlib

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// IndexFormat 是 symbols-index.json 的格式版本；改格式時加一，舊索引會在下次執行時重建。
const IndexFormat = 2

// SymbolEntry 是索引中的一個符號（欄位名稱縮短以減少檔案大小，約 2 萬個符號）。
type SymbolEntry struct {
	Name        string `json:"n"`
	Description string `json:"d,omitempty"`
	Keywords    string `json:"k,omitempty"`
	Units       int    `json:"u,omitempty"` // 只有多單元符號才寫
	Power       bool   `json:"p,omitempty"`
	Extends     string `json:"e,omitempty"` // 衍生符號的父符號（format 2 起）
}

// SymbolLibrary 是一個符號庫的索引。
type SymbolLibrary struct {
	Name    string        `json:"name"`
	Symbols []SymbolEntry `json:"symbols"`
}

// SymbolIndex 讓瀏覽器不必下載整個庫就能列出與搜尋符號（`kicad:/.webos/symbols-index.json`）。
type SymbolIndex struct {
	Format    int             `json:"format"`
	Version   string          `json:"version"`
	Libraries []SymbolLibrary `json:"libraries"`
}

var unitRe = regexp.MustCompile(`_(\d+)_\d+$`)

// BuildSymbolIndex 讀 dir 下所有 .kicad_sym（不遞迴），依庫名排序。讀不懂的庫回傳錯誤。
func BuildSymbolIndex(dir, version string) (*SymbolIndex, error) {
	ents, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	idx := &SymbolIndex{Format: IndexFormat, Version: version, Libraries: []SymbolLibrary{}}
	for _, e := range ents {
		if !e.Type().IsRegular() || filepath.Ext(e.Name()) != ".kicad_sym" {
			continue
		}
		b, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err != nil {
			return nil, err
		}
		syms, err := scanSymbolLib(b)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", e.Name(), err)
		}
		idx.Libraries = append(idx.Libraries, SymbolLibrary{Name: strings.TrimSuffix(e.Name(), ".kicad_sym"), Symbols: syms})
	}
	sort.Slice(idx.Libraries, func(i, j int) bool { return idx.Libraries[i].Name < idx.Libraries[j].Name })
	return idx, nil
}

// scanSymbolLib 以串流方式掃描 kicad_symbol_lib，不建整棵樹（大的庫有 10 MB）。
// 深度 1 是 kicad_symbol_lib，深度 2 是頂層符號，深度 3 是符號的屬性、extends、power 與單元子符號。
func scanSymbolLib(data []byte) ([]SymbolEntry, error) {
	type frame struct {
		head    string
		hasHead bool
		args    []string
	}
	var st []frame
	var cur SymbolEntry
	var out []SymbolEntry
	token := func(t string) {
		if len(st) == 0 {
			return
		}
		f := &st[len(st)-1]
		if !f.hasHead {
			f.head, f.hasHead = t, true
			return
		}
		if len(f.args) < 2 {
			f.args = append(f.args, t)
		}
		if len(st) == 2 && f.head == "symbol" && len(f.args) == 1 {
			cur = SymbolEntry{Name: t}
		}
	}
	closeFrame := func(f frame) {
		switch {
		case len(st) == 1 && f.head == "symbol" && st[0].head == "kicad_symbol_lib":
			if cur.Name != "" {
				out = append(out, cur)
			}
			cur = SymbolEntry{}
		case len(st) == 2 && st[1].head == "symbol":
			switch f.head {
			case "property":
				if len(f.args) == 2 {
					switch f.args[0] {
					case "Description":
						cur.Description = f.args[1]
					case "ki_keywords":
						cur.Keywords = f.args[1]
					}
				}
			case "extends":
				if len(f.args) > 0 {
					cur.Extends = f.args[0]
				}
			case "power":
				cur.Power = true
			case "symbol":
				if len(f.args) > 0 {
					if m := unitRe.FindStringSubmatch(f.args[0]); m != nil {
						if u, err := strconv.Atoi(m[1]); err == nil && u > cur.Units {
							cur.Units = u
						}
					}
				}
			}
		}
	}
	for i := 0; i < len(data); {
		c := data[i]
		switch {
		case c == '(':
			st = append(st, frame{})
			i++
		case c == ')':
			if len(st) == 0 {
				return nil, errors.New("unbalanced ')'")
			}
			f := st[len(st)-1]
			st = st[:len(st)-1]
			closeFrame(f)
			i++
		case c == ' ' || c == '\t' || c == '\n' || c == '\r':
			i++
		case c == '"':
			s, n, err := readQuoted(data[i:])
			if err != nil {
				return nil, err
			}
			token(s)
			i += n
		default:
			j := i
			for j < len(data) && !strings.ContainsRune(" \t\r\n()\"", rune(data[j])) {
				j++
			}
			token(string(data[i:j]))
			i = j
		}
	}
	if len(st) != 0 {
		return nil, errors.New("unbalanced '('")
	}
	// 衍生符號（extends）沒有自己的圖形：單元數與電源屬性取自同一個庫中的父符號
	byName := make(map[string]*SymbolEntry, len(out))
	for i := range out {
		byName[out[i].Name] = &out[i]
	}
	for i := range out {
		s := &out[i]
		seen := map[string]bool{s.Name: true}
		for p := s.Extends; p != "" && !seen[p]; {
			seen[p] = true
			ps, ok := byName[p]
			if !ok {
				break
			}
			if s.Units == 0 {
				s.Units = ps.Units
			}
			s.Power = s.Power || ps.Power
			p = ps.Extends
		}
		if s.Units <= 1 {
			s.Units = 0
		}
	}
	return out, nil
}

// readQuoted 讀 KiCad 的雙引號字串（反斜線跳脫），回傳內容與消耗的位元組數。
func readQuoted(b []byte) (string, int, error) {
	var sb strings.Builder
	for i := 1; i < len(b); i++ {
		switch c := b[i]; c {
		case '"':
			return sb.String(), i + 1, nil
		case '\\':
			if i+1 >= len(b) {
				return "", 0, errors.New("unterminated string")
			}
			i++
			switch e := b[i]; e {
			case 'n':
				sb.WriteByte('\n')
			case 't':
				sb.WriteByte('\t')
			case 'r':
				sb.WriteByte('\r')
			default:
				sb.WriteByte(e)
			}
		default:
			sb.WriteByte(c)
		}
	}
	return "", 0, errors.New("unterminated string")
}

// FootprintIndexFormat 是 footprints-index.json 的格式版本；改格式時加一，舊索引會在下次執行時重建。
const FootprintIndexFormat = 1

// FootprintEntry 是索引中的一個封裝（檔名去掉 .kicad_mod，加上說明與標籤，約 1.5 萬個封裝）。
type FootprintEntry struct {
	Name        string `json:"n"`
	Description string `json:"d,omitempty"`
	Tags        string `json:"k,omitempty"`
}

// FootprintLibrary 是一個封裝庫（.pretty 資料夾）的索引。
type FootprintLibrary struct {
	Name       string           `json:"name"`
	Footprints []FootprintEntry `json:"footprints"`
}

// FootprintIndex 讓瀏覽器不必讀 1.5 萬個檔案就能列出與搜尋封裝（`kicad:/.webos/footprints-index.json`）。
type FootprintIndex struct {
	Format    int                `json:"format"`
	Version   string             `json:"version"`
	Libraries []FootprintLibrary `json:"libraries"`
}

// BuildFootprintIndex 讀 dir 下所有 .pretty 資料夾裡的 .kicad_mod（不遞迴），庫與封裝都依名稱排序。
// 單一檔案讀不懂時只留名稱（沒有說明與標籤），不讓整個索引失敗。
func BuildFootprintIndex(dir, version string) (*FootprintIndex, error) {
	ents, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	idx := &FootprintIndex{Format: FootprintIndexFormat, Version: version, Libraries: []FootprintLibrary{}}
	for _, e := range ents {
		if !e.IsDir() || filepath.Ext(e.Name()) != ".pretty" {
			continue
		}
		files, err := os.ReadDir(filepath.Join(dir, e.Name()))
		if err != nil {
			return nil, err
		}
		lib := FootprintLibrary{Name: strings.TrimSuffix(e.Name(), ".pretty"), Footprints: []FootprintEntry{}}
		for _, f := range files {
			if !f.Type().IsRegular() || filepath.Ext(f.Name()) != ".kicad_mod" {
				continue
			}
			b, err := os.ReadFile(filepath.Join(dir, e.Name(), f.Name()))
			if err != nil {
				return nil, err
			}
			d, k := scanFootprintMeta(b)
			lib.Footprints = append(lib.Footprints, FootprintEntry{Name: strings.TrimSuffix(f.Name(), ".kicad_mod"), Description: d, Tags: k})
		}
		sort.Slice(lib.Footprints, func(i, j int) bool { return lib.Footprints[i].Name < lib.Footprints[j].Name })
		idx.Libraries = append(idx.Libraries, lib)
	}
	sort.Slice(idx.Libraries, func(i, j int) bool { return idx.Libraries[i].Name < idx.Libraries[j].Name })
	return idx, nil
}

// scanFootprintMeta 取出封裝最上層的 (descr "…") 與 (tags "…")；格式不對時回傳已讀到的部分。
func scanFootprintMeta(data []byte) (descr, tags string) {
	depth := 0
	var head string
	atHead := false
	for i := 0; i < len(data); {
		c := data[i]
		switch {
		case c == '(':
			depth++
			atHead = true
			head = ""
			i++
		case c == ')':
			depth--
			atHead = false
			head = ""
			i++
		case c == ' ' || c == '\t' || c == '\n' || c == '\r':
			i++
		default:
			var tok string
			quoted := c == '"'
			if quoted {
				s, n, err := readQuoted(data[i:])
				if err != nil {
					return descr, tags
				}
				tok = s
				i += n
			} else {
				j := i
				for j < len(data) && !strings.ContainsRune(" \t\r\n()\"", rune(data[j])) {
					j++
				}
				tok = string(data[i:j])
				i = j
			}
			if atHead {
				head, atHead = tok, false
			} else if depth == 2 {
				switch head {
				case "descr":
					descr, head = tok, ""
				case "tags":
					tags, head = tok, ""
				}
			}
		}
	}
	return descr, tags
}
