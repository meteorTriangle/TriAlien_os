// Package eda 實作 eda-service：以 kicad-cli 匯出（Gerber、PDF、SVG、BOM、網表、DRC、ERC）與函式庫索引（SQLite FTS5）。
// kicad-cli 只在暫存目錄中執行；專案檔案一律經 VFS 讀取，結果經 VFS 寫回（含權限檢查）。
package eda

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"time"
)

const (
	maxOutputBytes = 64 << 10
	killWaitDelay  = 5 * time.Second
)

// ErrKicadUnavailable 表示找不到 kicad-cli。
var ErrKicadUnavailable = errors.New("kicad-cli is not available")

// Runner 執行 kicad-cli。Command 可含固定參數（例如 docker 包裝腳本）。
type Runner struct {
	Command []string
	Timeout time.Duration
}

// RunError 是 kicad-cli 失敗；Output 為其輸出尾端（只在伺服器日誌使用，不回傳給客戶端）。
type RunError struct {
	Args   []string
	Err    error
	Output string
}

func (e *RunError) Error() string {
	return fmt.Sprintf("kicad-cli %s: %v", strings.Join(e.Args, " "), e.Err)
}
func (e *RunError) Unwrap() error { return e.Err }

// Run 在 dir 中執行 kicad-cli。所有路徑參數應為 dir 內的相對路徑。
func (r *Runner) Run(ctx context.Context, dir string, args ...string) (string, error) {
	if len(r.Command) == 0 {
		return "", ErrKicadUnavailable
	}
	if r.Timeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, r.Timeout)
		defer cancel()
	}
	full := append(append([]string(nil), r.Command[1:]...), args...)
	cmd := exec.CommandContext(ctx, r.Command[0], full...)
	cmd.Dir = dir
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + dir, "LANG=C.UTF-8", "TMPDIR=" + dir}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGTERM) }
	cmd.WaitDelay = killWaitDelay
	var out limitedBuffer
	cmd.Stdout, cmd.Stderr = &out, &out
	if err := cmd.Run(); err != nil {
		if errors.Is(err, exec.ErrNotFound) || errors.Is(err, os.ErrNotExist) {
			return "", ErrKicadUnavailable
		}
		if ctx.Err() != nil {
			err = ctx.Err()
		}
		return "", &RunError{Args: args, Err: err, Output: out.String()}
	}
	return out.String(), nil
}

// Version 回傳 `kicad-cli version` 的輸出（去除空白）。
func (r *Runner) Version(ctx context.Context) (string, error) {
	dir, err := os.MkdirTemp("", "kicad-version-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(dir)
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	out, err := r.Run(ctx, dir, "version")
	return strings.TrimSpace(out), err
}

// limitedBuffer 只保留最後 maxOutputBytes 位元組。
type limitedBuffer struct{ buf bytes.Buffer }

func (b *limitedBuffer) Write(p []byte) (int, error) {
	n := len(p)
	b.buf.Write(p)
	if over := b.buf.Len() - maxOutputBytes; over > 0 {
		b.buf.Next(over)
	}
	return n, nil
}

func (b *limitedBuffer) String() string { return b.buf.String() }
