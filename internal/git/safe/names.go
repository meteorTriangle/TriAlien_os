package safe

import (
	"errors"
	"regexp"
	"strings"
)

var (
	revRe    = regexp.MustCompile(`^[A-Za-z0-9_./@^~{}:+,!-]{1,256}$`)
	shaRe    = regexp.MustCompile(`^[0-9a-f]{4,64}$`)
	remoteRe = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$`)
)

// ValidateRefName 檢查分支／標籤名稱（git check-ref-format 規則的保守版本）。
func ValidateRefName(n string) error {
	if n == "" || len(n) > 200 {
		return errors.New("ref name: empty or too long")
	}
	if strings.HasPrefix(n, "-") || strings.HasPrefix(n, "/") || strings.HasSuffix(n, "/") || strings.HasSuffix(n, ".") || strings.HasSuffix(n, ".lock") {
		return errors.New("ref name: invalid start or end")
	}
	if n == "@" || strings.Contains(n, "..") || strings.Contains(n, "@{") || strings.Contains(n, "//") {
		return errors.New("ref name: invalid sequence")
	}
	for _, c := range n {
		if c < 0x21 || c == 0x7f || strings.ContainsRune("~^:?*[\\", c) {
			return errors.New("ref name: invalid character")
		}
	}
	for _, seg := range strings.Split(n, "/") {
		if strings.HasPrefix(seg, ".") || strings.HasSuffix(seg, ".lock") {
			return errors.New("ref name: invalid path component")
		}
	}
	return nil
}

// ValidateRev 檢查 revision 運算式（sha、分支、標籤、HEAD~2、v1.0^{commit}、rev:path 的 rev 部分…）。
// 不允許以 '-' 開頭（避免被當成選項）；範圍 a..b 請用 ValidateRange。
func ValidateRev(r string) error {
	if !revRe.MatchString(r) || strings.HasPrefix(r, "-") || strings.Contains(r, "..") {
		return errors.New("revision: invalid")
	}
	return nil
}

// ValidateRange 檢查 `a..b`、`a...b` 或單一 revision。
func ValidateRange(r string) error {
	if i := strings.Index(r, "..."); i >= 0 {
		return errors.Join(ValidateRev(r[:i]), ValidateRev(r[i+3:]))
	}
	if i := strings.Index(r, ".."); i >= 0 {
		return errors.Join(ValidateRev(r[:i]), ValidateRev(r[i+2:]))
	}
	return ValidateRev(r)
}

// ValidateSHA 檢查（可縮寫的）十六進位物件名稱。
func ValidateSHA(s string) error {
	if !shaRe.MatchString(s) {
		return errors.New("object name: invalid")
	}
	return nil
}

// ValidateRemoteName 檢查 remote 名稱（origin、upstream…）。
func ValidateRemoteName(n string) error {
	if !remoteRe.MatchString(n) || strings.HasSuffix(n, ".lock") || strings.Contains(n, "..") {
		return errors.New("remote name: invalid")
	}
	return nil
}

// ValidateRelPath 檢查 repo 內的相對路徑（使用 `/` 分隔）：不可為空、絕對、含 `..`、NUL 或換行、以 '-' 開頭，
// 也不可指向 .git 目錄（任何大小寫變體），避免透過 git 指令改動 repo 內部。
func ValidateRelPath(p string) error {
	if p == "" || len(p) > 4096 || strings.ContainsAny(p, "\x00\n\r") || strings.HasPrefix(p, "/") || strings.HasPrefix(p, "-") || strings.Contains(p, "\\") {
		return errors.New("path: invalid")
	}
	for _, seg := range strings.Split(p, "/") {
		if seg == ".." || strings.EqualFold(seg, ".git") || strings.HasPrefix(strings.ToLower(seg), ".git ") {
			return errors.New("path: invalid component")
		}
	}
	return nil
}
