package svcmgr

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	smv1 "webos/internal/pb/webos/servicemanager/v1"
)

// 自行持有的 lease 的預設值：TTL 必須明顯大於心跳間隔，偶爾一次心跳失敗不會讓服務被閒置停止。
const (
	HeldLeaseTTL       = 60 * time.Second
	HeldLeaseHeartbeat = 15 * time.Second
)

// LeaseHolder 對一個服務持有一個 lease：Acquire、定期心跳、service-manager 重啟而遺失 lease（NotFound）
// 時重新取得、結束時 Release。給 job-service（任務期間）與服務自己（有使用中的連線時）使用。
type LeaseHolder struct {
	Mgr     smv1.ServiceManagerServiceClient
	Service string
	LeaseID string
	Owner   string
	TTL     time.Duration // 0 表示 HeldLeaseTTL
	Every   time.Duration // 心跳間隔；0 表示 HeldLeaseHeartbeat
	Logger  *slog.Logger
}

func (h *LeaseHolder) acquire(ctx context.Context) (*smv1.AcquireResponse, error) {
	ttl := h.TTL
	if ttl <= 0 {
		ttl = HeldLeaseTTL
	}
	return h.Mgr.Acquire(ctx, &smv1.AcquireRequest{
		Service: h.Service, LeaseId: h.LeaseID, Owner: h.Owner, TtlSeconds: int32(ttl / time.Second),
	})
}

// Hold 取得 lease（並確保服務 ready），回傳服務資訊與釋放函式。釋放函式停止心跳並 Release，可重複呼叫。
// ctx 只用於取得 lease 與心跳；釋放使用獨立的逾時，取消 ctx 後呼叫釋放函式仍會送出 Release。
func (h *LeaseHolder) Hold(ctx context.Context) (*smv1.ServiceInfo, func(), error) {
	resp, err := h.acquire(ctx)
	if err != nil {
		return nil, nil, err
	}
	hbCtx, stop := context.WithCancel(context.WithoutCancel(ctx))
	done := make(chan struct{})
	go func() {
		defer close(done)
		h.heartbeat(hbCtx)
	}()
	var once sync.Once
	release := func() {
		once.Do(func() {
			stop()
			<-done
			rctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			if _, err := h.Mgr.Release(rctx, &smv1.ReleaseRequest{LeaseId: h.LeaseID}); err != nil && h.Logger != nil {
				h.Logger.Warn("release lease", "lease", h.LeaseID, "err", err)
			}
		})
	}
	return resp.GetInfo(), release, nil
}

func (h *LeaseHolder) heartbeat(ctx context.Context) {
	every := h.Every
	if every <= 0 {
		every = HeldLeaseHeartbeat
	}
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		_, err := h.Mgr.Heartbeat(ctx, &smv1.HeartbeatRequest{LeaseId: h.LeaseID})
		if status.Code(err) == codes.NotFound {
			_, err = h.acquire(ctx)
		}
		if err != nil && ctx.Err() == nil && h.Logger != nil {
			h.Logger.Warn("lease heartbeat failed", "lease", h.LeaseID, "err", err)
		}
	}
}

// UsageReporter 讓 on-demand 服務回報「使用中」：計數大於 0 時對自己持有一個 lease，歸零時釋放，
// service-manager 因此只在所有長連線（例如 pty session、Watch 串流）結束後才開始閒置倒數。
// 取得與釋放在背景進行，不阻塞呼叫端；service-manager 暫時無法連線時會重試。
type UsageReporter struct {
	h     LeaseHolder
	retry time.Duration

	mu     sync.Mutex
	n      int
	closed bool
	wake   chan struct{}
	done   chan struct{}
}

// NewUsageReporter 建立回報器；lease id 為 "self:<service>"。呼叫 Close 結束。
func NewUsageReporter(mgr smv1.ServiceManagerServiceClient, service string, logger *slog.Logger) *UsageReporter {
	u := &UsageReporter{
		h:     LeaseHolder{Mgr: mgr, Service: service, LeaseID: "self:" + service, Owner: service, Logger: logger},
		retry: 2 * time.Second,
		wake:  make(chan struct{}, 1),
		done:  make(chan struct{}),
	}
	go u.loop()
	return u
}

// Begin 標記一個使用開始；回傳的函式標記結束（可重複呼叫，只算一次）。
func (u *UsageReporter) Begin() func() {
	u.mu.Lock()
	u.n++
	u.mu.Unlock()
	u.signal()
	var once sync.Once
	return func() {
		once.Do(func() {
			u.mu.Lock()
			u.n--
			u.mu.Unlock()
			u.signal()
		})
	}
}

// Active 回傳目前使用中的數量。
func (u *UsageReporter) Active() int {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.n
}

// Close 停止回報並釋放 lease。
func (u *UsageReporter) Close() {
	u.mu.Lock()
	if u.closed {
		u.mu.Unlock()
		return
	}
	u.closed = true
	u.mu.Unlock()
	u.signal()
	<-u.done
}

func (u *UsageReporter) signal() {
	select {
	case u.wake <- struct{}{}:
	default:
	}
}

func (u *UsageReporter) loop() {
	defer close(u.done)
	var release func()
	var retry <-chan time.Time
	for {
		u.mu.Lock()
		want, closed := u.n > 0 && !u.closed, u.closed
		u.mu.Unlock()
		switch {
		case want && release == nil:
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			_, rel, err := u.h.Hold(ctx)
			cancel()
			if err != nil {
				if u.h.Logger != nil {
					u.h.Logger.Warn("report usage to service-manager", "service", u.h.Service, "err", err)
				}
				retry = time.After(u.retry)
			} else {
				release, retry = rel, nil
			}
		case !want && release != nil:
			release()
			release = nil
		}
		if closed {
			return
		}
		select {
		case <-u.wake:
		case <-retry:
		}
	}
}

// StreamInterceptor 把每個進行中的串流 RPC 都算作使用中（pty session、Watch 等長連線）。
func (u *UsageReporter) StreamInterceptor() grpc.StreamServerInterceptor {
	return func(srv any, ss grpc.ServerStream, info *grpc.StreamServerInfo, handler grpc.StreamHandler) error {
		if isHealth(info.FullMethod) {
			return handler(srv, ss)
		}
		end := u.Begin()
		defer end()
		return handler(srv, ss)
	}
}

func isHealth(method string) bool {
	const p = "/grpc.health.v1.Health/"
	return len(method) >= len(p) && method[:len(p)] == p
}
