// Package registry 管理服務註冊、心跳與能力宣告。
package registry

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

var (
	ErrInvalid  = errors.New("registry: invalid service descriptor")
	ErrNotFound = errors.New("registry: service not registered")
)

// Action 是服務宣告可對檔案執行的動作（例如「開啟」）。
type Action struct {
	ID         string   `json:"id"`
	Title      string   `json:"title"`
	Extensions []string `json:"extensions,omitempty"` // 空表示套用至服務所有副檔名
}

// Service 是服務的能力宣告。
type Service struct {
	Name       string   `json:"name"`
	Version    string   `json:"version"`
	Extensions []string `json:"extensions"` // 小寫、含點，例如 ".txt"
	Actions    []Action `json:"actions"`
}

// Entry 是註冊表中的一筆資料。
type Entry struct {
	Service
	InstanceID   string    `json:"-"`
	RegisteredAt time.Time `json:"registered_at"`
	LastSeen     time.Time `json:"last_seen"`
}

// EventType 描述註冊表變動。
type EventType string

const (
	EventRegistered EventType = "registered"
	EventExpired    EventType = "expired"
	EventRemoved    EventType = "removed"
)

// Event 於註冊表變動時送給 OnChange。
type Event struct {
	Type    EventType
	Service string
}

// Options 設定註冊表。
type Options struct {
	TTL      time.Duration    // 超過此時間未心跳即視為斷線；預設 15s
	OnChange func(Event)      // 於鎖外呼叫
	Now      func() time.Time // 測試用
}

// Registry 是並行安全的服務註冊表。
type Registry struct {
	ttl      time.Duration
	onChange func(Event)
	now      func() time.Time

	mu      sync.Mutex
	entries map[string]*Entry
}

const (
	maxExtensions = 256
	maxActions    = 64
)

var (
	nameRe = regexp.MustCompile(`^[a-z][a-z0-9-]{0,63}$`)
	verRe  = regexp.MustCompile(`^[A-Za-z0-9.+_-]{1,64}$`)
	extRe  = regexp.MustCompile(`^\.[a-z0-9_+-]{1,32}$`)
	actRe  = regexp.MustCompile(`^[a-z][a-z0-9._-]{0,63}$`)
)

// New 建立註冊表。
func New(opts Options) *Registry {
	if opts.TTL <= 0 {
		opts.TTL = 15 * time.Second
	}
	if opts.Now == nil {
		opts.Now = time.Now
	}
	return &Registry{ttl: opts.TTL, onChange: opts.OnChange, now: opts.Now, entries: make(map[string]*Entry)}
}

// TTL 回傳心跳逾時。
func (r *Registry) TTL() time.Duration { return r.ttl }

// Normalize 驗證並正規化服務宣告（副檔名轉小寫、去重複、排序）。
func Normalize(s Service) (Service, error) {
	if !nameRe.MatchString(s.Name) || !verRe.MatchString(s.Version) {
		return Service{}, ErrInvalid
	}
	if len(s.Extensions) > maxExtensions || len(s.Actions) > maxActions {
		return Service{}, ErrInvalid
	}
	exts, err := normExts(s.Extensions)
	if err != nil {
		return Service{}, err
	}
	out := Service{Name: s.Name, Version: s.Version, Extensions: exts, Actions: make([]Action, 0, len(s.Actions))}
	seen := map[string]bool{}
	for _, a := range s.Actions {
		if !actRe.MatchString(a.ID) || seen[a.ID] || len(a.Title) == 0 || len(a.Title) > 128 || len(a.Extensions) > maxExtensions {
			return Service{}, ErrInvalid
		}
		seen[a.ID] = true
		ae, err := normExts(a.Extensions)
		if err != nil {
			return Service{}, err
		}
		out.Actions = append(out.Actions, Action{ID: a.ID, Title: a.Title, Extensions: ae})
	}
	return out, nil
}

func normExts(in []string) ([]string, error) {
	out := make([]string, 0, len(in))
	for _, e := range in {
		e = strings.ToLower(e)
		if !extRe.MatchString(e) {
			return nil, ErrInvalid
		}
		out = append(out, e)
	}
	slices.Sort(out)
	return slices.Compact(out), nil
}

// Register 註冊（或取代）服務，回傳此次註冊的 instance ID，心跳需帶上此 ID。
func (r *Registry) Register(s Service) (string, error) {
	s, err := Normalize(s)
	if err != nil {
		return "", err
	}
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	id := hex.EncodeToString(b[:])
	now := r.now()
	r.mu.Lock()
	r.entries[s.Name] = &Entry{Service: s, InstanceID: id, RegisteredAt: now, LastSeen: now}
	r.mu.Unlock()
	r.emit(Event{Type: EventRegistered, Service: s.Name})
	return id, nil
}

// Heartbeat 更新服務最後心跳時間。instance ID 不符（例如服務已被重新註冊或已逾時）回傳 ErrNotFound，
// 服務應重新註冊。
func (r *Registry) Heartbeat(name, instanceID string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	e, ok := r.entries[name]
	if !ok || e.InstanceID != instanceID || r.now().Sub(e.LastSeen) > r.ttl {
		return ErrNotFound
	}
	e.LastSeen = r.now()
	return nil
}

// Unregister 移除服務（instance ID 必須相符）。
func (r *Registry) Unregister(name, instanceID string) error {
	r.mu.Lock()
	e, ok := r.entries[name]
	if !ok || e.InstanceID != instanceID {
		r.mu.Unlock()
		return ErrNotFound
	}
	delete(r.entries, name)
	r.mu.Unlock()
	r.emit(Event{Type: EventRemoved, Service: name})
	return nil
}

// Get 回傳仍存活的服務。
func (r *Registry) Get(name string) (Entry, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	e, ok := r.entries[name]
	if !ok || r.now().Sub(e.LastSeen) > r.ttl {
		return Entry{}, false
	}
	return clone(e), true
}

// List 回傳所有存活服務（依名稱排序）。
func (r *Registry) List() []Entry {
	r.mu.Lock()
	defer r.mu.Unlock()
	now := r.now()
	out := make([]Entry, 0, len(r.entries))
	for _, e := range r.entries {
		if now.Sub(e.LastSeen) <= r.ttl {
			out = append(out, clone(e))
		}
	}
	slices.SortFunc(out, func(a, b Entry) int { return strings.Compare(a.Name, b.Name) })
	return out
}

// Sweep 移除逾時的服務並回傳其名稱。
func (r *Registry) Sweep() []string {
	r.mu.Lock()
	now := r.now()
	var expired []string
	for name, e := range r.entries {
		if now.Sub(e.LastSeen) > r.ttl {
			delete(r.entries, name)
			expired = append(expired, name)
		}
	}
	r.mu.Unlock()
	slices.Sort(expired)
	for _, n := range expired {
		r.emit(Event{Type: EventExpired, Service: n})
	}
	return expired
}

// Run 週期性呼叫 Sweep，直到 ctx 結束。
func (r *Registry) Run(ctx context.Context) {
	t := time.NewTicker(r.ttl / 3)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			r.Sweep()
		}
	}
}

func (r *Registry) emit(ev Event) {
	if r.onChange != nil {
		r.onChange(ev)
	}
}

func clone(e *Entry) Entry {
	c := *e
	c.Extensions = slices.Clone(e.Extensions)
	c.Actions = make([]Action, len(e.Actions))
	for i, a := range e.Actions {
		a.Extensions = slices.Clone(a.Extensions)
		c.Actions[i] = a
	}
	return c
}
