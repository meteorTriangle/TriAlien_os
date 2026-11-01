package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"webos/internal/term"
)

type termConn struct {
	t    *testing.T
	conn *websocket.Conn
	mu   sync.Mutex
	out  bytes.Buffer
	ctl  chan map[string]any
	done chan struct{}
	err  error
}

func (c *client) dialTerm(query, origin string) (*termConn, *http.Response, error) {
	h := http.Header{}
	u, _ := url.Parse(c.base)
	for _, ck := range c.c.Jar.Cookies(u) {
		h.Add("Cookie", ck.Name+"="+ck.Value)
	}
	if origin != "" {
		h.Set("Origin", origin)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	conn, resp, err := websocket.Dial(ctx, wsURL(c.base)+"/term"+query, &websocket.DialOptions{HTTPHeader: h})
	if err != nil {
		return nil, resp, err
	}
	c.t.Cleanup(func() { conn.CloseNow() })
	tc := &termConn{t: c.t, conn: conn, ctl: make(chan map[string]any, 8), done: make(chan struct{})}
	go func() {
		defer close(tc.done)
		for {
			typ, b, err := conn.Read(context.Background())
			if err != nil {
				tc.err = err
				return
			}
			if typ == websocket.MessageBinary {
				tc.mu.Lock()
				tc.out.Write(b)
				tc.mu.Unlock()
				continue
			}
			var m map[string]any
			json.Unmarshal(b, &m)
			tc.ctl <- m
		}
	}()
	return tc, resp, nil
}

func (tc *termConn) send(s string) {
	tc.t.Helper()
	if err := tc.conn.Write(context.Background(), websocket.MessageBinary, []byte(s)); err != nil {
		tc.t.Fatal(err)
	}
}

func (tc *termConn) control(v any) {
	tc.t.Helper()
	b, _ := json.Marshal(v)
	if err := tc.conn.Write(context.Background(), websocket.MessageText, b); err != nil {
		tc.t.Fatal(err)
	}
}

func (tc *termConn) waitOutput(re string) []string {
	tc.t.Helper()
	rx := regexp.MustCompile(re)
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		tc.mu.Lock()
		m := rx.FindStringSubmatch(tc.out.String())
		tc.mu.Unlock()
		if m != nil {
			return m
		}
		time.Sleep(10 * time.Millisecond)
	}
	tc.t.Fatalf("output never matched %q", re)
	return nil
}

func (tc *termConn) closeStatus() websocket.StatusCode {
	tc.t.Helper()
	select {
	case <-tc.done:
		return websocket.CloseStatus(tc.err)
	case <-time.After(10 * time.Second):
		tc.t.Fatal("terminal websocket not closed")
		return 0
	}
}

func newTermEnv(t *testing.T, o term.Options) *wsEnv {
	t.Helper()
	e := newWSEnv(t)
	startTermService(t, e.g.cfg, o)
	return e
}

func TestTermAccessControl(t *testing.T) {
	e := newTermEnv(t, term.Options{})
	if _, resp, err := newClient(t, e.srv).dialTerm("", ""); err == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("anonymous: %v", err)
	}
	if _, resp, err := e.alice.dialTerm("", e.srv.URL); err == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("non-admin: %v", err)
	}
	if _, resp, err := e.root.dialTerm("", "http://evil.example"); err == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("cross origin: %v", err)
	}
}

func TestTermEchoResizeExit(t *testing.T) {
	e := newTermEnv(t, term.Options{})
	tc, _, err := e.root.dialTerm("?cols=90&rows=30", e.srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	tc.send("stty size\n")
	tc.waitOutput(`30 90`)
	tc.send("echo out-$((6*7))\n")
	tc.waitOutput(`out-42`)
	tc.control(map[string]any{"type": "resize", "cols": 120, "rows": 50})
	tc.control(map[string]any{"type": "bogus"})
	tc.conn.Write(context.Background(), websocket.MessageText, []byte("not json"))
	tc.send("stty size\n")
	tc.waitOutput(`50 120`)
	tc.send("exit 7\n")
	select {
	case m := <-tc.ctl:
		if m["type"] != "exit" || m["code"] != float64(7) || m["reason"] != term.ReasonExited {
			t.Fatalf("exit = %v", m)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("no exit message")
	}
	if code := tc.closeStatus(); code != websocket.StatusNormalClosure {
		t.Fatalf("close = %v", code)
	}
}

func TestTermIdleTimeout(t *testing.T) {
	e := newTermEnv(t, term.Options{IdleTimeout: 300 * time.Millisecond})
	tc, _, err := e.root.dialTerm("", e.srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	select {
	case m := <-tc.ctl:
		if m["reason"] != term.ReasonIdle {
			t.Fatalf("exit = %v", m)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("no idle exit")
	}
}

func TestTermClosedOnLogout(t *testing.T) {
	e := newTermEnv(t, term.Options{})
	e.g.wsRecheck = 50 * time.Millisecond
	tc, _, err := e.root.dialTerm("", e.srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	tc.send("echo ready\n")
	tc.waitOutput("ready")
	expectStatus(t, e.root.do(http.MethodPost, "/api/auth/logout", nil), http.StatusNoContent)
	if code := tc.closeStatus(); code != wsStatusAuthExpire {
		t.Fatalf("close = %v", code)
	}
}

func TestTermServiceDown(t *testing.T) {
	e := newWSEnv(t) // 未啟動 term-service
	tc, _, err := e.root.dialTerm("", e.srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	if code := tc.closeStatus(); code != websocket.StatusInternalError {
		t.Fatalf("close = %v", code)
	}
}

func TestWSSysSnapshots(t *testing.T) {
	e := newWSEnv(t)
	a := e.alice.mustWS()
	m, ok := a.waitFor(10*time.Second, func(m wsMessage) bool { return m.Type == "sys" })
	if !ok {
		t.Fatal("no sys snapshot")
	}
	s := m.Sys
	if s.Memory.Total == 0 || len(s.CPUCores) == 0 || len(s.Disks) != 1 || s.Disks[0].Name != "data" {
		t.Fatalf("snapshot = %+v", s)
	}
	b, _ := json.Marshal(s)
	if strings.Contains(string(b), e.g.cfg.DataDir) {
		t.Fatal("snapshot leaks physical path")
	}
}
