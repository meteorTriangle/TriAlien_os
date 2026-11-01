// Package eventbus 是行程內的發布/訂閱匯流排。
// 發布者永不阻塞：每個訂閱者有自己的緩衝區，滿了就依丟棄策略處理並計數。
package eventbus

import (
	"strings"
	"sync"
	"sync/atomic"
)

// Message 是匯流排上傳遞的訊息。
type Message struct {
	Topic string
	Data  any
}

// Policy 決定訂閱者緩衝區滿時的行為。
type Policy int

const (
	// DropNewest 丟棄新到的訊息（保留舊的）。
	DropNewest Policy = iota
	// DropOldest 丟棄緩衝區中最舊的訊息以放入新訊息。
	DropOldest
)

// DefaultBuffer 是未指定時的訂閱緩衝大小。
const DefaultBuffer = 64

// Bus 是事件匯流排；零值不可用，請用 New。
type Bus struct {
	mu     sync.RWMutex
	subs   map[*Subscription]struct{}
	closed bool
}

// New 建立匯流排。
func New() *Bus {
	return &Bus{subs: make(map[*Subscription]struct{})}
}

// SubscribeOptions 設定訂閱。
type SubscribeOptions struct {
	// Topics 為訂閱的主題；"a.b" 精確比對，"a.*" 比對 "a." 開頭的主題，"*" 比對全部。
	Topics []string
	Buffer int
	Policy Policy
	// Filter 可進一步過濾訊息（例如權限）；於發布者的 goroutine 執行，必須快速且不可阻塞。
	Filter func(Message) bool
}

// Subscription 是一個訂閱。
type Subscription struct {
	bus     *Bus
	topics  []string
	policy  Policy
	filter  func(Message) bool
	ch      chan Message
	dropped atomic.Uint64
	closed  bool // 受 bus.mu 保護
}

// Subscribe 建立訂閱。匯流排已關閉時回傳的訂閱通道會立即關閉。
func (b *Bus) Subscribe(opts SubscribeOptions) *Subscription {
	if opts.Buffer <= 0 {
		opts.Buffer = DefaultBuffer
	}
	s := &Subscription{
		bus:    b,
		topics: append([]string(nil), opts.Topics...),
		policy: opts.Policy,
		filter: opts.Filter,
		ch:     make(chan Message, opts.Buffer),
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.closed {
		s.closed = true
		close(s.ch)
		return s
	}
	b.subs[s] = struct{}{}
	return s
}

// C 回傳接收通道；訂閱或匯流排關閉時通道會被關閉。
func (s *Subscription) C() <-chan Message { return s.ch }

// Dropped 回傳因緩衝區滿而丟棄的訊息數。
func (s *Subscription) Dropped() uint64 { return s.dropped.Load() }

// Close 取消訂閱；可重複呼叫。
func (s *Subscription) Close() {
	s.bus.mu.Lock()
	defer s.bus.mu.Unlock()
	if s.closed {
		return
	}
	s.closed = true
	delete(s.bus.subs, s)
	close(s.ch)
}

// Publish 發布訊息，回傳成功放入緩衝區的訂閱者數量。永不阻塞。
func (b *Bus) Publish(topic string, data any) int {
	msg := Message{Topic: topic, Data: data}
	b.mu.RLock()
	defer b.mu.RUnlock()
	if b.closed {
		return 0
	}
	n := 0
	for s := range b.subs {
		if !s.matches(topic) || (s.filter != nil && !s.filter(msg)) {
			continue
		}
		if s.offer(msg) {
			n++
		}
	}
	return n
}

// Close 關閉匯流排與所有訂閱。
func (b *Bus) Close() {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.closed {
		return
	}
	b.closed = true
	for s := range b.subs {
		s.closed = true
		close(s.ch)
	}
	b.subs = nil
}

func (s *Subscription) offer(msg Message) bool {
	select {
	case s.ch <- msg:
		return true
	default:
	}
	if s.policy == DropOldest {
		// 多個發布者並行時可能互相搶位；最多嘗試幾次後放棄，確保不阻塞。
		for range 4 {
			select {
			case <-s.ch:
				s.dropped.Add(1)
			default:
			}
			select {
			case s.ch <- msg:
				return true
			default:
			}
		}
	}
	s.dropped.Add(1)
	return false
}

func (s *Subscription) matches(topic string) bool {
	for _, t := range s.topics {
		if Match(t, topic) {
			return true
		}
	}
	return false
}

// Match 回報主題樣式 pattern 是否比對 topic。
func Match(pattern, topic string) bool {
	switch {
	case pattern == "*":
		return true
	case strings.HasSuffix(pattern, ".*"):
		return strings.HasPrefix(topic, pattern[:len(pattern)-1])
	default:
		return pattern == topic
	}
}
