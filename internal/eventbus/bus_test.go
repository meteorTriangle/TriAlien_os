package eventbus

import (
	"sync"
	"testing"
	"time"
)

func recv(t *testing.T, s *Subscription) Message {
	t.Helper()
	select {
	case m, ok := <-s.C():
		if !ok {
			t.Fatal("channel closed")
		}
		return m
	case <-time.After(2 * time.Second):
		t.Fatal("timeout")
	}
	return Message{}
}

func TestPublishSubscribeTopics(t *testing.T) {
	b := New()
	defer b.Close()
	exact := b.Subscribe(SubscribeOptions{Topics: []string{"fs.create"}})
	wild := b.Subscribe(SubscribeOptions{Topics: []string{"fs.*"}})
	all := b.Subscribe(SubscribeOptions{Topics: []string{"*"}})
	none := b.Subscribe(SubscribeOptions{Topics: []string{"job.*"}})

	if n := b.Publish("fs.create", 1); n != 3 {
		t.Fatalf("delivered %d, want 3", n)
	}
	if n := b.Publish("fs.delete", 2); n != 2 {
		t.Fatalf("delivered %d, want 2", n)
	}
	if m := recv(t, exact); m.Topic != "fs.create" || m.Data != 1 {
		t.Fatalf("got %+v", m)
	}
	if m := recv(t, wild); m.Data != 1 {
		t.Fatal(m)
	}
	if m := recv(t, wild); m.Data != 2 {
		t.Fatal(m)
	}
	recv(t, all)
	recv(t, all)
	select {
	case m := <-none.C():
		t.Fatalf("unexpected %+v", m)
	default:
	}
}

func TestMatch(t *testing.T) {
	cases := []struct {
		p, t string
		want bool
	}{
		{"*", "x", true}, {"a.*", "a.b", true}, {"a.*", "a.b.c", true}, {"a.*", "ab", false},
		{"a.*", "a", false}, {"a", "a", true}, {"a", "a.b", false}, {"", "", true},
	}
	for _, c := range cases {
		if got := Match(c.p, c.t); got != c.want {
			t.Errorf("Match(%q,%q)=%v", c.p, c.t, got)
		}
	}
}

func TestFilter(t *testing.T) {
	b := New()
	defer b.Close()
	s := b.Subscribe(SubscribeOptions{Topics: []string{"*"}, Filter: func(m Message) bool { return m.Data == "ok" }})
	b.Publish("x", "no")
	b.Publish("x", "ok")
	if m := recv(t, s); m.Data != "ok" {
		t.Fatal(m)
	}
}

func TestSlowSubscriberDoesNotBlockPublisher(t *testing.T) {
	b := New()
	defer b.Close()
	slow := b.Subscribe(SubscribeOptions{Topics: []string{"*"}, Buffer: 4}) // 從不讀取
	fast := b.Subscribe(SubscribeOptions{Topics: []string{"*"}, Buffer: 1024})

	const n = 1000
	done := make(chan struct{})
	go func() {
		for i := range n {
			b.Publish("t", i)
		}
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("publisher blocked by slow subscriber")
	}
	if got := slow.Dropped(); got != n-4 {
		t.Fatalf("slow dropped %d, want %d", got, n-4)
	}
	if fast.Dropped() != 0 {
		t.Fatal("fast subscriber dropped messages")
	}
	// DropNewest：保留最早的 4 筆。
	for i := range 4 {
		if m := recv(t, slow); m.Data != i {
			t.Fatalf("got %v want %d", m.Data, i)
		}
	}
}

func TestDropOldestKeepsNewest(t *testing.T) {
	b := New()
	defer b.Close()
	s := b.Subscribe(SubscribeOptions{Topics: []string{"*"}, Buffer: 3, Policy: DropOldest})
	for i := range 10 {
		b.Publish("t", i)
	}
	for _, want := range []int{7, 8, 9} {
		if m := recv(t, s); m.Data != want {
			t.Fatalf("got %v want %d", m.Data, want)
		}
	}
	if s.Dropped() != 7 {
		t.Fatalf("dropped %d", s.Dropped())
	}
}

func TestCloseSubscription(t *testing.T) {
	b := New()
	defer b.Close()
	s := b.Subscribe(SubscribeOptions{Topics: []string{"*"}})
	s.Close()
	s.Close()
	if _, ok := <-s.C(); ok {
		t.Fatal("channel not closed")
	}
	if n := b.Publish("t", 1); n != 0 {
		t.Fatal("published to closed subscription")
	}
}

func TestBusClose(t *testing.T) {
	b := New()
	s := b.Subscribe(SubscribeOptions{Topics: []string{"*"}})
	b.Close()
	b.Close()
	if _, ok := <-s.C(); ok {
		t.Fatal("channel not closed")
	}
	s.Close() // 不可 panic
	if b.Publish("t", 1) != 0 {
		t.Fatal("publish after close")
	}
	late := b.Subscribe(SubscribeOptions{Topics: []string{"*"}})
	if _, ok := <-late.C(); ok {
		t.Fatal("late subscription open")
	}
}

func TestConcurrentPublishSubscribe(t *testing.T) {
	b := New()
	defer b.Close()
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			for i := range 200 {
				b.Publish("t", i)
			}
		})
		wg.Go(func() {
			for range 50 {
				s := b.Subscribe(SubscribeOptions{Topics: []string{"*"}, Buffer: 2, Policy: DropOldest})
				b.Publish("t", 0)
				s.Close()
			}
		})
	}
	wg.Wait()
}
