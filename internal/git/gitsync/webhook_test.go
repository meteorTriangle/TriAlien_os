package gitsync

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"
)

func githubSig(secret string, body []byte) string {
	m := hmac.New(sha256.New, []byte(secret))
	m.Write(body)
	return "sha256=" + hex.EncodeToString(m.Sum(nil))
}

func TestVerifyWebhookVectors(t *testing.T) {
	// GitHub 文件中的範例向量。
	secret, body := []byte("It's a Secret to Everybody"), []byte("Hello, World!")
	const want = "757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17"
	if got := githubSig(string(secret), body); got != "sha256="+want {
		t.Fatalf("HMAC mismatch with the published GitHub vector: %s", got)
	}
	tests := []struct {
		name string
		h    WebhookHeaders
		body []byte
		ok   bool
	}{
		{"github ok", WebhookHeaders{GitHubSignature256: "sha256=" + want}, body, true},
		{"github uppercase hex", WebhookHeaders{GitHubSignature256: "sha256=" + strings.ToUpper(want)}, body, true},
		{"gitea ok", WebhookHeaders{GiteaSignature: want}, body, true},
		{"gitlab ok", WebhookHeaders{GitLabToken: string(secret)}, body, true},
		{"github wrong secret", WebhookHeaders{GitHubSignature256: githubSig("other", body)}, body, false},
		{"github body modified", WebhookHeaders{GitHubSignature256: "sha256=" + want}, []byte("Hello, World?"), false},
		{"github missing prefix", WebhookHeaders{GitHubSignature256: want}, body, false},
		{"github sha1 style prefix", WebhookHeaders{GitHubSignature256: "sha1=" + want}, body, false},
		{"github truncated", WebhookHeaders{GitHubSignature256: "sha256=" + want[:40]}, body, false},
		{"github odd length", WebhookHeaders{GitHubSignature256: "sha256=" + want[:63]}, body, false},
		{"github empty", WebhookHeaders{GitHubSignature256: "sha256="}, body, false},
		{"github not hex", WebhookHeaders{GitHubSignature256: "sha256=" + strings.Repeat("zz", 32)}, body, false},
		{"github too long", WebhookHeaders{GitHubSignature256: "sha256=" + want + "00"}, body, false},
		{"gitea wrong", WebhookHeaders{GiteaSignature: strings.Repeat("0", 64)}, body, false},
		{"gitea truncated", WebhookHeaders{GiteaSignature: want[:10]}, body, false},
		{"gitlab wrong", WebhookHeaders{GitLabToken: "It's a Secret to Everybod"}, body, false},
		{"gitlab longer", WebhookHeaders{GitLabToken: string(secret) + "x"}, body, false},
		{"no headers", WebhookHeaders{}, body, false},
		{"whitespace only", WebhookHeaders{GitHubSignature256: " ", GiteaSignature: " ", GitLabToken: ""}, body, false},
	}
	for _, tc := range tests {
		if got := VerifyWebhook(secret, tc.body, tc.h); got != tc.ok {
			t.Errorf("%s: got %v want %v", tc.name, got, tc.ok)
		}
	}
	if VerifyWebhook(nil, body, WebhookHeaders{GitLabToken: ""}) || VerifyWebhook(nil, body, WebhookHeaders{GitHubSignature256: githubSig("", body)}) {
		t.Error("an empty secret must never verify")
	}
}

type fakeClock struct {
	mu     sync.Mutex
	now    time.Time
	timers []*fakeTimer
}

type fakeTimer struct {
	at      time.Time
	ch      chan time.Time
	stopped bool
	fired   bool
}

func (f *fakeTimer) C() <-chan time.Time { return f.ch }
func (f *fakeTimer) Stop() bool          { w := !f.stopped && !f.fired; f.stopped = true; return w }

func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *fakeClock) NewTimer(d time.Duration) Timer {
	c.mu.Lock()
	defer c.mu.Unlock()
	t := &fakeTimer{at: c.now.Add(d), ch: make(chan time.Time, 1)}
	c.timers = append(c.timers, t)
	return t
}

func (c *fakeClock) timerCount() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(c.timers)
}

func (c *fakeClock) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
	for _, t := range c.timers {
		if !t.stopped && !t.fired && !t.at.After(c.now) {
			t.fired = true
			t.ch <- c.now
		}
	}
}

func TestRateLimiter(t *testing.T) {
	clk := &fakeClock{now: time.Unix(1_000_000, 0)}
	rl := NewRateLimiter(30, clk)
	for i := range 30 {
		if !rl.Allow("a") {
			t.Fatalf("request %d rejected within the burst", i)
		}
	}
	if rl.Allow("a") {
		t.Fatal("31st request within a minute allowed")
	}
	if !rl.Allow("b") {
		t.Fatal("limits must be per key")
	}
	clk.advance(2 * time.Second) // 30/min → 1 token per 2 s
	if !rl.Allow("a") {
		t.Fatal("no refill after 2s")
	}
	if rl.Allow("a") {
		t.Fatal("refilled more than one token")
	}
	clk.advance(2 * time.Minute)
	n := 0
	for rl.Allow("a") {
		n++
	}
	if n != 30 {
		t.Fatalf("refill capped at the burst: got %d", n)
	}
}

