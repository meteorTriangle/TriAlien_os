package vfs

import (
	"context"
	"errors"
	"hash/fnv"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

const lockStripes = 64

type resolveMode int

const (
	followFinal   resolveMode = iota // 最後一段若是符號連結則解析（讀/寫內容）
	noFollowFinal                    // 最後一段不解析（刪除/搬移連結本身）
)

// target 是解析後的路徑。實際操作一律用 root + rel；phys 只用於比較與鎖。
type target struct {
	vp       VPath
	vol      *volume
	root     *os.Root
	rootPath string // root 的實體路徑
	rel      string // 相對於 root 的路徑（"." 表示根目錄）
	phys     string
	exists   bool
	release  func()
}

func (t *target) close() {
	if t != nil && t.release != nil {
		t.release()
		t.release = nil
	}
}

// resolve 依序：正規化與驗證 → 找 volume → 權限檢查 → 對應實體路徑並檢查符號連結。
// 權限檢查在任何檔案系統存取之前執行，未授權者無法探測檔案是否存在。
// 這裡的符號連結檢查用來產生明確的 ErrEscape；真正的圍欄由 os.Root 保證（無 TOCTOU）。
// 呼叫端必須呼叫 target.close()。
func (v *VFS) resolve(ctx context.Context, p Principal, raw string, need access, mode resolveMode) (*target, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	vp, err := ParsePath(raw)
	if err != nil {
		return nil, err
	}
	vol, ok := v.volumes[vp.Volume]
	if !ok {
		return nil, ErrUnknownVolume
	}
	if vol.accessFor(p) < need {
		return nil, ErrPermission
	}
	root, rootPath, release, err := vol.rootFor(p)
	if err != nil {
		return nil, err
	}
	phys, exists, err := resolveIn(rootPath, vp.Path, mode == followFinal)
	if err != nil {
		release()
		return nil, err
	}
	rel, err := filepath.Rel(rootPath, phys)
	if err != nil || !within(rootPath, phys) {
		release()
		return nil, ErrEscape
	}
	return &target{
		vp: vp, vol: vol, root: root, rootPath: rootPath,
		rel: rel, phys: phys, exists: exists, release: release,
	}, nil
}

// resolveIn 將已正規化的虛擬路徑逐段對應到 root 下的實體路徑。
// 遇到符號連結時以 EvalSymlinks 解析並確認結果仍在 root 內；
// 懸空連結與連結迴圈一律視為逃逸。第一個不存在的片段之後不再檢查（尚未建立）。
func resolveIn(root, vpath string, followLast bool) (string, bool, error) {
	cur := root
	if vpath == "/" {
		return cur, true, nil
	}
	comps := strings.Split(strings.TrimPrefix(vpath, "/"), "/")
	for i, c := range comps {
		next := filepath.Join(cur, c)
		fi, err := os.Lstat(next)
		if errors.Is(err, fs.ErrNotExist) {
			return filepath.Join(append([]string{next}, comps[i+1:]...)...), false, nil
		}
		if err != nil {
			return "", false, err
		}
		last := i == len(comps)-1
		if fi.Mode()&fs.ModeSymlink != 0 && (!last || followLast) {
			real, err := filepath.EvalSymlinks(next)
			if err != nil {
				return "", false, ErrEscape
			}
			if !within(root, real) {
				return "", false, ErrEscape
			}
			next = real
		}
		cur = next
	}
	return cur, true, nil
}

// within 回報 p 是否等於 root 或位於 root 之下（兩者皆須為絕對、已 Clean 的路徑）。
func within(root, p string) bool {
	rel, err := filepath.Rel(root, p)
	if err != nil {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// lockPaths 以固定順序鎖住對應實體路徑的條帶鎖，回傳解鎖函式。
// 用於「檢查目的地不存在 → rename」的臨界區（本行程內的互斥）。
func (v *VFS) lockPaths(paths ...string) func() {
	idx := make([]int, 0, len(paths))
	for _, p := range paths {
		h := fnv.New32a()
		_, _ = h.Write([]byte(p))
		i := int(h.Sum32() % lockStripes)
		if !slices.Contains(idx, i) {
			idx = append(idx, i)
		}
	}
	slices.Sort(idx)
	for _, i := range idx {
		v.locks[i].Lock()
	}
	return func() {
		for j := len(idx) - 1; j >= 0; j-- {
			v.locks[idx[j]].Unlock()
		}
	}
}
