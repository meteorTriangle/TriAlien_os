package main

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"

	"github.com/coder/websocket"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	termv1 "webos/internal/pb/webos/term/v1"
	"webos/internal/rpc"
)

const (
	termReadLimit   = 64 << 10
	termDefaultCols = 80
	termDefaultRows = 24
)

// termControl 是客戶端送來的文字控制訊息：{"type":"resize","cols":N,"rows":N}。
// 伺服器在 shell 結束時送出 {"type":"exit","code":N,"reason":"exited|idle_timeout"}。
type termControl struct {
	Type string `json:"type"`
	Cols uint32 `json:"cols"`
	Rows uint32 `json:"rows"`
}

func queryDim(r *http.Request, key string, def uint32) uint32 {
	v, err := strconv.ParseUint(r.URL.Query().Get(key), 10, 32)
	if err != nil {
		return def
	}
	return uint32(v)
}

// handleTerm 把 WebSocket 接到 term-service：二進位幀是終端機的輸入／輸出，文字幀是 JSON 控制訊息。
// 需要 admin（Gateway 與 term-service 都會檢查）；初始大小由 ?cols=&rows= 指定。
func (g *gateway) handleTerm(w http.ResponseWriter, r *http.Request) {
	s, _ := sessionFrom(r.Context())
	size := &termv1.Size{Cols: queryDim(r, "cols", termDefaultCols), Rows: queryDim(r, "rows", termDefaultRows)}
	c, err := websocket.Accept(w, r, nil)
	if err != nil {
		g.logger.WarnContext(r.Context(), "terminal websocket rejected", "err", err)
		return
	}
	defer c.CloseNow()
	c.SetReadLimit(termReadLimit)

	base := g.hijackCtx
	if base == nil {
		base = context.Background()
	}
	ctx, cancel := context.WithCancel(base)
	defer cancel()
	cl := &wsCloser{cancel: cancel}
	go g.guardSession(ctx, s, cl)

	st, err := g.term.Session(rpc.OutgoingContext(ctx, s.principal))
	if err == nil {
		err = st.Send(&termv1.SessionRequest{Msg: &termv1.SessionRequest_Open{Open: size}})
	}
	if err != nil {
		g.logger.WarnContext(r.Context(), "terminal unavailable", "err", err)
		_ = c.Close(websocket.StatusInternalError, "terminal unavailable")
		return
	}
	g.logger.InfoContext(r.Context(), "terminal websocket opened", "user", s.principal.UserID)

	// 客戶端 → term-service。唯一呼叫 st.Send 的 goroutine（open 已在上面送出）。
	go func() {
		defer cancel() // 客戶端離開：取消串流，term-service 會結束 shell
		for {
			typ, data, err := c.Read(context.Background())
			if err != nil {
				return
			}
			var req *termv1.SessionRequest
			switch typ {
			case websocket.MessageBinary:
				req = &termv1.SessionRequest{Msg: &termv1.SessionRequest_Input{Input: data}}
			case websocket.MessageText:
				var m termControl
				if json.Unmarshal(data, &m) == nil && m.Type == "resize" {
					req = &termv1.SessionRequest{Msg: &termv1.SessionRequest_Resize{Resize: &termv1.Size{Cols: m.Cols, Rows: m.Rows}}}
				}
			}
			if req != nil {
				if err := st.Send(req); err != nil {
					return
				}
			}
		}
	}()

	for {
		resp, err := st.Recv()
		if err != nil {
			if ctx.Err() != nil {
				cl.finish(c, base)
				return
			}
			switch status.Code(err) {
			case codes.PermissionDenied:
				_ = c.Close(websocket.StatusPolicyViolation, "forbidden")
			case codes.ResourceExhausted:
				_ = c.Close(websocket.StatusTryAgainLater, "too many terminal sessions")
			default:
				g.logger.WarnContext(r.Context(), "terminal stream ended", "err", err)
				_ = c.Close(websocket.StatusInternalError, "terminal unavailable")
			}
			return
		}
		switch m := resp.GetMsg().(type) {
		case *termv1.SessionResponse_Output:
			wctx, wcancel := context.WithTimeout(ctx, wsWriteTimeout)
			err := c.Write(wctx, websocket.MessageBinary, m.Output)
			wcancel()
			if err != nil {
				return
			}
		case *termv1.SessionResponse_Exit:
			b, _ := json.Marshal(map[string]any{"type": "exit", "code": m.Exit.GetCode(), "reason": m.Exit.GetReason()})
			wctx, wcancel := context.WithTimeout(ctx, wsWriteTimeout)
			_ = c.Write(wctx, websocket.MessageText, b)
			wcancel()
			_ = c.Close(websocket.StatusNormalClosure, m.Exit.GetReason())
			return
		}
	}
}
