// Package gitsync 實作 Phase 21 的「憑證」與「指定 repo 自動同步」（docs/GIT_API.md §3、§4、§5）：
//
//   - 憑證與作者身分：internal/git/cred（SQLite，AES-256-GCM）；
//   - 同步登錄、排程（單一 goroutine、最小堆積、無輪詢）、有界工作池、指數退避＋抖動、初次 clone、
//     以 ls-remote 偵測變動才 fetch、track／mirror 兩種模式、webhook（GitHub／Gitea／GitLab 簽章）。
//
// # 整合（cmd/git-service/main.go 的 // SYNC-WIRING: 位置）
//
//	stop, creds, ids, err := gitsync.RegisterSync(srv, gitsync.Deps{
//		DataDir: cfg.DataDir,
//		Config:  gitsync.ConfigFromCommon(cfg.Git),
//		Logger:  logger,
//		VFS:     v,      // *vfs.VFS（git-service 自己的實例）
//		Runner:  runner, // 與核心共用的 *safe.Runner（Askpass 已設定）
//	})
//	if err != nil { return err }
//	defer stop()
//	// 把 creds（git.CredentialProvider）與 ids（git.IdentityProvider）交給核心的 Server。
//
// 必須在 srv.Serve 之前呼叫（gRPC 不允許開始服務後再註冊）。它註冊 SyncService 與 CredentialService、啟動排程器，
// stop 會取消所有進行中的 git 行程（經 context）、等待工作結束並關閉資料庫。
// 事件經行程內的 eventbus（主題 "git.sync.<owner>"）送出，SubscribeEvents 串流把它交給 Gateway；
// 如果核心已有自己的 *eventbus.Bus，可放在 Deps.Bus，否則這裡自己建立。
//
// # 已知限制
//
//   - 排程執行時的 VFS 權限以「擁有者最後一次呼叫任何 sync API 時」記錄的群組重建；群組在那之後被改變時，
//     排程執行仍使用舊群組，直到擁有者下次呼叫（例如開啟 Git 應用程式）。Gateway 在刪除使用者時會呼叫 OwnerRemoved，
//     使他的 sync 暫停；VFS 權限被撤銷（目錄權限、volume 設定）則在下次執行時以 error＋暫停呈現。
package gitsync

import (
	"context"
	"errors"
	"io"
	"log/slog"

	"google.golang.org/grpc"

	"webos/internal/eventbus"
	"webos/internal/git"
	"webos/internal/git/cred"
	"webos/internal/git/safe"
	gitv1 "webos/internal/pb/webos/git/v1"
	"webos/internal/vfs"
)

// Deps 是 RegisterSync 的依賴。
type Deps struct {
	DataDir string
	Config  Config
	Logger  *slog.Logger
	VFS     *vfs.VFS
	Runner  *safe.Runner
	// Bus 可選；預設自行建立。
	Bus *eventbus.Bus

	// 以下僅供測試注入。
	Getenv func(string) string
	Clock  Clock
	Rand   func() float64
}

// system 是組裝好的子系統（測試直接使用）。
type system struct {
	Manager *Manager
	Store   *cred.Store
	Bus     *eventbus.Bus
	ownBus  bool
}

func (s *system) stop() {
	s.Manager.Stop()
	_ = s.Store.Close()
	if s.ownBus {
		s.Bus.Close()
	}
}

func newSystem(ctx context.Context, d Deps) (*system, error) {
	if d.Logger == nil {
		d.Logger = slog.New(slog.NewTextHandler(io.Discard, nil))
	}
	if d.VFS == nil || d.Runner == nil {
		return nil, errors.New("gitsync: Deps.VFS and Deps.Runner are required")
	}
	st, err := cred.Open(ctx, cred.Options{DataDir: d.DataDir, Getenv: d.Getenv, Logger: d.Logger})
	if err != nil {
		return nil, err
	}
	sys := &system{Store: st, Bus: d.Bus}
	if sys.Bus == nil {
		sys.Bus, sys.ownBus = eventbus.New(), true
	}
	m, err := NewManager(ctx, Options{DataDir: d.DataDir, Config: d.Config, VFS: d.VFS, Runner: d.Runner, Creds: st, Admin: st, Box: st.Box(),
		Logger: d.Logger, Clock: d.Clock, Rand: d.Rand})
	if err != nil {
		st.Close()
		return nil, err
	}
	bus := sys.Bus
	m.SetPublish(func(owner string, ev Event) { bus.Publish(TopicPrefix+owner, ev) })
	sys.Manager = m
	return sys, nil
}

// RegisterSync 組裝並註冊 SyncService 與 CredentialService，啟動排程器。
// 回傳 stop，以及要交給 git 核心的 CredentialProvider 與 IdentityProvider。
func RegisterSync(srv *grpc.Server, d Deps) (stop func(), creds git.CredentialProvider, ids git.IdentityProvider, err error) {
	ctx := context.Background()
	sys, err := newSystem(ctx, d)
	if err != nil {
		return nil, nil, nil, err
	}
	log := d.Logger
	if log == nil {
		log = slog.New(slog.NewTextHandler(io.Discard, nil))
	}
	if err := sys.Manager.Start(ctx); err != nil {
		sys.stop()
		return nil, nil, nil, err
	}
	gitv1.RegisterSyncServiceServer(srv, NewServer(sys.Manager, sys.Bus, log))
	gitv1.RegisterCredentialServiceServer(srv, &CredServer{st: sys.Store, log: log})
	return sys.stop, sys.Store, sys.Store, nil
}
