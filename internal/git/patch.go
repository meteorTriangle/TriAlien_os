package git

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

const maxPatchBytes = 1 << 20

var (
	diffGitRe  = regexp.MustCompile(`^diff --git (.+)$`)
	modeLineRe = regexp.MustCompile(`^(old mode|new mode|new file mode|deleted file mode) [0-7]{6}$`)
	simRe      = regexp.MustCompile(`^(similarity|dissimilarity) index \d{1,3}%$`)
	indexRe    = regexp.MustCompile(`^index [0-9a-f]{4,64}\.\.[0-9a-f]{4,64}( [0-7]{6})?$`)
	hunkRe     = regexp.MustCompile(`^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$`)
)

// patchPath 驗證 patch 標頭中的路徑（git 會解開引號與跳脫，所以含引號或反斜線的一律拒絕）。
func patchPath(p string) error {
	if strings.HasPrefix(p, `"`) || strings.ContainsAny(p, "\"\\\t") {
		return fmt.Errorf("path %q is not allowed in a patch", p)
	}
	if _, err := cleanPath(p); err != nil || strings.HasSuffix(p, "/") || strings.HasPrefix(p, "./") {
		return fmt.Errorf("path %q is not allowed in a patch", p)
	}
	return nil
}

// validateGitLine 驗證 `diff --git a/X b/Y`：任何可能的切分方式（路徑可含空白）都必須是合法路徑。
func validateGitLine(rest string) error {
	if !strings.HasPrefix(rest, "a/") {
		return fmt.Errorf("malformed diff header")
	}
	found := false
	for i := 2; i < len(rest)-2; i++ {
		if rest[i] == ' ' && strings.HasPrefix(rest[i+1:], "b/") {
			found = true
			if err := patchPath(rest[2:i]); err != nil {
				return err
			}
			if err := patchPath(rest[i+3:]); err != nil {
				return err
			}
		}
	}
	if !found {
		return fmt.Errorf("malformed diff header")
	}
	return nil
}

// normalizePatch 驗證 stage-patch 的 patch 並重新輸出：
//   - 只接受 `git diff` 格式；每個檔案都要有 `diff --git` 標頭，所有路徑都必須通過 safe.ValidateRelPath；
//   - 不接受二進位 patch、引號路徑、符號連結以外的特殊標頭；
//   - hunk 的行數以實際內容重新計算（客戶端組出行級 patch 時不必精確），所以交給 git 的內容就是驗證過的內容。
func normalizePatch(patch string) (string, error) {
	if len(patch) == 0 || len(patch) > maxPatchBytes {
		return "", badRequest("patch is empty or too large")
	}
	if strings.ContainsRune(patch, 0) {
		return "", badRequest("patch contains NUL")
	}
	lines := strings.Split(strings.TrimSuffix(patch, "\n"), "\n")
	var out strings.Builder
	type hunk struct {
		section string
		body    []string
		os, ns  int
		oc, nc  int
	}
	var cur *hunk
	inFile, headerZone, files := false, false, 0
	flush := func() {
		if cur == nil {
			return
		}
		fmt.Fprintf(&out, "@@ -%d,%d +%d,%d @@%s\n", cur.os, cur.oc, cur.ns, cur.nc, cur.section)
		for _, l := range cur.body {
			out.WriteString(l)
			out.WriteByte('\n')
		}
		cur = nil
	}
	fail := func(i int, why string) (string, error) {
		return "", badRequest("patch line %d: %s", i+1, why)
	}
	for i, line := range lines {
		if strings.HasPrefix(line, "diff --git ") {
			flush()
			if err := validateGitLine(strings.TrimPrefix(line, "diff --git ")); err != nil {
				return fail(i, err.Error())
			}
			inFile, headerZone = true, true
			files++
			out.WriteString(line + "\n")
			continue
		}
		if !inFile {
			return fail(i, "expected a diff --git header")
		}
		if headerZone {
			switch {
			case modeLineRe.MatchString(line), simRe.MatchString(line), indexRe.MatchString(line):
			case strings.HasPrefix(line, "rename from "), strings.HasPrefix(line, "rename to "),
				strings.HasPrefix(line, "copy from "), strings.HasPrefix(line, "copy to "):
				_, p, _ := strings.Cut(line, " from ")
				if p == "" {
					_, p, _ = strings.Cut(line, " to ")
				}
				if err := patchPath(p); err != nil {
					return fail(i, err.Error())
				}
			case strings.HasPrefix(line, "--- "), strings.HasPrefix(line, "+++ "):
				p := line[4:]
				if p != "/dev/null" {
					pre := "a/"
					if line[0] == '+' {
						pre = "b/"
					}
					rest, ok := strings.CutPrefix(p, pre)
					if !ok {
						return fail(i, "unexpected file header")
					}
					if err := patchPath(rest); err != nil {
						return fail(i, err.Error())
					}
				}
			case strings.HasPrefix(line, "@@ "):
				headerZone = false
			default:
				return fail(i, "unsupported header line (binary patches are not supported)")
			}
			if headerZone {
				out.WriteString(line + "\n")
				continue
			}
		}
		if strings.HasPrefix(line, "@@ ") {
			flush()
			m := hunkRe.FindStringSubmatch(line)
			if m == nil {
				return fail(i, "malformed hunk header")
			}
			os_, _ := strconv.Atoi(m[1])
			ns, _ := strconv.Atoi(m[3])
			cur = &hunk{os: os_, ns: ns, section: m[5]}
			continue
		}
		if cur == nil {
			return fail(i, "unexpected line before the first hunk")
		}
		if line == "" {
			line = " " // 部分客戶端會去掉空白的 context 行前導空白
		}
		switch line[0] {
		case ' ':
			cur.oc++
			cur.nc++
		case '-':
			cur.oc++
		case '+':
			cur.nc++
		case '\\':
		default:
			return fail(i, "invalid hunk line")
		}
		cur.body = append(cur.body, line)
	}
	flush()
	if files == 0 {
		return "", badRequest("patch has no files")
	}
	return out.String(), nil
}
