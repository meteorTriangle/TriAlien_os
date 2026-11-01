package git

import (
	"bytes"
	"context"
	"errors"
	"strconv"
	"strings"

	"webos/internal/git/safe"
)

const emptyTree = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"

// DiffLine 是 diff 的一行：t 為 ctx｜add｜del｜meta，o／n 是舊／新檔行號。
type DiffLine struct {
	T    string `json:"t"`
	O    int    `json:"o,omitempty"`
	N    int    `json:"n,omitempty"`
	Text string `json:"text"`
}

// Hunk 是 diff 的一個區塊。
type Hunk struct {
	Header   string     `json:"header"`
	OldStart int        `json:"old_start"`
	OldLines int        `json:"old_lines"`
	NewStart int        `json:"new_start"`
	NewLines int        `json:"new_lines"`
	Lines    []DiffLine `json:"lines"`
}

// FileDiff 是一個檔案的 diff。
type FileDiff struct {
	Path      string `json:"path"`
	OldPath   string `json:"old_path,omitempty"`
	Status    string `json:"status"`
	Binary    bool   `json:"binary"`
	Additions int    `json:"additions"`
	Deletions int    `json:"deletions"`
	Hunks     []Hunk `json:"hunks"`
}

// Diff 是 diff 端點的回應。
type Diff struct {
	Files     []FileDiff `json:"files"`
	Truncated bool       `json:"truncated"`
}

// DiffParams 是 diff 的參數。
type DiffParams struct {
	Mode     string `json:"mode"` // worktree | staged | commit | range
	Rev      string `json:"rev"`
	Base     string `json:"base"`
	Path     string `json:"path"`
	Context  *int   `json:"context"`
	IgnoreWS bool   `json:"ignore_ws"`
}

// Diff 回傳解析後的 diff。
func (s *Service) Diff(ctx context.Context, p Principal, repoPath string, dp DiffParams) (*Diff, error) {
	r, err := s.open(ctx, p, repoPath, false)
	if err != nil {
		return nil, err
	}
	return r.diff(ctx, dp)
}

func (r *repo) diff(ctx context.Context, p DiffParams) (*Diff, error) {
	n := 3
	if p.Context != nil {
		n = *p.Context
	}
	if n < 0 || n > 1000 {
		return nil, badRequest("context must be between 0 and 1000")
	}
	args := []string{"diff", "--no-color", "--src-prefix=a/", "--dst-prefix=b/", "-M", "-U" + strconv.Itoa(n), "--ignore-submodules=all"}
	if p.IgnoreWS {
		args = append(args, "-w")
	}
	var path string
	if p.Path != "" {
		var err error
		if path, err = cleanPath(p.Path); err != nil {
			return nil, err
		}
	}
	mode := p.Mode
	if mode == "" {
		mode = "worktree"
	}
	switch mode {
	case "worktree":
	case "staged":
		args = append(args, "--cached")
	case "commit":
		sha, err := r.resolveCommit(ctx, p.Rev)
		if err != nil {
			return nil, err
		}
		base := emptyTree
		if line, err := r.text(ctx, "rev-list", "--parents", "-n", "1", sha); err == nil {
			if f := strings.Fields(line); len(f) > 1 {
				base = f[1]
			}
		}
		args = append(args, base, sha)
	case "range":
		b, err := r.resolveCommit(ctx, p.Base)
		if err != nil {
			return nil, err
		}
		h, err := r.resolveCommit(ctx, p.Rev)
		if err != nil {
			return nil, err
		}
		args = append(args, b, h)
	default:
		return nil, badRequest("mode must be worktree, staged, commit or range")
	}
	args = append(args, "--")
	if path != "" {
		args = append(args, lit(path))
	}
	o := r.opts()
	o.MaxOutput = defaultDiffLimit
	res, err := r.s.Runner.Run(ctx, o, args...)
	truncated := false
	if errors.Is(err, safe.ErrOutputTooLarge) {
		truncated, err = true, nil
	}
	if err != nil {
		return nil, r.fail(err)
	}
	out := res.Stdout
	if truncated {
		if i := bytes.LastIndexByte(out, '\n'); i >= 0 {
			out = out[:i+1]
		}
	}
	d := &Diff{Files: ParseDiff(string(out)), Truncated: truncated}
	if mode == "worktree" && path != "" && len(d.Files) == 0 {
		if f, ok, err := r.untrackedDiff(ctx, path); err != nil {
			return nil, err
		} else if ok {
			d.Files = append(d.Files, f)
		}
	}
	return d, nil
}

