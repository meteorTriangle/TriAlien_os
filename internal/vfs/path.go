package vfs

import (
	"net/url"
	"path"
	"regexp"
	"strings"
	"unicode/utf8"
)

const (
	maxPathLen   = 4096
	maxNameLen   = 255
	tempPrefix   = ".webos-tmp-"
	trashDirName = ".trash"
	// 對 %xx 編碼做幾層解碼檢查（防雙重/三重編碼的穿越）。
	maxDecodeRounds = 3
)

var volumeNameRe = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,31}$`)

// VPath 是已驗證、已正規化的虛擬路徑。
type VPath struct {
	Volume string
	Path   string // 以 "/" 開頭、已 Clean、不含 ".."
}

// String 回傳 "<volume>:<path>" 形式。
func (v VPath) String() string { return v.Volume + ":" + v.Path }

// IsRoot 回報是否為 volume 根目錄。
func (v VPath) IsRoot() bool { return v.Path == "/" }

func (v VPath) join(name string) VPath {
	return VPath{Volume: v.Volume, Path: path.Join(v.Path, name)}
}

// ParsePath 解析並正規化 "<volume>:/<path>"。
// 拒絕：".." 片段、編碼後會變成 "."/".."/含分隔符的片段、反斜線、控制字元、
// 無效 UTF-8、缺少 volume 或開頭 "/"、過長路徑或名稱、保留的暫存檔名稱。
// 本函式不做 URL 解碼；百分號只當一般字元處理。
func ParsePath(s string) (VPath, error) {
	if len(s) > maxPathLen || !utf8.ValidString(s) {
		return VPath{}, ErrInvalidPath
	}
	i := strings.IndexByte(s, ':')
	if i <= 0 {
		return VPath{}, ErrInvalidPath
	}
	vol, p := s[:i], s[i+1:]
	if !volumeNameRe.MatchString(vol) || !strings.HasPrefix(p, "/") {
		return VPath{}, ErrInvalidPath
	}
	for _, seg := range strings.Split(p, "/") {
		if seg == "" || seg == "." {
			continue
		}
		if err := validateName(seg); err != nil {
			return VPath{}, err
		}
	}
	return VPath{Volume: vol, Path: path.Clean(p)}, nil
}

// validateName 檢查單一路徑片段（檔名）。
func validateName(seg string) error {
	if seg == "." || seg == ".." || len(seg) > maxNameLen || strings.HasPrefix(seg, tempPrefix) {
		return ErrInvalidPath
	}
	for _, r := range seg {
		if r < 0x20 || r == 0x7f || r == '\\' || r == '/' {
			return ErrInvalidPath
		}
	}
	// 縱深防禦：若片段經百分號解碼後會形成穿越，一律拒絕。
	dec := seg
	for i := 0; i < maxDecodeRounds && strings.Contains(dec, "%"); i++ {
		d, err := url.PathUnescape(dec)
		if err != nil || d == dec {
			break
		}
		dec = d
		if dec == "." || dec == ".." || strings.ContainsAny(dec, "/\\\x00") || !utf8.ValidString(dec) {
			return ErrInvalidPath
		}
	}
	return nil
}
