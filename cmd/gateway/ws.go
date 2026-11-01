package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"webos/internal/auth"
	"webos/internal/common"
	"webos/internal/eventbus"
	"webos/internal/fsservice"
	"webos/internal/jobs"
	fsv1 "webos/internal/pb/webos/fs/v1"
	jobv1 "webos/internal/pb/webos/job/v1"
	smv1 "webos/internal/pb/webos/servicemanager/v1"
	sysv1 "webos/internal/pb/webos/sys/v1"
	"webos/internal/rpc"
	"webos/internal/sysinfo"
	"webos/internal/vfs"
)

const (
	wsSendBuffer       = 256
	wsWriteTimeout     = 10 * time.Second
	wsPingEvery        = 30 * time.Second
	wsDefaultRecheck   = time.Minute
	wsRetryMin         = 500 * time.Millisecond
	wsRetryMax         = 30 * time.Second
	wsReadLimit        = 4 << 10
	wsBusBuffer        = 256
	wsStatusAuthExpire = websocket.StatusCode(4001) // 客戶端應導向登入頁
)

// wsMessage 是 /ws 推送給瀏覽器的 JSON 訊息。
type wsMessage struct {
	Type    string            `json:"type"` // fs | job | sys | service.state | git.sync
	Event   *vfs.Event        `json:"event,omitempty"`
	Job     *jobs.Job         `json:"job,omitempty"`
	Sys     *sysinfo.Snapshot `json:"sys,omitempty"`
	Service *serviceView      `json:"service,omitempty"`
	GitSync *gitSyncWSEvent   `json:"sync,omitempty"` // git.sync（gitsync.go）
}

// wsConn 是單一 /ws 連線的輸出佇列；佇列滿時丟棄新訊息（瀏覽器太慢不應拖住伺服器）。
type wsConn struct {
	out     chan []byte
	dropped atomic.Int64
}

func (c *wsConn) emit(m wsMessage) {
	b, err := json.Marshal(m)
	if err != nil {
		return
	}
	select {
	case c.out <- b:
	default:
		c.dropped.Add(1)
	}
}

// handleWS 推送使用者可見的檔案變動與任務更新。只接受同源連線（websocket.Accept 預設檢查 Origin）；
// 連線期間定期重新驗證 Session，登出、撤銷或過期後關閉。
func (g *gateway) handleWS(w http.ResponseWriter, r *http.Request) {
	s, _ := sessionFrom(r.Context())
	c, err := websocket.Accept(w, r, nil)
	if err != nil {
		g.logger.WarnContext(r.Context(), "websocket rejected", "err", err)
		return
	}
	defer c.CloseNow()
	c.SetReadLimit(wsReadLimit)

	base := g.hijackCtx
	if base == nil {
		base = context.Background()
	}
	ctx, cancel := context.WithCancel(base)
	defer cancel()
	// 此端點只推送；收到任何資料訊息即以 policy violation 關閉。CloseRead 也負責處理 ping/close 控制幀。
	// 注意：傳給 CloseRead 的 ctx 被取消會直接中斷連線（不送關閉幀），因此不能用 ctx。
	readCtx := c.CloseRead(context.Background())
	stopAfter := context.AfterFunc(readCtx, cancel)
	defer stopAfter()

	conn := &wsConn{out: make(chan []byte, wsSendBuffer)}
	defer func() {
		if n := conn.dropped.Load(); n > 0 {
			g.logger.WarnContext(r.Context(), "websocket dropped messages for slow client", "count", n)
		}
	}()
	p := s.principal
	cl := &wsCloser{cancel: cancel}
	go g.guardSession(ctx, s, cl)

	go g.wsLocalEvents(ctx, p, conn)
	g.wsGitSync(ctx, p, conn) // git.sync：自己的同步狀態（Phase 21；git-service 未連線時略過）
	go g.relay(ctx, "fs", func(ctx context.Context) (func() error, error) {
		st, err := g.fs.Watch(rpc.OutgoingContext(ctx, p), &fsv1.WatchRequest{})
		if err != nil {
			return nil, err
		}
		if _, err := st.Header(); err != nil {
			return nil, err
		}
		return func() error {
			ev, err := st.Recv()
			if err != nil {
				return err
			}
			conn.emit(wsMessage{Type: "fs", Event: &vfs.Event{Type: vfs.EventType(ev.GetType()), Path: ev.GetPath(), OldPath: ev.GetOldPath(), UserID: ev.GetUserId()}})
			return nil
		}, nil
	})
	go g.relay(ctx, "job", func(ctx context.Context) (func() error, error) {
		st, err := g.jobs.Watch(rpc.OutgoingContext(ctx, p), &jobv1.WatchRequest{})
		if err != nil {
			return nil, err
		}
		if _, err := st.Header(); err != nil {
			return nil, err
		}
		return func() error {
			resp, err := st.Recv()
			if err != nil {
				return err
			}
			j := jobs.FromProto(resp.GetJob())
			conn.emit(wsMessage{Type: "job", Job: &j})
			return nil
		}, nil
	})
	if g.svc != nil {
		go g.relay(ctx, "service", func(ctx context.Context) (func() error, error) {
			st, err := g.svc.Watch(ctx, &smv1.WatchRequest{})
			if err != nil {
				return nil, err
			}
			if _, err := st.Header(); err != nil {
				return nil, err
			}
			return func() error {
				resp, err := st.Recv()
				if err != nil {
					return err
				}
				if v, ok := visibleService(p, resp.GetInfo()); ok {
					conn.emit(wsMessage{Type: "service.state", Service: &v})
				}
				return nil
			}, nil
		})
	}
	go g.relay(ctx, "sys", func(ctx context.Context) (func() error, error) {
		st, err := g.sys.Watch(rpc.OutgoingContext(ctx, p), &sysv1.WatchRequest{})
		if err != nil {
			return nil, err
		}
		if _, err := st.Header(); err != nil {
			return nil, err
		}
		return func() error {
			resp, err := st.Recv()
			if err != nil {
				return err
			}
			snap := sysinfo.FromProto(resp.GetSnapshot())
			conn.emit(wsMessage{Type: "sys", Sys: &snap})
			return nil
		}, nil
	})

	pingT := time.NewTicker(wsPingEvery)
	defer pingT.Stop()

	for {
		select {
		case <-ctx.Done():
			cl.finish(c, base)
			return
		case b := <-conn.out:
			wctx, wcancel := context.WithTimeout(ctx, wsWriteTimeout)
			err := c.Write(wctx, websocket.MessageText, b)
			wcancel()
			if err != nil {
				return
			}
		case <-pingT.C:
			pctx, pcancel := context.WithTimeout(ctx, wsWriteTimeout)
			err := c.Ping(pctx)
			pcancel()
			if err != nil {
				return
			}
		}
	}
}

