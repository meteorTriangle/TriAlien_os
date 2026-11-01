package vfs

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"
)

// ctxReader 在每次讀取前檢查 ctx，讓長時間上傳可被取消。
type ctxReader struct {
	ctx context.Context
	r   io.Reader
}

func (c ctxReader) Read(p []byte) (int, error) {
	if err := c.ctx.Err(); err != nil {
		return 0, err
	}
	return c.r.Read(p)
}

func tempName() string {
	b := make([]byte, 12)
	_, _ = rand.Read(b)
	return tempPrefix + hex.EncodeToString(b)
}

// Write 以原子方式寫入檔案（需 write 權限）：先寫入同目錄的暫存檔並 fsync，再 rename。
// 失敗或取消時原檔不變且不留下暫存檔。父目錄必須已存在。
func (v *VFS) Write(ctx context.Context, p Principal, vpath string, r io.Reader) (FileInfo, error) {
	info, err := v.write(ctx, p, vpath, r)
	return info, wrapErr("write", vpath, err)
}

func (v *VFS) write(ctx context.Context, p Principal, vpath string, r io.Reader) (FileInfo, error) {
	t, err := v.resolve(ctx, p, vpath, accessWrite, followFinal)
	if err != nil {
		return FileInfo{}, err
	}
	defer t.close()
	if t.vp.IsRoot() {
		return FileInfo{}, ErrIsDir
	}
	if t.exists {
		fi, err := t.root.Stat(t.rel)
		if err != nil {
			return FileInfo{}, err
		}
		if fi.IsDir() {
			return FileInfo{}, ErrIsDir
		}
		if !fi.Mode().IsRegular() {
			return FileInfo{}, ErrUnsupported
		}
	}

	tmp := filepath.Join(filepath.Dir(t.rel), tempName())
	f, err := t.root.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, filePerm)
	if err != nil {
		return FileInfo{}, err
	}
	fi, err := writeAndSync(f, ctxReader{ctx, r})
	if err == nil {
		err = t.root.Rename(tmp, t.rel)
	}
	if err != nil {
		_ = t.root.Remove(tmp)
		return FileInfo{}, err
	}
	typ := EventModify
	if !t.exists {
		typ = EventCreate
	}
	v.emit(Event{Type: typ, Path: t.vp.String(), UserID: p.UserID})
	return newInfo(t.vp, fi), nil
}

