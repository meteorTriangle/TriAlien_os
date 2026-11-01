// Package vfs 實作虛擬檔案系統：所有檔案存取都必須經過此套件，
// 由它負責路徑正規化、符號連結圍欄與 volume 權限檢查。
// 所有實際的檔案系統操作都透過 os.Root 執行，即使檢查後目錄被換成符號連結也無法逃逸。
package vfs

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	dirPerm  fs.FileMode = 0o750
	filePerm fs.FileMode = 0o640
)

// EventType 是檔案變動事件類型。
type EventType string

const (
	EventCreate EventType = "create"
	EventModify EventType = "modify"
	EventDelete EventType = "delete"
	EventMove   EventType = "move"
)

// Event 是檔案變動事件；路徑皆為虛擬路徑。
type Event struct {
	Type    EventType `json:"type"`
	Path    string    `json:"path"`
	OldPath string    `json:"old_path,omitempty"` // 僅 move
	UserID  string    `json:"user_id"`            // 執行操作者
}

// Options 為 VFS 選項。
type Options struct {
	// OnEvent 在變動成功後同步呼叫，必須快速返回。
	OnEvent func(Event)
}

// FileInfo 是對外的檔案資訊，不含任何實體路徑。
type FileInfo struct {
	Name      string    `json:"name"`
	Path      string    `json:"path"`
	Size      int64     `json:"size"`
	ModTime   time.Time `json:"mod_time"`
	IsDir     bool      `json:"is_dir"`
	IsSymlink bool      `json:"is_symlink,omitempty"`
}

// VFS 是虛擬檔案系統。可被多個 goroutine 同時使用。
type VFS struct {
	volumes map[string]*volume
	onEvent func(Event)
	locks   [lockStripes]sync.Mutex
}

// New 依設定建立 VFS。volume 根目錄必須是已存在的絕對路徑目錄（可為符號連結，會先解析）。
// 使用完畢需呼叫 Close。
func New(cfgs []VolumeConfig, opts Options) (*VFS, error) {
	if len(cfgs) == 0 {
		return nil, errors.New("vfs: no volumes configured")
	}
	v := &VFS{volumes: make(map[string]*volume, len(cfgs)), onEvent: opts.OnEvent}
	for _, c := range cfgs {
		vol, err := openVolume(c)
		if err == nil && v.volumes[c.Name] != nil {
			vol.root.Close()
			err = fmt.Errorf("vfs: duplicate volume %q", c.Name)
		}
		if err != nil {
			v.Close()
			return nil, err
		}
		v.volumes[c.Name] = vol
	}
	return v, nil
}

func openVolume(c VolumeConfig) (*volume, error) {
	if !volumeNameRe.MatchString(c.Name) {
		return nil, fmt.Errorf("vfs: invalid volume name %q", c.Name)
	}
	if !filepath.IsAbs(c.Root) {
		return nil, fmt.Errorf("vfs: volume %q: root must be an absolute path", c.Name)
	}
	p, err := filepath.EvalSymlinks(c.Root)
	if err != nil {
		return nil, fmt.Errorf("vfs: volume %q: %w", c.Name, err)
	}
	fi, err := os.Stat(p)
	if err != nil {
		return nil, fmt.Errorf("vfs: volume %q: %w", c.Name, err)
	}
	if !fi.IsDir() {
		return nil, fmt.Errorf("vfs: volume %q: root is not a directory", c.Name)
	}
	r, err := os.OpenRoot(p)
	if err != nil {
		return nil, fmt.Errorf("vfs: volume %q: %w", c.Name, err)
	}
	c.ReadGroups = slices.Clone(c.ReadGroups)
	c.WriteGroups = slices.Clone(c.WriteGroups)
	c.AdminGroups = slices.Clone(c.AdminGroups)
	return &volume{cfg: c, path: p, root: r}, nil
}

// Close 釋放所有 volume 的根目錄控制代碼。
func (v *VFS) Close() error {
	var errs []error
	for _, vol := range v.volumes {
		errs = append(errs, vol.root.Close())
	}
	return errors.Join(errs...)
}

// CanSee 回報 principal 是否應收到事件 ev：
// per-user volume 只有事件的執行者本人能看到；其他 volume 需要 read 權限。
func (v *VFS) CanSee(p Principal, ev Event) bool {
	vp, err := ParsePath(ev.Path)
	if err != nil {
		return false
	}
	vol, ok := v.volumes[vp.Volume]
	if !ok || vol.accessFor(p) < accessRead {
		return false
	}
	return !vol.cfg.PerUser || ev.UserID == p.UserID
}

// VolumeInfo 描述 principal 可見的 volume。
type VolumeInfo struct {
	Name     string `json:"name"`
	Writable bool   `json:"writable"`
	Trash    bool   `json:"trash,omitempty"` // 刪除時移到 /.trash
}

// Volumes 列出 principal 至少有 read 權限的 volume（依名稱排序）。
func (v *VFS) Volumes(p Principal) []VolumeInfo {
	var out []VolumeInfo
	for name, vol := range v.volumes {
		if a := vol.accessFor(p); a >= accessRead {
			out = append(out, VolumeInfo{Name: name, Writable: a >= accessWrite, Trash: vol.cfg.Trash})
		}
	}
	slices.SortFunc(out, func(a, b VolumeInfo) int { return strings.Compare(a.Name, b.Name) })
	return out
}

func (v *VFS) emit(e Event) {
	if v.onEvent != nil {
		v.onEvent(e)
	}
}

func newInfo(vp VPath, fi fs.FileInfo) FileInfo {
	info := FileInfo{
		Name:      path.Base(vp.Path),
		Path:      vp.String(),
		ModTime:   fi.ModTime().UTC(),
		IsDir:     fi.IsDir(),
		IsSymlink: fi.Mode()&fs.ModeSymlink != 0,
	}
	if vp.IsRoot() {
		info.Name = vp.Volume
	}
	if fi.Mode().IsRegular() {
		info.Size = fi.Size()
	}
	return info
}
