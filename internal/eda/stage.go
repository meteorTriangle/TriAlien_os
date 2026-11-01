package eda

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"

	"webos/internal/common"
	"webos/internal/vfs"
)

// ErrProjectTooLarge 表示專案目錄超過暫存上限。
var ErrProjectTooLarge = errors.New("project directory is too large to stage; move the project into its own folder")

const (
	maxStageFiles = 5000
	maxStageDepth = 8
)

// Stager 把 VFS 中的專案目錄複製到暫存目錄，讓 kicad-cli 在不接觸 VFS 實體路徑的情況下執行。
type Stager struct {
	VFS      *vfs.VFS
	WorkRoot string // 暫存根目錄（0700），例如 <data_dir>/tmp/eda
	MaxBytes int64
}

// Staged 是一次暫存的結果。
type Staged struct {
	Dir      string // 暫存目錄（呼叫端負責 RemoveAll）
	InputRel string // 輸入檔在 Dir 內的相對路徑
}

// 不複製的目錄：隱藏目錄（.git、.webos-cache、.trash…）與先前的匯出結果。
func skipDir(name string) bool {
	return strings.HasPrefix(name, ".") || strings.HasSuffix(name, "-export")
}

// Stage 暫存 input（虛擬路徑）所在目錄中的所有一般檔案（遞迴，不跟隨符號連結）。
func (s *Stager) Stage(ctx context.Context, p common.Principal, input vfs.VPath) (Staged, error) {
	if err := os.MkdirAll(s.WorkRoot, 0o700); err != nil {
		return Staged{}, err
	}
	dir, err := os.MkdirTemp(s.WorkRoot, "job-")
	if err != nil {
		return Staged{}, err
	}
	st := &stageState{Stager: s, p: p, dir: dir}
	root := vfs.VPath{Volume: input.Volume, Path: path.Dir(input.Path)}
	if err := st.copyDir(ctx, root, "", 0); err != nil {
		os.RemoveAll(dir)
		return Staged{}, err
	}
	rel := path.Base(input.Path)
	if _, err := os.Lstat(filepath.Join(dir, rel)); err != nil {
		os.RemoveAll(dir)
		return Staged{}, fmt.Errorf("input file was not staged: %w", vfs.ErrNotFound)
	}
	return Staged{Dir: dir, InputRel: rel}, nil
}

type stageState struct {
	*Stager
	p     common.Principal
	dir   string
	bytes int64
	files int
}

func (s *stageState) copyDir(ctx context.Context, v vfs.VPath, rel string, depth int) error {
	if depth > maxStageDepth {
		return nil
	}
	entries, err := s.VFS.List(ctx, s.p, v.String())
	if err != nil {
		return err
	}
	for _, e := range entries {
		name := e.Name
		if !safeName(name) || e.IsSymlink {
			continue
		}
		childRel := filepath.Join(rel, name)
		if e.IsDir {
			if skipDir(name) {
				continue
			}
			if err := os.Mkdir(filepath.Join(s.dir, childRel), 0o700); err != nil {
				return err
			}
			child, err := vfs.ParsePath(e.Path)
			if err != nil {
				continue
			}
			if err := s.copyDir(ctx, child, childRel, depth+1); err != nil {
				return err
			}
			continue
		}
		if s.files++; s.files > maxStageFiles {
			return ErrProjectTooLarge
		}
		if s.bytes+e.Size > s.MaxBytes {
			return ErrProjectTooLarge
		}
		if err := s.copyFile(ctx, e.Path, filepath.Join(s.dir, childRel)); err != nil {
			return err
		}
	}
	return nil
}

func (s *stageState) copyFile(ctx context.Context, vpath, dst string) error {
	f, _, err := s.VFS.Open(ctx, s.p, vpath)
	if err != nil {
		return err
	}
	defer f.Close()
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	// 以實際讀到的位元組為準，避免來源在列出後被改大而繞過上限。
	n, err := io.Copy(out, io.LimitReader(&ctxReader{ctx, f}, s.MaxBytes-s.bytes+1))
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	s.bytes += n
	if err == nil && s.bytes > s.MaxBytes {
		err = ErrProjectTooLarge
	}
	return err
}

type ctxReader struct {
	ctx context.Context
	r   io.Reader
}

func (c *ctxReader) Read(p []byte) (int, error) {
	if err := c.ctx.Err(); err != nil {
		return 0, err
	}
	return c.r.Read(p)
}

// safeName 確認從 VFS 列出的名稱可直接作為單一路徑片段使用。
func safeName(name string) bool {
	return name != "" && name != "." && name != ".." && !strings.ContainsAny(name, "/\\\x00")
}