// untrackedDiff 為未追蹤檔案合成「全部新增」的 diff（讀取經 os.Root，不跟隨符號連結）。
func (r *repo) untrackedDiff(ctx context.Context, path string) (FileDiff, bool, error) {
	if out, err := r.text(ctx, "ls-files", "-z", "--", lit(path)); err != nil || out != "" {
		return FileDiff{}, false, err
	}
	data, err := r.readWorktree(path, defaultDiffLimit)
	if err != nil {
		var ge *Error
		if errors.As(err, &ge) && ge.Code == CodeNotFound {
			return FileDiff{}, false, nil
		}
		return FileDiff{}, false, err
	}
	f := FileDiff{Path: path, Status: "A", Hunks: []Hunk{}}
	if bytes.IndexByte(data[:min(len(data), 8000)], 0) >= 0 {
		f.Binary = true
		return f, true, nil
	}
	text := string(data)
	lines := strings.Split(strings.TrimSuffix(text, "\n"), "\n")
	if text == "" {
		return f, true, nil
	}
	h := Hunk{Header: "@@ -0,0 +1," + strconv.Itoa(len(lines)) + " @@", NewStart: 1, NewLines: len(lines), Lines: make([]DiffLine, 0, len(lines)+1)}
	for i, l := range lines {
		h.Lines = append(h.Lines, DiffLine{T: "add", N: i + 1, Text: l})
	}
	if !strings.HasSuffix(text, "\n") {
		h.Lines = append(h.Lines, DiffLine{T: "meta", Text: "\\ No newline at end of file"})
	}
	f.Additions = len(lines)
	f.Hunks = []Hunk{h}
	return f, true, nil
}

// ParseDiff 解析 `git diff` 的統一格式輸出（需以 --src-prefix=a/ --dst-prefix=b/ 產生）。
func ParseDiff(text string) []FileDiff {
	files := []FileDiff{}
	var cur *FileDiff
	var hunk *Hunk
	var oldNo, newNo, oldLeft, newLeft int
	flush := func() {
		if hunk != nil && cur != nil {
			cur.Hunks = append(cur.Hunks, *hunk)
		}
		hunk = nil
	}
	finish := func() {
		flush()
		if cur != nil {
			if cur.Status == "" {
				cur.Status = "M"
			}
			if cur.Hunks == nil {
				cur.Hunks = []Hunk{}
			}
			files = append(files, *cur)
			cur = nil
		}
	}
	for _, line := range strings.Split(text, "\n") {
		if hunk != nil && (oldLeft > 0 || newLeft > 0 || strings.HasPrefix(line, "\\")) {
			switch {
			case strings.HasPrefix(line, "\\"):
				hunk.Lines = append(hunk.Lines, DiffLine{T: "meta", Text: line})
				continue
			case strings.HasPrefix(line, "+"):
				hunk.Lines = append(hunk.Lines, DiffLine{T: "add", N: newNo, Text: line[1:]})
				newNo++
				newLeft--
				cur.Additions++
				continue
			case strings.HasPrefix(line, "-"):
				hunk.Lines = append(hunk.Lines, DiffLine{T: "del", O: oldNo, Text: line[1:]})
				oldNo++
				oldLeft--
				cur.Deletions++
				continue
			case strings.HasPrefix(line, " ") || line == "":
				txt := ""
				if line != "" {
					txt = line[1:]
				}
				hunk.Lines = append(hunk.Lines, DiffLine{T: "ctx", O: oldNo, N: newNo, Text: txt})
				oldNo++
				newNo++
				oldLeft--
				newLeft--
				continue
			}
		}
		switch {
		case strings.HasPrefix(line, "diff --git "):
			finish()
			cur = &FileDiff{Path: pathFromGitLine(line[len("diff --git "):])}
		case cur == nil:
		case strings.HasPrefix(line, "@@ "):
			flush()
			h, ok := parseHunkHeader(line)
			if !ok {
				continue
			}
			hunk = &h
			oldNo, newNo, oldLeft, newLeft = h.OldStart, h.NewStart, h.OldLines, h.NewLines
			if h.OldLines == 0 {
				oldNo = h.OldStart + 1
			}
			if h.NewLines == 0 {
				newNo = h.NewStart + 1
			}
		case hunk != nil:
		case strings.HasPrefix(line, "new file mode"):
			cur.Status = "A"
		case strings.HasPrefix(line, "deleted file mode"):
			cur.Status = "D"
		case strings.HasPrefix(line, "rename from "):
			cur.Status, cur.OldPath = "R", unquote(line[len("rename from "):])
		case strings.HasPrefix(line, "rename to "):
			cur.Path = unquote(line[len("rename to "):])
		case strings.HasPrefix(line, "copy from "):
			cur.Status, cur.OldPath = "C", unquote(line[len("copy from "):])
		case strings.HasPrefix(line, "copy to "):
			cur.Path = unquote(line[len("copy to "):])
		case strings.HasPrefix(line, "--- "):
			if p := diffHeaderPath(line[4:], "a/"); p != "" && cur.Status == "D" {
				cur.Path = p
			}
		case strings.HasPrefix(line, "+++ "):
			if p := diffHeaderPath(line[4:], "b/"); p != "" {
				cur.Path = p
			}
		case strings.HasPrefix(line, "Binary files "), strings.HasPrefix(line, "GIT binary patch"):
			cur.Binary = true
		}
	}
	finish()
	return files
}

