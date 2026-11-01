package git

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"strings"
	"syscall"
)

// 工作目錄檔案存取：一律經 os.Root（不能逃出 repo 目錄），並拒絕路徑中的符號連結——
// 否則 `.gitignore -> .git/config` 之類的連結會讓「寫入檔案」變成改寫 repo 設定。

func checkNoSymlinks(root *os.Root, rel string) error {
	parts := strings.Split(rel, "/")
	for i := range parts {
		fi, err := root.Lstat(strings.Join(parts[:i+1], "/"))
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		if fi.Mode()&os.ModeSymlink != 0 {
			return badRequest("path traverses a symbolic link")
		}
	}
	return nil
}

// readWorktree 讀取工作目錄的一般檔案（最多 max 位元組；超過回 too_large）。
func (r *repo) readWorktree(rel string, max int64) ([]byte, error) {
	root, err := os.OpenRoot(r.dir)
	if err != nil {
		return nil, r.fail(err)
	}
	defer root.Close()
	if err := checkNoSymlinks(root, rel); err != nil {
		var ge *Error
		if errors.As(err, &ge) {
			return nil, err
		}
		return nil, r.fail(err)
	}
	f, err := root.OpenFile(rel, os.O_RDONLY|syscall.O_NOFOLLOW, 0)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, notFound("file not found")
	}
	if err != nil {
		return nil, badRequest("cannot read file")
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil || !fi.Mode().IsRegular() {
		return nil, badRequest("not a regular file")
	}
	if fi.Size() > max {
		return nil, &Error{Code: CodeTooLarge, Message: "file is too large"}
	}
	data, err := io.ReadAll(io.LimitReader(f, max+1))
	if err != nil {
		return nil, r.fail(err)
	}
	if int64(len(data)) > max {
		return nil, &Error{Code: CodeTooLarge, Message: "file is too large"}
	}
	return data, nil
}

// writeWorktree 寫入（或建立）工作目錄的一般檔案；父目錄必須已存在。
func (r *repo) writeWorktree(rel string, data []byte) error {
	root, err := os.OpenRoot(r.dir)
	if err != nil {
		return r.fail(err)
	}
	defer root.Close()
	if err := checkNoSymlinks(root, rel); err != nil {
		var ge *Error
		if errors.As(err, &ge) {
			return err
		}
		return r.fail(err)
	}
	f, err := root.OpenFile(rel, os.O_WRONLY|os.O_CREATE|os.O_TRUNC|syscall.O_NOFOLLOW, 0o640)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return notFound("parent directory not found")
		}
		return badRequest("cannot write file")
	}
	if fi, err := f.Stat(); err != nil || !fi.Mode().IsRegular() {
		f.Close()
		return badRequest("not a regular file")
	}
	if _, err := f.Write(data); err != nil {
		f.Close()
		return r.fail(err)
	}
	return r.fail(f.Close())
}
