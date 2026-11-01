package vfs

import (
	"errors"
	"io/fs"
	"os"
	"slices"

	"webos/internal/common"
)

// Principal 與 VolumeConfig 定義於 common，供 Gateway 與各服務共用。
type (
	Principal    = common.Principal
	VolumeConfig = common.VolumeConfig
)

type access int

const (
	accessNone access = iota
	accessRead
	accessWrite
	accessAdmin
)

type volume struct {
	cfg  VolumeConfig
	path string   // 已 EvalSymlinks 的實體根目錄
	root *os.Root // 所有檔案操作都經由 os.Root，核心保證不會離開根目錄
}

// accessFor 計算 principal 在此 volume 的權限。admin ⊇ write ⊇ read。
func (vol *volume) accessFor(p Principal) access {
	if !common.ValidUserID(p.UserID) {
		return accessNone
	}
	if vol.cfg.PerUser {
		return accessAdmin
	}
	if vol.cfg.Owner != "" && vol.cfg.Owner == p.UserID {
		return accessAdmin
	}
	best := accessNone
	for _, g := range p.Groups {
		switch {
		case slices.Contains(vol.cfg.AdminGroups, g):
			return accessAdmin
		case slices.Contains(vol.cfg.WriteGroups, g):
			best = max(best, accessWrite)
		case slices.Contains(vol.cfg.ReadGroups, g):
			best = max(best, accessRead)
		}
	}
	return best
}

// rootFor 回傳 principal 在此 volume 的 os.Root、實體路徑與釋放函式。
// 呼叫前必須已通過 accessFor。per-user 根目錄必須是真正的目錄（不可為符號連結），
// 並以 SameFile 確認開啟的就是檢查過的那個目錄。
func (vol *volume) rootFor(p Principal) (*os.Root, string, func(), error) {
	if !vol.cfg.PerUser {
		return vol.root, vol.path, func() {}, nil
	}
	uid := p.UserID
	fi, err := vol.root.Lstat(uid)
	if errors.Is(err, fs.ErrNotExist) {
		if err := vol.root.Mkdir(uid, dirPerm); err != nil && !errors.Is(err, fs.ErrExist) {
			return nil, "", nil, err
		}
		fi, err = vol.root.Lstat(uid)
	}
	if err != nil {
		return nil, "", nil, err
	}
	if !fi.IsDir() {
		return nil, "", nil, ErrEscape
	}
	r, err := vol.root.OpenRoot(uid)
	if err != nil {
		return nil, "", nil, err
	}
	opened, err := r.Stat(".")
	if err != nil || !os.SameFile(fi, opened) {
		r.Close()
		return nil, "", nil, ErrEscape
	}
	return r, vol.path + string(os.PathSeparator) + uid, func() { r.Close() }, nil
}
