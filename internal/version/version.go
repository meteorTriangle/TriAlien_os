// Package version 保存建置時以 -ldflags -X 注入的版本資訊。
package version

import "runtime"

// 由 Makefile 以 -ldflags "-X webos/internal/version.Version=..." 覆寫。
var (
	Version = "dev"
	Commit  = "unknown"
)

func String() string {
	return Version + " (" + Commit + ", " + runtime.GOOS + "/" + runtime.GOARCH + ")"
}
