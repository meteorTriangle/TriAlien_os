package svcmgr

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"
)

// RemoteDriver 管理不在本機啟動的服務（另一台機器、或由其他系統管理的行程）：不管生命週期，
// 「啟動」只是開始追蹤；ready 由 manager 的健康檢查判斷。追蹤期間定期檢查健康，連續失敗
// FailAfter 次即回報結束（manager 依重啟策略處理，重試＝重新追蹤）。「停止」只是停止追蹤。
// remote 服務不佔本機記憶體預算。
type RemoteDriver struct {
	Health    HealthChecker // nil 時用 DefaultHealth
	Every     time.Duration // 追蹤期間的健康檢查間隔（預設 5s）
	FailAfter int           // 連續失敗幾次視為離線（預設 3）
}

// Start 實作 Driver。
func (d RemoteDriver) Start(_ context.Context, m *Manifest, _ StartEnv) (Process, error) {
	if m.Runtime != RuntimeRemote {
		return nil, fmt.Errorf("%w: %s", ErrUnsupportedRuntime, m.Runtime)
	}
	if d.Health == nil {
		d.Health = DefaultHealth
	}
	if d.Every <= 0 {
		d.Every = 5 * time.Second
	}
	if d.FailAfter <= 0 {
		d.FailAfter = 3
	}
	mf := *m
	ctx, cancel := context.WithCancel(context.Background())
	p := &remoteProc{done: make(chan struct{}), ring: newRing(logRingLines), cancel: cancel}
	p.ring.add(fmt.Sprintf("tracking remote service at %s", mf.Socket))
	go p.watch(ctx, d, &mf)
	return p, nil
}

type remoteProc struct {
	done   chan struct{}
	ring   *ring
	cancel context.CancelFunc

	once    sync.Once
	exitErr error
}

func (p *remoteProc) finish(err error) {
	p.once.Do(func() {
		p.exitErr = err
		p.cancel()
		close(p.done)
	})
}

// watch 立刻檢查一次，之後每 Every 檢查。連續失敗只在服務健康過、或超過 start_timeout 之後才計算
// （啟動期間由 manager 的 start_timeout 負責）。
func (p *remoteProc) watch(ctx context.Context, d RemoteDriver, m *Manifest) {
	t := time.NewTicker(d.Every)
	defer t.Stop()
	start := time.Now()
	healthy, fails := false, 0
	for first := true; ; first = false {
		if !first {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
		}
		hctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		err := d.Health(hctx, m)
		cancel()
		switch {
		case err == nil:
			if !healthy || fails > 0 {
				p.ring.add("remote service healthy")
			}
			healthy, fails = true, 0
		case healthy || time.Since(start) > m.StartTimeout.D():
			fails++
			p.ring.add(fmt.Sprintf("health check failed (%d/%d): %v", fails, d.FailAfter, err))
			if fails >= d.FailAfter {
				p.finish(errors.New("remote service unreachable: " + err.Error()))
				return
			}
		}
	}
}

func (p *remoteProc) PID() int              { return 0 }
func (p *remoteProc) Done() <-chan struct{} { return p.done }
func (p *remoteProc) ExitErr() error        { return p.exitErr }
func (p *remoteProc) Logs(n int) []string   { return p.ring.last(n) }
func (p *remoteProc) Stats() (Stats, error) { return Stats{}, nil }

// Stop 只停止追蹤；遠端服務本身不受影響。
func (p *remoteProc) Stop(time.Duration) {
	p.ring.add("stopped tracking")
	p.finish(nil)
}
