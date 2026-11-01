package svcmgr

import (
	"context"
	"errors"
	"os"
	"syscall"
	"time"
)

// Stats 是服務目前的資源使用量。
type Stats struct {
	RSSMB      float64
	CPUPercent float64
}

// Process 是驅動啟動後的服務實例。
type Process interface {
	// PID 回傳作業系統行程 ID（非行程型驅動回傳 0）。
	PID() int
	// Done 在實例結束後關閉；之後 ExitErr 才有效。
	Done() <-chan struct{}
	// ExitErr 回傳結束原因（正常結束為 nil）。
	ExitErr() error
	// Stop 先請求優雅結束，超過 grace 後強制終止；回傳時實例已結束（或已無法再控制）。
	Stop(grace time.Duration)
	// Logs 回傳最近 n 行輸出（stdout／stderr）。
	Logs(n int) []string
	// Stats 回傳資源使用量。
	Stats() (Stats, error)
}

// StartEnv 是驅動啟動服務時由 manager 提供的額外資訊。
type StartEnv struct {
	ConfigPath string // manager 自己的 -config 路徑（manifest.pass_config 為 true 時傳給服務）
}

// Driver 啟動一種執行階段的服務。服務生命週期的所有決策都在 Manager，驅動只負責「啟動並回報實例」。
type Driver interface {
	Start(ctx context.Context, m *Manifest, env StartEnv) (Process, error)
}

// ErrUnsupportedRuntime 表示對應的驅動尚未實作。
var ErrUnsupportedRuntime = errors.New("runtime driver not implemented")

// ownerUID 回傳檔案擁有者 uid。
func ownerUID(fi os.FileInfo) (int, bool) {
	if st, ok := fi.Sys().(*syscall.Stat_t); ok {
		return int(st.Uid), true
	}
	return 0, false
}