func TestWebhookManagerRejectionsAreIndistinguishable(t *testing.T) {
	e := newEnv(t, envOpts{})
	e.newRemote("wh")
	s, secret, err := e.m().Create(context.Background(), alice, CreateInput{Name: "wh", URL: "repos:/wh.git", Dest: "user:/work/wh", Mode: ModeTrack, IntervalSeconds: 3600, Webhook: true})
	if err != nil {
		t.Fatal(err)
	}
	plain, _, err := e.m().Create(context.Background(), alice, CreateInput{Name: "nohook", URL: "repos:/wh.git", Dest: "user:/work/nohook", Mode: ModeTrack, IntervalSeconds: 3600})
	if err != nil {
		t.Fatal(err)
	}
	body := []byte("{}")
	good := githubSig(secret, body)
	cases := map[string]error{}
	cases["unknown id"] = e.m().Webhook(context.Background(), "doesnotexist", body, WebhookHeaders{GitHubSignature256: good})
	cases["webhook disabled"] = e.m().Webhook(context.Background(), plain.ID, body, WebhookHeaders{GitHubSignature256: good})
	cases["bad signature"] = e.m().Webhook(context.Background(), s.ID, body, WebhookHeaders{GitHubSignature256: githubSig("x", body)})
	cases["no signature"] = e.m().Webhook(context.Background(), s.ID, body, WebhookHeaders{})
	cases["oversize"] = e.m().Webhook(context.Background(), s.ID, make([]byte, MaxWebhookBody+1), WebhookHeaders{GitHubSignature256: githubSig(secret, make([]byte, MaxWebhookBody+1))})
	for name, err := range cases {
		if !errors.Is(err, ErrWebhookDenied) {
			t.Errorf("%s: %v, want ErrWebhookDenied", name, err)
		}
	}
	if err := e.m().Webhook(context.Background(), s.ID, body, WebhookHeaders{GitHubSignature256: good}); err != nil {
		t.Fatalf("valid webhook: %v", err)
	}
	// 密鑰只以密文存放。
	var sealed []byte
	_ = e.m().db.QueryRow(`SELECT webhook_secret FROM syncs WHERE id = ?`, s.ID).Scan(&sealed)
	if len(sealed) == 0 || strings.Contains(string(sealed), secret) {
		t.Fatal("webhook secret stored in clear")
	}
	if strings.Contains(e.logs.String(), secret) {
		t.Fatal("webhook secret in logs")
	}
}

func TestWebhookRateLimits(t *testing.T) {
	clk := &fakeClock{now: time.Now()}
	cfg := fastConfig()
	cfg.WebhookRatePerMin = 5
	e := newEnv(t, envOpts{cfg: cfg, clock: clk, noStart: true})
	e.newRemote("rl")
	var ids [2]string
	var secrets [2]string
	for i := range ids {
		s, sec, err := e.m().Create(context.Background(), alice, CreateInput{Name: "rl", URL: "repos:/rl.git", Dest: "user:/work/rl" + string(rune('a'+i)), Mode: ModeTrack, IntervalSeconds: 3600, Webhook: true})
		if err != nil {
			t.Fatal(err)
		}
		ids[i], secrets[i] = s.ID, sec
	}
	body := []byte("{}")
	send := func(i int) error {
		return e.m().Webhook(context.Background(), ids[i], body, WebhookHeaders{GitLabToken: secrets[i]})
	}
	for i := range 5 {
		if err := send(0); err != nil {
			t.Fatalf("request %d: %v", i, err)
		}
	}
	if err := send(0); !errors.Is(err, ErrRateLimited) {
		t.Fatalf("per-sync limit: %v", err)
	}
	if err := send(1); err != nil {
		t.Fatalf("the other sync must not be affected: %v", err)
	}
	// 全域上限是 4 倍（20）：已用掉 5+1 次含被擋的第 6 次，再用錯誤簽章的請求耗盡。
	n := 0
	for ; n < 100; n++ {
		if err := e.m().Webhook(context.Background(), "unknown", body, WebhookHeaders{}); errors.Is(err, ErrRateLimited) {
			break
		}
	}
	if n < 5 || n > 20 {
		t.Fatalf("global limit kicked in after %d unauthenticated requests", n)
	}
	if err := send(1); !errors.Is(err, ErrRateLimited) {
		t.Fatalf("global limit must apply to valid requests too: %v", err)
	}
	clk.advance(time.Minute)
	if err := send(1); err != nil {
		t.Fatalf("after refill: %v", err)
	}
}
