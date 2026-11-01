package vfs

import (
	"context"
	"errors"
	"io/fs"
	"strconv"
	"strings"
	"syscall"
)

// 對外的錯誤類別。呼叫端以 errors.Is 判斷。
var (
	ErrInvalidPath     = errors.New("invalid path")
	ErrInvalidArgument = errors.New("invalid argument")
	ErrUnknownVolume   = errors.New("unknown volume")
	ErrPermission      = errors.New("permission denied")
	ErrEscape          = errors.New("path escapes volume")
	ErrNotFound        = errors.New("not found")
	ErrExist           = errors.New("already exists")
	ErrIsDir           = errors.New("is a directory")
	ErrNotDir          = errors.New("not a directory")
	ErrUnsupported     = errors.New("unsupported file type")
	ErrIO              = errors.New("i/o error")
)

var sentinels = []error{
	ErrInvalidPath, ErrInvalidArgument, ErrUnknownVolume, ErrPermission, ErrEscape,
	ErrNotFound, ErrExist, ErrIsDir, ErrNotDir, ErrUnsupported, ErrIO,
}

// PathError 描述一次 VFS 操作失敗。Error() 只包含虛擬路徑與錯誤類別，
// 絕不包含實體路徑；原始錯誤可由 Cause() 取得（僅供伺服器端日誌）。
type PathError struct {
	Op    string
	Path  string // 使用者提供的虛擬路徑
	Err   error  // 上方的錯誤類別之一，或 context.Canceled / DeadlineExceeded
	cause error
}

func (e *PathError) Error() string {
	return e.Op + " " + strconv.Quote(e.Path) + ": " + e.Err.Error()
}

func (e *PathError) Unwrap() error { return e.Err }

// Cause 回傳原始錯誤；可能含實體路徑，不可回傳給客戶端。
func (e *PathError) Cause() error {
	if e.cause != nil {
		return e.cause
	}
	return e.Err
}

func wrapErr(op, path string, err error) error {
	if err == nil {
		return nil
	}
	return &PathError{Op: op, Path: path, Err: classify(err), cause: err}
}

func classify(err error) error {
	for _, s := range sentinels {
		if errors.Is(err, s) {
			return s
		}
	}
	switch {
	case errors.Is(err, context.Canceled):
		return context.Canceled
	case errors.Is(err, context.DeadlineExceeded):
		return context.DeadlineExceeded
	case errors.Is(err, syscall.ELOOP), strings.Contains(err.Error(), "path escapes from parent"):
		// os.Root 拒絕離開根目錄的操作時回傳 "path escapes from parent"（未匯出的錯誤值）。
		return ErrEscape
	case errors.Is(err, fs.ErrNotExist):
		return ErrNotFound
	case errors.Is(err, fs.ErrExist), errors.Is(err, syscall.ENOTEMPTY):
		return ErrExist
	case errors.Is(err, fs.ErrPermission):
		return ErrPermission
	case errors.Is(err, syscall.ENOTDIR):
		return ErrNotDir
	case errors.Is(err, syscall.EISDIR):
		return ErrIsDir
	case errors.Is(err, syscall.ENAMETOOLONG), errors.Is(err, syscall.EINVAL):
		return ErrInvalidPath
	}
	return ErrIO
}