// wsCloser 記錄第一個關閉原因並取消連線的 ctx。
type wsCloser struct {
	mu     sync.Mutex
	code   websocket.StatusCode
	reason string
	cancel context.CancelFunc
}

func (w *wsCloser) close(code websocket.StatusCode, reason string) {
	w.mu.Lock()
	if w.code == 0 {
		w.code, w.reason = code, reason
	}
	w.mu.Unlock()
	w.cancel()
}

// finish 依關閉原因送出關閉幀；客戶端自行離開時不需要。
func (w *wsCloser) finish(c *websocket.Conn, base context.Context) {
	w.mu.Lock()
	code, reason := w.code, w.reason
	w.mu.Unlock()
	switch {
	case code != 0:
		_ = c.Close(code, reason)
	case base.Err() != nil:
		_ = c.Close(websocket.StatusGoingAway, "server shutting down")
	}
}

// guardSession 在連線期間定期重新驗證 Session，失效或身分變更時關閉連線。
func (g *gateway) guardSession(ctx context.Context, s session, cl *wsCloser) {
	recheck := g.wsRecheck
	if recheck <= 0 {
		recheck = wsDefaultRecheck
	}
	checkT := time.NewTicker(recheck)
	defer checkT.Stop()
	expT := time.NewTimer(time.Until(s.expires))
	defer expT.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-expT.C:
			cl.close(wsStatusAuthExpire, "session expired")
			return
		case <-checkT.C:
			np, _, err := g.auth.Validate(ctx, s.token)
			switch {
			case errors.Is(err, auth.ErrUnauthenticated):
				cl.close(wsStatusAuthExpire, "session expired")
				return
			case err != nil:
				if ctx.Err() == nil {
					g.logger.Warn("websocket session recheck", "err", err)
				}
			case !samePrincipal(np, s.principal):
				cl.close(websocket.StatusTryAgainLater, "identity changed")
				return
			}
		}
	}
}

func samePrincipal(a, b common.Principal) bool {
	if a.UserID != b.UserID || len(a.Groups) != len(b.Groups) {
		return false
	}
	for i := range a.Groups {
		if a.Groups[i] != b.Groups[i] {
			return false
		}
	}
	return true
}

// wsLocalEvents 轉送 Gateway 本身 VFS（上傳）產生的檔案事件。
func (g *gateway) wsLocalEvents(ctx context.Context, p common.Principal, conn *wsConn) {
	if g.bus == nil {
		return
	}
	sub := g.bus.Subscribe(eventbus.SubscribeOptions{
		Topics: []string{fsservice.TopicPrefix + "*"}, Buffer: wsBusBuffer, Policy: eventbus.DropOldest,
		Filter: func(m eventbus.Message) bool { ev, ok := m.Data.(vfs.Event); return ok && g.vfs.CanSee(p, ev) },
	})
	defer sub.Close()
	for {
		select {
		case <-ctx.Done():
			return
		case m, ok := <-sub.C():
			if !ok {
				return
			}
			ev := m.Data.(vfs.Event)
			conn.emit(wsMessage{Type: "fs", Event: &ev})
		}
	}
}

// relay 開啟後端串流並持續接收；串流中斷時以指數退避重試，直到 ctx 結束。
// open 必須在串流確實建立（收到標頭）後才回傳成功。
func (g *gateway) relay(ctx context.Context, name string, open func(context.Context) (func() error, error)) {
	backoff := wsRetryMin
	for ctx.Err() == nil {
		sctx, cancel := context.WithCancel(ctx)
		recv, err := open(sctx)
		if err == nil {
			backoff = wsRetryMin
			for err == nil {
				err = recv()
			}
		}
		cancel()
		if ctx.Err() != nil {
			return
		}
		g.logger.Debug("websocket upstream interrupted", "stream", name, "err", err, "retry_in", backoff)
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		backoff = min(backoff*2, wsRetryMax)
	}
}
