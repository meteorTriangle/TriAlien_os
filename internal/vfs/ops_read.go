package vfs

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
)

const (
	defaultSearchLimit = 200
	maxSearchLimit     = 1000
)

// File 是開啟的唯讀檔案。不提供 Name()，避免洩漏實體路徑。
type File interface {
	io.Reader
	io.ReaderAt
	io.Seeker
	io.Closer
}

type vfile struct {
	f     *os.File
	vpath string
}

func (f *vfile) Read(p []byte) (int, error) {
	n, err := f.f.Read(p)
	return n, f.wrap("read", err)
}

func (f *vfile) ReadAt(p []byte, off int64) (int, error) {
	n, err := f.f.ReadAt(p, off)
	return n, f.wrap("read", err)
}

func (f *vfile) Seek(off int64, whence int) (int64, error) {
	n, err := f.f.Seek(off, whence)
	return n, f.wrap("seek", err)
}

func (f *vfile) Close() error { return f.wrap("close", f.f.Close()) }

func (f *vfile) wrap(op string, err error) error {
	if err == nil || err == io.EOF {
		return err
	}
	return wrapErr(op, f.vpath, err)
}

// Stat 回傳檔案或目錄資訊（需 read 權限）。
func (v *VFS) Stat(ctx context.Context, p Principal, vpath string) (FileInfo, error) {
	info, err := v.stat(ctx, p, vpath)
	return info, wrapErr("stat", vpath, err)
}

func (v *VFS) stat(ctx context.Context, p Principal, vpath string) (FileInfo, error) {
	t, err := v.resolve(ctx, p, vpath, accessRead, followFinal)
	if err != nil {
		return FileInfo{}, err
	}
	defer t.close()
	if !t.exists {
		return FileInfo{}, ErrNotFound
	}
	fi, err := t.root.Stat(t.rel)
	if err != nil {
		return FileInfo{}, err
	}
	return newInfo(t.vp, fi), nil
}

// List 列出目錄內容（需 read 權限），依名稱排序。符號連結以連結本身的資訊回報，不跟隨。
func (v *VFS) List(ctx context.Context, p Principal, vpath string) ([]FileInfo, error) {
	list, err := v.list(ctx, p, vpath)
	return list, wrapErr("list", vpath, err)
}

func (v *VFS) list(ctx context.Context, p Principal, vpath string) ([]FileInfo, error) {
	t, err := v.resolve(ctx, p, vpath, accessRead, followFinal)
	if err != nil {
		return nil, err
	}
	defer t.close()
	if !t.exists {
		return nil, ErrNotFound
	}
	names, err := readDirNames(t.root, t.rel)
	if err != nil {
		return nil, err
	}
	out := make([]FileInfo, 0, len(names))
	for _, name := range names {
		if validateName(name) != nil {
			continue
		}
		fi, err := t.root.Lstat(filepath.Join(t.rel, name))
		if errors.Is(err, fs.ErrNotExist) {
			continue // 讀取目錄後被刪除
		}
		if err != nil {
			return nil, err
		}
		out = append(out, newInfo(t.vp.join(name), fi))
	}
	return out, nil
}

// readDirNames 經由 root 讀取目錄項目名稱（已排序）。
func readDirNames(root *os.Root, rel string) ([]string, error) {
	d, err := root.Open(rel)
	if err != nil {
		return nil, err
	}
	defer d.Close()
	names, err := d.Readdirnames(-1)
	if err != nil {
		return nil, err
	}
	slices.Sort(names)
	return names, nil
}

// Open 開啟一般檔案供讀取（需 read 權限）。呼叫端負責 Close。
func (v *VFS) Open(ctx context.Context, p Principal, vpath string) (File, FileInfo, error) {
	f, info, err := v.open(ctx, p, vpath)
	return f, info, wrapErr("open", vpath, err)
}

