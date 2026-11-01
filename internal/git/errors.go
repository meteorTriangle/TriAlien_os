// Package git 實作 git-service 的 repo 操作（docs/GIT_API.md §1、§2）。
//
// 一切 git 呼叫都經過 internal/git/safe 的 Runner（乾淨環境、命令列硬化、repo 設定白名單）；這個套件負責
// 使用者輸入的驗證（rev、路徑、遠端、patch）、VFS 權限與路徑解析，以及把 git 的輸出轉成 API 的 JSON 結構。
package git

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"webos/internal/git/safe"
	"webos/internal/vfs"
)

// Code 是 API 錯誤碼（見 GIT_API.md §0）。
type Code string

const (
	CodeBadRequest  Code = "bad_request"
	CodeForbidden   Code = "forbidden"
	CodeNotFound    Code = "not_found"
	CodeNotARepo    Code = "not_a_repo"
	CodeUnsafeRepo  Code = "unsafe_repo"
	CodeConflict    Code = "conflict"
	CodeDirty       Code = "dirty"
	CodeTooLarge    Code = "too_large"
	CodeGitFailed   Code = "git_failed"
	CodeTimeout     Code = "timeout"
	CodeUnavailable Code = "unavailable"
	CodeInternal    Code = "internal"
)

// Error 是帶有 API 錯誤碼與 detail 的錯誤。
type Error struct {
	Code    Code
	Message string
	Detail  map[string]any
}

func (e *Error) Error() string { return string(e.Code) + ": " + e.Message }

func badRequest(format string, a ...any) *Error {
	return &Error{Code: CodeBadRequest, Message: fmt.Sprintf(format, a...)}
}

func notFound(format string, a ...any) *Error {
	return &Error{Code: CodeNotFound, Message: fmt.Sprintf(format, a...)}
}

const maxStderrDetail = 2000

// scrubber 把 git 輸出中的實體路徑換成 VFS 路徑，避免洩漏伺服器的目錄結構。
type scrubber struct{ dir, root, vpath string }

func (s scrubber) apply(text string) string {
	if s.dir != "" && s.vpath != "" {
		text = strings.ReplaceAll(text, s.dir, s.vpath)
	}
	if s.root != "" {
		text = strings.ReplaceAll(text, s.root, "")
	}
	return text
}

// mapError 把底層錯誤轉成 *Error。context 取消原樣回傳（呼叫端已離開）。
func mapError(err error, sc scrubber) error {
	if err == nil {
		return nil
	}
	var ge *Error
	if errors.As(err, &ge) {
		return ge
	}
	var ue *safe.UnsafeRepoError
	if errors.As(err, &ue) {
		return &Error{Code: CodeUnsafeRepo, Message: sc.apply(ue.Error()), Detail: map[string]any{
			"file": ue.File, "key": ue.Key, "value": ue.Value, "reason": ue.Reason,
		}}
	}
	switch {
	case errors.Is(err, safe.ErrNotRepo):
		return &Error{Code: CodeNotARepo, Message: "not a git repository"}
	case errors.Is(err, safe.ErrTimeout), errors.Is(err, context.DeadlineExceeded):
		return &Error{Code: CodeTimeout, Message: "git operation timed out"}
	case errors.Is(err, safe.ErrOutputTooLarge):
		return &Error{Code: CodeTooLarge, Message: "git output exceeds the size limit"}
	case errors.Is(err, context.Canceled):
		return err
	case errors.Is(err, vfs.ErrNotFound), errors.Is(err, vfs.ErrUnknownVolume):
		return notFound("%s", pathMessage(err))
	case errors.Is(err, vfs.ErrPermission), errors.Is(err, vfs.ErrEscape):
		return &Error{Code: CodeForbidden, Message: pathMessage(err)}
	case errors.Is(err, vfs.ErrInvalidPath), errors.Is(err, vfs.ErrInvalidArgument), errors.Is(err, vfs.ErrNotDir), errors.Is(err, vfs.ErrExist):
		return badRequest("%s", pathMessage(err))
	}
	var ee *safe.ExitError
	if errors.As(err, &ee) {
		return classifyExit(ee, sc)
	}
	return &Error{Code: CodeInternal, Message: "internal error", Detail: map[string]any{"cause": sc.apply(err.Error())}}
}

// pathMessage 只取 vfs.PathError 的訊息（只含虛擬路徑）。
func pathMessage(err error) string {
	var pe *vfs.PathError
	if errors.As(err, &pe) {
		return pe.Error()
	}
	return err.Error()
}

func classifyExit(ee *safe.ExitError, sc scrubber) *Error {
	stderr := sc.apply(ee.Stderr)
	low := strings.ToLower(stderr)
	detail := map[string]any{"stderr": truncate(strings.TrimSpace(stderr), maxStderrDetail)}
	switch {
	case strings.Contains(low, "would be overwritten") || strings.Contains(low, "please commit your changes or stash") ||
		strings.Contains(low, "your local changes") || strings.Contains(low, "untracked working tree files"):
		return &Error{Code: CodeDirty, Message: "working tree has changes that would be overwritten", Detail: detail}
	case strings.Contains(stderr, "CONFLICT") || strings.Contains(low, "automatic merge failed") || strings.Contains(low, "could not apply"):
		return &Error{Code: CodeConflict, Message: "the operation resulted in conflicts", Detail: detail}
	}
	return &Error{Code: CodeGitFailed, Message: firstLine(stderr), Detail: detail}
}

func firstLine(s string) string {
	s = strings.TrimSpace(s)
	lines := strings.Split(s, "\n")
	pick := lines[0]
	for _, l := range lines {
		if strings.HasPrefix(l, "fatal:") || strings.HasPrefix(l, "error:") {
			pick = l
			break
		}
	}
	if strings.TrimSpace(pick) == "" {
		return "git failed"
	}
	return truncate(strings.TrimSpace(pick), 300)
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	cut := n
	for cut > 0 && s[cut]&0xC0 == 0x80 {
		cut--
	}
	return s[:cut] + "…"
}
