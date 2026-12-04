// Package rpc 提供各服務共用的 gRPC over Unix socket 工具：監聽、連線、身分 metadata 與錯誤對應。
package rpc

import (
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/credentials/insecure"
)

// Listen 在 path 建立 Unix socket：父目錄權限 0700、socket 0600（只有服務帳號可存取）。
// 若 path 是殘留的 socket（無人監聽）會先移除；若是其他類型檔案或仍在使用中則回傳錯誤。
func Listen(path string) (net.Listener, error) {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("socket dir: %w", err)
	}
	if err := secureDir(dir); err != nil {
		return nil, err
	}
	if err := removeStale(path); err != nil {
		return nil, err
	}
	ln, err := net.Listen("unix", path)
	if err != nil {
		return nil, err
	}
	// 目錄已是 0700，chmod 前的短暫窗口其他使用者也無法進入。
	if err := os.Chmod(path, 0o600); err != nil {
		ln.Close()
		return nil, err
	}
	return ln, nil
}

// secureDir 確認 socket 目錄是本使用者擁有的真實目錄，並收緊權限為 0700。
func secureDir(dir string) error {
	fi, err := os.Lstat(dir)
	if err != nil {
		return err
	}
	if !fi.IsDir() {
		return fmt.Errorf("socket dir %s is not a directory", dir)
	}
	if st, ok := fi.Sys().(*syscall.Stat_t); ok && int(st.Uid) != os.Getuid() {
		return fmt.Errorf("socket dir %s is not owned by the current user", dir)
	}
	if fi.Mode().Perm()&0o077 != 0 {
		return os.Chmod(dir, 0o700)
	}
	return nil
}

func removeStale(path string) error {
	fi, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if fi.Mode().Type() != os.ModeSocket {
		return fmt.Errorf("%s exists and is not a socket", path)
	}
	if c, err := net.DialTimeout("unix", path, 200*time.Millisecond); err == nil {
		c.Close()
		return fmt.Errorf("%s is in use by another process", path)
	}
	return os.Remove(path)
}

// Dial 建立到 Unix socket 的 gRPC 連線（延遲連線；服務尚未啟動不會失敗）。
func Dial(path string, opts ...grpc.DialOption) (*grpc.ClientConn, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	opts = append([]grpc.DialOption{grpc.WithTransportCredentials(insecure.NewCredentials())}, opts...)
	return grpc.NewClient("unix://"+abs, opts...)
}

// DialAddr 連線到 service-manager 回報的服務位址：Unix socket 路徑（一般服務），
// 或 remote 服務的 "https://host:port"（TLS，驗證伺服器憑證）與只限本機的 "http://127.0.0.1:port"。
func DialAddr(addr string, opts ...grpc.DialOption) (*grpc.ClientConn, error) {
	switch {
	case strings.HasPrefix(addr, "https://"):
		creds := credentials.NewTLS(&tls.Config{MinVersion: tls.VersionTLS12})
		return grpc.NewClient("dns:///"+strings.TrimPrefix(addr, "https://"), append([]grpc.DialOption{grpc.WithTransportCredentials(creds)}, opts...)...)
	case strings.HasPrefix(addr, "http://"):
		hostport := strings.TrimPrefix(addr, "http://")
		host, _, err := net.SplitHostPort(hostport)
		if err != nil || (host != "127.0.0.1" && host != "::1") {
			return nil, fmt.Errorf("plaintext gRPC is only allowed to loopback, got %q", addr)
		}
		return grpc.NewClient("passthrough:///"+hostport, append([]grpc.DialOption{grpc.WithTransportCredentials(insecure.NewCredentials())}, opts...)...)
	}
	return Dial(addr, opts...)
}