func (v *VFS) open(ctx context.Context, p Principal, vpath string) (File, FileInfo, error) {
	t, err := v.resolve(ctx, p, vpath, accessRead, followFinal)
	if err != nil {
		return nil, FileInfo{}, err
	}
	defer t.close()
	if !t.exists {
		return nil, FileInfo{}, ErrNotFound
	}
	f, fi, err := openRegular(t.root, t.rel)
	if err != nil {
		return nil, FileInfo{}, err
	}
	return &vfile{f: f, vpath: vpath}, newInfo(t.vp, fi), nil
}

// ReadRange 回傳從 offset 起 length 位元組的讀取器（length < 0 表示讀到結尾）。
// offset 超過檔案大小時回傳 ErrInvalidArgument。
func (v *VFS) ReadRange(ctx context.Context, p Principal, vpath string, offset, length int64) (io.ReadCloser, FileInfo, error) {
	if offset < 0 {
		return nil, FileInfo{}, wrapErr("read", vpath, ErrInvalidArgument)
	}
	f, info, err := v.open(ctx, p, vpath)
	if err != nil {
		return nil, FileInfo{}, wrapErr("read", vpath, err)
	}
	if offset > info.Size {
		f.Close()
		return nil, FileInfo{}, wrapErr("read", vpath, ErrInvalidArgument)
	}
	if length < 0 || length > info.Size-offset {
		length = info.Size - offset
	}
	return struct {
		io.Reader
		io.Closer
	}{io.NewSectionReader(f, offset, length), f}, info, nil
}

// Search 在 vpath 目錄下遞迴搜尋檔名包含 query（不分大小寫）的項目（需 read 權限）。
// 不跟隨符號連結；略過回收桶（除非從回收桶內開始搜尋）；
// 最多回傳 limit 筆（<=0 用預設值，上限 1000）。
func (v *VFS) Search(ctx context.Context, p Principal, vpath, query string, limit int) ([]FileInfo, error) {
	res, err := v.search(ctx, p, vpath, query, limit)
	return res, wrapErr("search", vpath, err)
}

func (v *VFS) search(ctx context.Context, p Principal, vpath, query string, limit int) ([]FileInfo, error) {
	query = strings.ToLower(strings.TrimSpace(query))
	if query == "" {
		return nil, ErrInvalidArgument
	}
	if limit <= 0 {
		limit = defaultSearchLimit
	}
	limit = min(limit, maxSearchLimit)

	t, err := v.resolve(ctx, p, vpath, accessRead, followFinal)
	if err != nil {
		return nil, err
	}
	defer t.close()
	if !t.exists {
		return nil, ErrNotFound
	}
	start := filepath.ToSlash(t.rel)
	errLimit := errors.New("limit reached")
	var out []FileInfo

	err = fs.WalkDir(t.root.FS(), start, func(p string, d fs.DirEntry, err error) error {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return ctxErr
		}
		if err != nil {
			if p == start {
				return err
			}
			return nil // 子項目讀取失敗則略過
		}
		if p == start {
			if !d.IsDir() {
				return ErrNotDir
			}
			return nil
		}
		name := d.Name()
		if validateName(name) != nil || p == trashDirName {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if !strings.Contains(strings.ToLower(name), query) {
			return nil
		}
		fi, err := d.Info()
		if err != nil {
			return nil
		}
		sub := strings.TrimPrefix(p, start+"/")
		if start == "." {
			sub = p
		}
		vp := VPath{Volume: t.vp.Volume, Path: path.Join(t.vp.Path, sub)}
		out = append(out, newInfo(vp, fi))
		if len(out) >= limit {
			return errLimit
		}
		return nil
	})
	if err != nil && !errors.Is(err, errLimit) {
		return nil, err
	}
	return out, nil
}

// openRegular 經由 root 以 O_NONBLOCK 開啟並以 fstat 確認是一般檔案（FIFO 不會阻塞）。
func openRegular(root *os.Root, rel string) (*os.File, fs.FileInfo, error) {
	f, err := root.OpenFile(rel, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, nil, err
	}
	fi, err := f.Stat()
	if err != nil {
		f.Close()
		return nil, nil, err
	}
	if !fi.Mode().IsRegular() {
		f.Close()
		if fi.IsDir() {
			return nil, nil, ErrIsDir
		}
		return nil, nil, ErrUnsupported
	}
	return f, fi, nil
}
