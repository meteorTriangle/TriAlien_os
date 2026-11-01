package main

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"webos/internal/jobs"
)

type wsEnv struct {
	g        *gateway
	srv      *httptest.Server
	alice    *client
	bob      *client
	root     *client
	stopJobs func()
}

func newWSEnv(t *testing.T) *wsEnv {
	t.Helper()
	g := newTestGateway(t)
	if err := g.auth.CreateUser(context.Background(), "bob", "password-bob", nil); err != nil {
		t.Fatal(err)
	}
	startFSService(t, g.cfg)
	startSysService(t, g.cfg)
	stopJobs := startJobService(t, g.cfg)
	srv := httptest.NewServer(g.handler())
	t.Cleanup(srv.Close)
	e := &wsEnv{g: g, srv: srv, alice: newClient(t, srv), bob: newClient(t, srv), root: newClient(t, srv), stopJobs: stopJobs}
	e.alice.login("alice")
	e.bob.login("bob")
	e.root.login("root")
	return e
}

func wsURL(base string) string { return "ws" + strings.TrimPrefix(base, "http") + "/ws" }

// dialWS 以客戶端的 cookie 連線；origin 為空時不送 Origin 標頭。
func (c *client) dialWS(origin string) (*websocket.Conn, *http.Response, error) {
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
	conn, resp, err := websocket.Dial(ctx, wsURL(c.base), &websocket.DialOptions{HTTPHeader: h})
	if conn != nil {
		c.t.Cleanup(func() { conn.CloseNow() })
	}
	return conn, resp, err
}

func (c *client) mustWS() *wsReader {
	c.t.Helper()
	conn, _, err := c.dialWS(c.base)
	if err != nil {
		c.t.Fatal(err)
	}
	r := &wsReader{t: c.t, conn: conn, ch: make(chan wsMessage, 1024), done: make(chan struct{})}
	go func() {
		defer close(r.done)
		for {
			_, b, err := conn.Read(context.Background())
			if err != nil {
				r.err = err
				return
			}
			var m wsMessage
			if err := json.Unmarshal(b, &m); err != nil {
				r.err = err
				return
			}
			r.ch <- m
		}
	}()
	return r
}

type wsReader struct {
	t    *testing.T
	conn *websocket.Conn
	ch   chan wsMessage
	done chan struct{}
	err  error
}

// waitFor 等待符合條件的訊息，略過其他訊息。
func (r *wsReader) waitFor(d time.Duration, match func(wsMessage) bool) (wsMessage, bool) {
	timeout := time.After(d)
	for {
		select {
		case m := <-r.ch:
			if match(m) {
				return m, true
			}
		case <-timeout:
			return wsMessage{}, false
		}
	}
}

// closeStatus 等待連線關閉並回傳關閉碼。
func (r *wsReader) closeStatus(d time.Duration) websocket.StatusCode {
	r.t.Helper()
	select {
	case <-r.done:
		return websocket.CloseStatus(r.err)
	case <-time.After(d):
		r.t.Fatal("websocket not closed")
		return 0
	}
}

func fsEvent(path string) func(wsMessage) bool {
	return func(m wsMessage) bool { return m.Type == "fs" && m.Event != nil && m.Event.Path == path }
}

// awaitStreams 反覆在 shared volume 建立目錄，直到所有 readers 都收到事件，確認上游串流已建立。
func (e *wsEnv) awaitStreams(t *testing.T, rs ...*wsReader) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for i := 0; ; i++ {
		p := "shared:/probe" + strings.Repeat("x", i%5) + time.Now().Format("150405.000000000")
		expectStatus(t, e.root.do(http.MethodPost, "/api/fs/mkdir", map[string]string{"path": p}), http.StatusCreated)
		ok := true
		for _, r := range rs {
			if _, got := r.waitFor(300*time.Millisecond, fsEvent(p)); !got {
				ok = false
			}
		}
		if ok {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("websocket upstream streams not established")
		}
	}
}

func TestWSRequiresSessionAndSameOrigin(t *testing.T) {
	e := newWSEnv(t)
	anon := newClient(t, e.srv)
	if _, resp, err := anon.dialWS(""); err == nil || resp == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("anonymous: err %v resp %v", err, resp)
	}
	// 跨站 WebSocket 劫持（CSWSH）：瀏覽器會帶上 cookie 與攻擊者的 Origin
	if _, resp, err := e.alice.dialWS("http://evil.example"); err == nil || resp == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("cross origin: err %v resp %v", err, resp)
	}
	if _, _, err := e.alice.dialWS(e.srv.URL); err != nil {
		t.Fatalf("same origin: %v", err)
	}
}

