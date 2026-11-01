package registry

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"
	"time"
)

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) Now() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
func (c *clock) Add(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

func newTest(t *testing.T) (*Registry, *clock, *[]Event) {
	t.Helper()
	c := &clock{t: time.Unix(1_000_000, 0)}
	var mu sync.Mutex
	evs := &[]Event{}
	r := New(Options{TTL: 10 * time.Second, Now: c.Now, OnChange: func(e Event) {
		mu.Lock()
		*evs = append(*evs, e)
		mu.Unlock()
	}})
	return r, c, evs
}

var editor = Service{
	Name: "text-editor", Version: "1.0.0", Extensions: []string{".TXT", ".md", ".txt"},
	Actions: []Action{{ID: "open", Title: "Open"}, {ID: "preview", Title: "Preview", Extensions: []string{".MD"}}},
}

func TestRegisterListNormalizes(t *testing.T) {
	r, _, evs := newTest(t)
	id, err := r.Register(editor)
	if err != nil || len(id) != 32 {
		t.Fatal(id, err)
	}
	l := r.List()
	if len(l) != 1 || !slices.Equal(l[0].Extensions, []string{".md", ".txt"}) || l[0].Actions[1].Extensions[0] != ".md" {
		t.Fatalf("%+v", l)
	}
	// 回傳的是副本。
	l[0].Extensions[0] = "x"
	if e, _ := r.Get("text-editor"); e.Extensions[0] != ".md" {
		t.Fatal("List returned shared slice")
	}
	if len(*evs) != 1 || (*evs)[0] != (Event{EventRegistered, "text-editor"}) {
		t.Fatal(*evs)
	}
}

func TestInvalidDescriptors(t *testing.T) {
	r, _, _ := newTest(t)
	bad := []Service{
		{Name: "", Version: "1"},
		{Name: "../x", Version: "1"},
		{Name: "Upper", Version: "1"},
		{Name: "ok", Version: ""},
		{Name: "ok", Version: "1 2"},
		{Name: "ok", Version: "1", Extensions: []string{"txt"}},
		{Name: "ok", Version: "1", Extensions: []string{".a/b"}},
		{Name: "ok", Version: "1", Extensions: []string{".<script>"}},
		{Name: "ok", Version: "1", Actions: []Action{{ID: "", Title: "x"}}},
		{Name: "ok", Version: "1", Actions: []Action{{ID: "a", Title: ""}}},
		{Name: "ok", Version: "1", Actions: []Action{{ID: "a", Title: "x"}, {ID: "a", Title: "y"}}},
		{Name: "ok", Version: "1", Actions: []Action{{ID: "a", Title: "x", Extensions: []string{"bad"}}}},
		{Name: "ok", Version: "1", Extensions: make([]string, maxExtensions+1)},
	}
	for i, s := range bad {
		if _, err := r.Register(s); !errors.Is(err, ErrInvalid) {
			t.Errorf("case %d: err=%v", i, err)
		}
	}
	if len(r.List()) != 0 {
		t.Fatal("invalid service registered")
	}
}

func TestHeartbeatAndDisconnectDetection(t *testing.T) {
	r, c, evs := newTest(t)
	id, _ := r.Register(editor)
	for range 5 {
		c.Add(8 * time.Second)
		if err := r.Heartbeat("text-editor", id); err != nil {
			t.Fatal(err)
		}
	}
	if got := r.Sweep(); len(got) != 0 {
		t.Fatal(got)
	}
	// 模擬斷線：停止心跳。
	c.Add(11 * time.Second)
	if _, ok := r.Get("text-editor"); ok {
		t.Fatal("expired service still visible")
	}
	if len(r.List()) != 0 {
		t.Fatal("expired service listed")
	}
	if err := r.Heartbeat("text-editor", id); !errors.Is(err, ErrNotFound) {
		t.Fatal("late heartbeat accepted", err)
	}
	if got := r.Sweep(); !slices.Equal(got, []string{"text-editor"}) {
		t.Fatal(got)
	}
	if (*evs)[len(*evs)-1] != (Event{EventExpired, "text-editor"}) {
		t.Fatal(*evs)
	}
	// 重新註冊可恢復。
	if _, err := r.Register(editor); err != nil {
		t.Fatal(err)
	}
	if len(r.List()) != 1 {
		t.Fatal("re-register failed")
	}
}

func TestStaleInstanceCannotHeartbeatOrUnregister(t *testing.T) {
	r, _, _ := newTest(t)
	old, _ := r.Register(editor)
	cur, _ := r.Register(editor)
	if err := r.Heartbeat("text-editor", old); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	if err := r.Unregister("text-editor", old); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	if err := r.Heartbeat("nope", cur); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	if err := r.Unregister("text-editor", cur); err != nil {
		t.Fatal(err)
	}
	if len(r.List()) != 0 {
		t.Fatal("not removed")
	}
}

func TestRunSweeps(t *testing.T) {
	expired := make(chan string, 1)
	r := New(Options{TTL: 30 * time.Millisecond, OnChange: func(e Event) {
		if e.Type == EventExpired {
			expired <- e.Service
		}
	}})
	if r.TTL() != 30*time.Millisecond {
		t.Fatal(r.TTL())
	}
	if _, err := r.Register(editor); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { r.Run(ctx); close(done) }()
	select {
	case n := <-expired:
		if n != "text-editor" {
			t.Fatal(n)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("not swept")
	}
	cancel()
	<-done
}

func TestDefaultTTLAndConcurrency(t *testing.T) {
	r := New(Options{})
	if r.TTL() != 15*time.Second {
		t.Fatal(r.TTL())
	}
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			for range 100 {
				id, err := r.Register(editor)
				if err != nil {
					t.Error(err)
					return
				}
				_ = r.Heartbeat(editor.Name, id)
				r.List()
				r.Sweep()
			}
		})
	}
	wg.Wait()
}