// writeAndSync 寫入、設定權限、fsync 並關閉 f，回傳最終的檔案資訊。
func writeAndSync(f *os.File, r io.Reader) (fs.FileInfo, error) {
	_, err := io.Copy(f, r)
	if err == nil {
		err = f.Chmod(filePerm)
	}
	if err == nil {
		err = f.Sync()
	}
	var fi fs.FileInfo
	if err == nil {
		fi, err = f.Stat()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	return fi, err
}

// Mkdir 建立單層目錄（需 write 權限）。父目錄必須已存在。
func (v *VFS) Mkdir(ctx context.Context, p Principal, vpath string) (FileInfo, error) {
	info, err := v.mkdir(ctx, p, vpath)
	return info, wrapErr("mkdir", vpath, err)
}

func (v *VFS) mkdir(ctx context.Context, p Principal, vpath string) (FileInfo, error) {
	t, err := v.resolve(ctx, p, vpath, accessWrite, noFollowFinal)
	if err != nil {
		return FileInfo{}, err
	}
	defer t.close()
	if t.exists {
		return FileInfo{}, ErrExist
	}
	if err := t.root.Mkdir(t.rel, dirPerm); err != nil {
		return FileInfo{}, err
	}
	fi, err := t.root.Lstat(t.rel)
	if err != nil {
		return FileInfo{}, err
	}
	v.emit(Event{Type: EventCreate, Path: t.vp.String(), UserID: p.UserID})
	return newInfo(t.vp, fi), nil
}

// Move 搬移或重新命名（來源與目的地皆需 write 權限）。不覆寫既有目的地。
// 符號連結本身被搬移，不跟隨。跨裝置時退回「複製後刪除」。
func (v *VFS) Move(ctx context.Context, p Principal, src, dst string) error {
	return wrapErr("move", src, v.move(ctx, p, src, dst))
}

func (v *VFS) move(ctx context.Context, p Principal, srcPath, dstPath string) error {
	src, dst, err := v.resolvePair(ctx, p, srcPath, dstPath, accessWrite, noFollowFinal)
	if err != nil {
		return err
	}
	defer src.close()
	defer dst.close()
	if src.vol.cfg.Trash && src.vp.Path == "/"+trashDirName {
		return ErrInvalidArgument
	}

	unlock := v.lockPaths(src.phys, dst.phys)
	if err := ensureAbsent(dst); err != nil {
		unlock()
		return err
	}
	err = renameAt(src.root, src.rel, dst.root, dst.rel)
	unlock()
	if errors.Is(err, syscall.EXDEV) {
		fi, lerr := src.root.Lstat(src.rel)
		if lerr != nil {
			return lerr
		}
		if fi.Mode()&fs.ModeSymlink != 0 {
			return ErrUnsupported
		}
		if err = v.copyCommit(ctx, src, dst); err == nil {
			err = src.root.RemoveAll(src.rel)
		}
	}
	if err != nil {
		return err
	}
	v.emit(Event{Type: EventMove, Path: dst.vp.String(), OldPath: src.vp.String(), UserID: p.UserID})
	return nil
}

// renameAt 以「父目錄 fd + 單一名稱」呼叫 renameat(2)；父目錄經由 os.Root 開啟，
// 因此可在兩個不同的 Root 之間搬移而不會被符號連結導出圍欄。
func renameAt(srcRoot *os.Root, srcRel string, dstRoot *os.Root, dstRel string) error {
	sd, err := srcRoot.Open(filepath.Dir(srcRel))
	if err != nil {
		return err
	}
	defer sd.Close()
	dd, err := dstRoot.Open(filepath.Dir(dstRel))
	if err != nil {
		return err
	}
	defer dd.Close()
	return syscall.Renameat(int(sd.Fd()), filepath.Base(srcRel), int(dd.Fd()), filepath.Base(dstRel))
}

// ensureAbsent 在鎖內重新確認目的地不存在。
func ensureAbsent(dst *target) error {
	_, err := dst.root.Lstat(dst.rel)
	switch {
	case err == nil:
		return ErrExist
	case errors.Is(err, fs.ErrNotExist):
		return nil
	default:
		return err
	}
}

// Copy 複製檔案或目錄樹（來源需 read、目的地需 write 權限）。不覆寫既有目的地。
// 頂層的 volume 內符號連結會被跟隨；目錄樹中的符號連結與特殊檔案會被略過。
// 先完整複製到暫存名稱再 rename，失敗或取消時不留下任何東西。
func (v *VFS) Copy(ctx context.Context, p Principal, src, dst string) error {
	return wrapErr("copy", src, v.copy(ctx, p, src, dst))
}

func (v *VFS) copy(ctx context.Context, p Principal, srcPath, dstPath string) error {
	src, dst, err := v.resolvePair(ctx, p, srcPath, dstPath, accessRead, followFinal)
	if err != nil {
		return err
	}
	defer src.close()
	defer dst.close()
	if err := v.copyCommit(ctx, src, dst); err != nil {
		return err
	}
	v.emit(Event{Type: EventCreate, Path: dst.vp.String(), UserID: p.UserID})
	return nil
}

// resolvePair 解析來源與目的地並做共同的檢查。
func (v *VFS) resolvePair(ctx context.Context, p Principal, srcPath, dstPath string, srcNeed access, srcMode resolveMode) (*target, *target, error) {
	src, err := v.resolve(ctx, p, srcPath, srcNeed, srcMode)
	if err != nil {
		return nil, nil, err
	}
	dst, err := v.resolve(ctx, p, dstPath, accessWrite, noFollowFinal)
	if err != nil {
		src.close()
		return nil, nil, err
	}
	fail := func(e error) (*target, *target, error) {
		src.close()
		dst.close()
		return nil, nil, e
	}
	switch {
	case src.vp.IsRoot():
		return fail(ErrInvalidArgument)
	case !src.exists:
		return fail(ErrNotFound)
	case dst.exists:
		return fail(ErrExist)
	case within(src.phys, dst.phys):
		return fail(ErrInvalidArgument) // 搬/複製進自己的子目錄
	}
	return src, dst, nil
}

// copyCommit 把 src 複製到 dst 父目錄中的暫存名稱，完成後在鎖內確認 dst 不存在再 rename。
func (v *VFS) copyCommit(ctx context.Context, src, dst *target) error {
	fi, err := src.root.Stat(src.rel)
	if err != nil {
		return err
	}
	if !fi.IsDir() && !fi.Mode().IsRegular() {
		return ErrUnsupported
	}
	tmp := filepath.Join(filepath.Dir(dst.rel), tempName())
	if err := copyTree(ctx, src.root, src.rel, dst.root, tmp, fi.IsDir()); err != nil {
		_ = dst.root.RemoveAll(tmp)
		return err
	}
	unlock := v.lockPaths(dst.phys)
	defer unlock()
	err = ensureAbsent(dst)
	if err == nil {
		err = dst.root.Rename(tmp, dst.rel)
	}
	if err != nil {
		_ = dst.root.RemoveAll(tmp)
	}
	return err
}

func copyTree(ctx context.Context, sr *os.Root, srel string, dr *os.Root, drel string, isDir bool) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if !isDir {
		return copyFile(ctx, sr, srel, dr, drel)
	}
	if err := dr.Mkdir(drel, dirPerm); err != nil {
		return err
	}
	names, err := readDirNames(sr, srel)
	if err != nil {
		return err
	}
	for _, name := range names {
		if validateName(name) != nil {
			continue
		}
		s := filepath.Join(srel, name)
		fi, err := sr.Lstat(s)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		if !fi.IsDir() && !fi.Mode().IsRegular() {
			continue // 符號連結與特殊檔案不複製
		}
		if err := copyTree(ctx, sr, s, dr, filepath.Join(drel, name), fi.IsDir()); err != nil {
			return err
		}
	}
	return nil
}