func diffHeaderPath(s, prefix string) string {
	s = strings.TrimSuffix(s, "\t")
	if s == "/dev/null" {
		return ""
	}
	s = unquote(s)
	return strings.TrimPrefix(s, prefix)
}

// pathFromGitLine 從 `a/X b/Y` 取出路徑；X、Y 相同時可以精確切分，否則留給後面的 ---／+++／rename 行。
func pathFromGitLine(rest string) string {
	if strings.HasPrefix(rest, `"`) {
		return ""
	}
	if n := len(rest) - 5; n > 0 && n%2 == 0 {
		half := n / 2
		if strings.HasPrefix(rest, "a/") && rest[2+half:2+half+3] == " b/" && rest[2:2+half] == rest[2+half+3:] {
			return rest[2 : 2+half]
		}
	}
	if i := strings.Index(rest, " b/"); i > 2 {
		return rest[i+3:]
	}
	return ""
}

func parseHunkHeader(line string) (Hunk, bool) {
	// @@ -a[,b] +c[,d] @@ section
	rest := strings.TrimPrefix(line, "@@ -")
	end := strings.Index(rest, " @@")
	if end < 0 {
		return Hunk{}, false
	}
	nums := rest[:end]
	oldPart, newPart, ok := strings.Cut(nums, " +")
	if !ok {
		return Hunk{}, false
	}
	h := Hunk{Header: line}
	var err1, err2 error
	h.OldStart, h.OldLines, err1 = parseRange(oldPart)
	h.NewStart, h.NewLines, err2 = parseRange(newPart)
	if err1 != nil || err2 != nil {
		return Hunk{}, false
	}
	h.Lines = []DiffLine{}
	return h, true
}

func parseRange(s string) (start, count int, err error) {
	a, b, hasCount := strings.Cut(s, ",")
	if start, err = strconv.Atoi(a); err != nil {
		return
	}
	count = 1
	if hasCount {
		count, err = strconv.Atoi(b)
	}
	return
}

// unquote 解開 git 的 C 風格引號路徑（"a\tb"、"\346\227\245"）。
func unquote(s string) string {
	if len(s) < 2 || s[0] != '"' || s[len(s)-1] != '"' {
		return s
	}
	s = s[1 : len(s)-1]
	var b []byte
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c != '\\' || i+1 >= len(s) {
			b = append(b, c)
			continue
		}
		i++
		switch s[i] {
		case 'n':
			b = append(b, '\n')
		case 't':
			b = append(b, '\t')
		case 'r':
			b = append(b, '\r')
		case 'a':
			b = append(b, 7)
		case 'b':
			b = append(b, 8)
		case 'f':
			b = append(b, 12)
		case 'v':
			b = append(b, 11)
		case '0', '1', '2', '3':
			if i+2 < len(s) {
				if v, err := strconv.ParseUint(s[i:i+3], 8, 8); err == nil {
					b = append(b, byte(v))
					i += 2
					continue
				}
			}
			b = append(b, s[i])
		default:
			b = append(b, s[i])
		}
	}
	return string(b)
}
