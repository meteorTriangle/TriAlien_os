package vfs

import (
	"context"
	"errors"
)

// RealDir 回傳 vpath 的實體目錄，以及它所在 volume 的實體根目錄。
// 只給「必須使用實體路徑的外部程式」（例如 git）使用；權限檢查與符號連結圍欄與其他操作相同，
// write 為 true 時需要寫入權限。
//
// 注意：外部程式無法使用 os.Root，所以檢查與使用之間存在極小的競態（目錄元件被換成符號連結）。
// 呼叫端必須再以 volRoot 驗證它從該目錄讀到的任何路徑（例如 .git 的 alternates、gitfile），
// 並且不要把回傳值傳給任何會跟隨符號連結寫入的操作。
func (v *VFS) RealDir(ctx context.Context, p Principal, vpath string, write bool) (dir, volRoot string, err error) {
	need := accessRead
	if write {
		need = accessWrite
	}
	t, err := v.resolve(ctx, p, vpath, need, followFinal)
	if err != nil {
		return "", "", wrapErr("realdir", vpath, err)
	}
	defer t.close()
	if !t.exists {
		return "", "", wrapErr("realdir", vpath, ErrNotFound)
	}
	fi, err := t.root.Stat(t.rel)
	if err != nil {
		return "", "", wrapErr("realdir", vpath, err)
	}
	if !fi.IsDir() {
		return "", "", wrapErr("realdir", vpath, errors.New("not a directory"))
	}
	return t.phys, t.rootPath, nil
}