func copyFile(ctx context.Context, sr *os.Root, srel string, dr *os.Root, drel string) error {
	in, _, err := openRegular(sr, srel)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := dr.OpenFile(drel, os.O_WRONLY|os.O_CREATE|os.O_EXCL, filePerm)
	if err != nil {
		return err
	}
	_, err = writeAndSync(out, ctxReader{ctx, in})
	return err
}

// Delete 刪除檔案或目錄（需 write 權限）。volume 啟用回收桶時移到 /.trash；
// 回收桶內的項目（或回收桶本身）則永久刪除。符號連結只刪除連結本身。
func (v *VFS) Delete(ctx context.Context, p Principal, vpath string) error {
	return wrapErr("delete", vpath, v.delete(ctx, p, vpath))
}

func (v *VFS) delete(ctx context.Context, p Principal, vpath string) error {
	t, err := v.resolve(ctx, p, vpath, accessWrite, noFollowFinal)
	if err != nil {
		return err
	}
	defer t.close()
	if t.vp.IsRoot() {
		return ErrInvalidArgument
	}
	if !t.exists {
		return ErrNotFound
	}
	trashRoot := "/" + trashDirName
	inTrash := t.vp.Path == trashRoot || strings.HasPrefix(t.vp.Path, trashRoot+"/")
	if t.vol.cfg.Trash && !inTrash {
		err = moveToTrash(t)
	} else {
		err = t.root.RemoveAll(t.rel)
	}
	if err != nil {
		return err
	}
	v.emit(Event{Type: EventDelete, Path: t.vp.String(), UserID: p.UserID})
	return nil
}

// moveToTrash 將項目移到 volume 根目錄的 .trash，名稱加上時間戳記與亂數避免衝突。
// .trash 若不是真正的目錄（例如被換成符號連結）則拒絕。
func moveToTrash(t *target) error {
	fi, err := t.root.Lstat(trashDirName)
	if errors.Is(err, fs.ErrNotExist) {
		if err := t.root.Mkdir(trashDirName, dirPerm); err != nil && !errors.Is(err, fs.ErrExist) {
			return err
		}
		fi, err = t.root.Lstat(trashDirName)
	}
	if err != nil {
		return err
	}
	if !fi.IsDir() {
		return ErrEscape
	}
	b := make([]byte, 4)
	_, _ = rand.Read(b)
	suffix := "." + time.Now().UTC().Format("20060102T150405") + "-" + hex.EncodeToString(b)
	name := truncateName(path.Base(t.vp.Path), maxNameLen-len(suffix)) + suffix
	return t.root.Rename(t.rel, filepath.Join(trashDirName, name))
}

// truncateName 將 s 截斷到最多 n 位元組，且不切斷 UTF-8 字元。
func truncateName(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n]
}