func TestWSFileEventsAcrossConnections(t *testing.T) {
	e := newWSEnv(t)
	a1, a2, b := e.alice.mustWS(), e.alice.mustWS(), e.bob.mustWS()
	e.awaitStreams(t, a1, a2, b)

	// 經 fs-service 的操作：alice 的另一個連線看得到，bob 看不到 alice 的個人目錄
	expectStatus(t, e.alice.do(http.MethodPost, "/api/fs/mkdir", map[string]string{"path": "user:/private"}), http.StatusCreated)
	if _, ok := a2.waitFor(5*time.Second, fsEvent("user:/private")); !ok {
		t.Fatal("alice's second connection missed mkdir")
	}
	// 經 Gateway 本身 VFS 的上傳
	expectStatus(t, upload(e.alice, "user:/private/a.txt", []byte("x"), ""), http.StatusCreated)
	m, ok := a1.waitFor(5*time.Second, fsEvent("user:/private/a.txt"))
	if !ok || m.Event.Type != "create" || m.Event.UserID != "alice" {
		t.Fatalf("upload event = %+v", m.Event)
	}
	// shared 的變動所有讀者都看得到
	expectStatus(t, upload(e.alice, "shared:/s.txt", []byte("x"), ""), http.StatusCreated)
	if _, ok := b.waitFor(5*time.Second, fsEvent("shared:/s.txt")); !ok {
		t.Fatal("bob missed shared upload")
	}
	if m, ok := b.waitFor(300*time.Millisecond, func(m wsMessage) bool {
		return m.Type == "fs" && strings.HasPrefix(m.Event.Path, "user:/private")
	}); ok {
		t.Fatalf("bob saw alice's private event %+v", m.Event)
	}
}

func TestWSJobProgressAndCancel(t *testing.T) {
	e := newWSEnv(t)
	a, b := e.alice.mustWS(), e.bob.mustWS()
	e.awaitStreams(t, a, b)

	resp := e.alice.do(http.MethodPost, "/api/jobs", map[string]any{"type": "demo.sleep", "params": map[string]any{"seconds": 60}})
	expectStatus(t, resp, http.StatusAccepted)
	j := decode[jobs.Job](t, resp)
	isJob := func(state jobs.State, progress bool) func(wsMessage) bool {
		return func(m wsMessage) bool {
			return m.Type == "job" && m.Job.ID == j.ID && m.Job.State == state && (!progress || m.Job.Progress > 0)
		}
	}
	if _, ok := a.waitFor(10*time.Second, isJob(jobs.StateRunning, true)); !ok {
		t.Fatal("no progress update")
	}
	expectStatus(t, e.alice.do(http.MethodPost, "/api/jobs/"+j.ID+"/cancel", nil), http.StatusOK)
	if _, ok := a.waitFor(10*time.Second, isJob(jobs.StateCanceled, false)); !ok {
		t.Fatal("no canceled update")
	}
	if _, ok := b.waitFor(200*time.Millisecond, func(m wsMessage) bool { return m.Type == "job" }); ok {
		t.Fatal("bob saw alice's job")
	}
}

func TestWSClosesOnLogout(t *testing.T) {
	e := newWSEnv(t)
	e.g.wsRecheck = 50 * time.Millisecond
	a := e.alice.mustWS()
	expectStatus(t, e.alice.do(http.MethodPost, "/api/auth/logout", nil), http.StatusNoContent)
	if code := a.closeStatus(5 * time.Second); code != wsStatusAuthExpire {
		t.Fatalf("close code = %v", code)
	}
}

func TestWSClosesOnRevoke(t *testing.T) {
	e := newWSEnv(t)
	e.g.wsRecheck = 50 * time.Millisecond
	a := e.alice.mustWS()
	expectStatus(t, e.root.do(http.MethodPost, "/api/admin/users/alice/revoke", nil), http.StatusOK)
	if code := a.closeStatus(5 * time.Second); code != wsStatusAuthExpire {
		t.Fatalf("close code = %v", code)
	}
}

func TestWSRejectsClientMessages(t *testing.T) {
	e := newWSEnv(t)
	a := e.alice.mustWS()
	if err := a.conn.Write(context.Background(), websocket.MessageText, []byte("hello")); err != nil {
		t.Fatal(err)
	}
	if code := a.closeStatus(5 * time.Second); code != websocket.StatusPolicyViolation {
		t.Fatalf("close code = %v", code)
	}
}

func TestWSReconnectsUpstream(t *testing.T) {
	e := newWSEnv(t)
	a := e.alice.mustWS()
	e.awaitStreams(t, a)
	e.stopJobs()
	startJobService(t, e.g.cfg)
	deadline := time.Now().Add(15 * time.Second)
	for {
		resp := e.alice.do(http.MethodPost, "/api/jobs", map[string]any{"type": "demo.sleep", "params": map[string]any{"seconds": 0.1}})
		if resp.StatusCode == http.StatusAccepted {
			j := decode[jobs.Job](t, resp)
			if _, ok := a.waitFor(2*time.Second, func(m wsMessage) bool {
				return m.Type == "job" && m.Job.ID == j.ID && m.Job.State == jobs.StateSucceeded
			}); ok {
				return
			}
		}
		if time.Now().After(deadline) {
			t.Fatal("job stream did not reconnect")
		}
		time.Sleep(100 * time.Millisecond)
	}
}

func TestWSClosedOnShutdown(t *testing.T) {
	g := newTestGateway(t)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- g.serve(ctx, ln) }()
	srvURL := "http://" + ln.Addr().String()
	c := &client{t: t, base: srvURL, c: newClient(t, &httptest.Server{URL: srvURL}).c}
	c.login("alice")
	a := c.mustWS()
	time.Sleep(50 * time.Millisecond)
	cancel()
	if code := a.closeStatus(5 * time.Second); code != websocket.StatusGoingAway {
		t.Fatalf("close code = %v", code)
	}
	select {
	case err := <-done:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			t.Fatal(err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("serve did not return")
	}
}
