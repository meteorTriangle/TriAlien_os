package gitsync

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"strings"
	"sync"
	"time"
)

// MaxWebhookBody 是 webhook 本文的上限（1 MiB）。
const MaxWebhookBody = 1 << 20

// WebhookHeaders 是三種供應商用來驗證的標頭（原樣，可能為空）。
type WebhookHeaders struct {
	GitHubSignature256 string // X-Hub-Signature-256: sha256=<hex>
	GiteaSignature     string // X-Gitea-Signature: <hex>
	GitLabToken        string // X-Gitlab-Token: <secret>
}

// VerifyWebhook 驗證 body 的簽章：GitHub／Gitea 為 HMAC-SHA256（本文原始位元組，常數時間比較），GitLab 為密鑰本身的常數時間比較。
// 任何一種通過即可；沒有任何標頭、簽章長度不對或不是十六進位一律失敗。
func VerifyWebhook(secret, body []byte, h WebhookHeaders) bool {
	if len(secret) == 0 {
		return false
	}
	ok := false
	mac := hmac.New(sha256.New, secret)
	mac.Write(body)
	sum := mac.Sum(nil)
	if v, found := strings.CutPrefix(strings.TrimSpace(h.GitHubSignature256), "sha256="); found {
		if got, err := hex.DecodeString(v); err == nil && hmac.Equal(got, sum) {
			ok = true
		}
	}
	if v := strings.TrimSpace(h.GiteaSignature); v != "" {
		v = strings.TrimPrefix(v, "sha256=")
		if got, err := hex.DecodeString(v); err == nil && hmac.Equal(got, sum) {
			ok = true
		}
	}
	if h.GitLabToken != "" && subtle.ConstantTimeCompare([]byte(h.GitLabToken), secret) == 1 {
		ok = true
	}
	return ok
}

// bucket 是權杖桶：容量 limit，每分鐘補滿。
type bucket struct {
	tokens float64
	last   time.Time
}

// RateLimiter 是以時鐘驅動的權杖桶限流器（每個 key 一個桶）。
type RateLimiter struct {
	mu      sync.Mutex
	perMin  float64
	burst   float64
	clock   Clock
	buckets map[string]*bucket
}

// NewRateLimiter 建立每分鐘 perMin 次的限流器，突發容量等於 perMin。
func NewRateLimiter(perMin int, clock Clock) *RateLimiter {
	if clock == nil {
		clock = realClock{}
	}
	return &RateLimiter{perMin: float64(perMin), burst: float64(perMin), clock: clock, buckets: map[string]*bucket{}}
}

// Allow 取走一個權杖；沒有時回傳 false。
func (r *RateLimiter) Allow(key string) bool {
	now := r.clock.Now()
	r.mu.Lock()
	defer r.mu.Unlock()
	b := r.buckets[key]
	if b == nil {
		if len(r.buckets) > 4096 { // 清掉已補滿的舊桶，避免無限成長
			for k, v := range r.buckets {
				if now.Sub(v.last) > 2*time.Minute {
					delete(r.buckets, k)
				}
			}
		}
		b = &bucket{tokens: r.burst, last: now}
		r.buckets[key] = b
	}
	b.tokens = min(r.burst, b.tokens+now.Sub(b.last).Minutes()*r.perMin)
	b.last = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

// webhookLimiter 組合全域與每個 sync 的限流：每個 sync 每分鐘 rate_per_min，全域為其 4 倍。
type webhookLimiter struct {
	global  *RateLimiter
	perSync *RateLimiter
}

func newWebhookLimiter(perMin int, clock Clock) *webhookLimiter {
	return &webhookLimiter{global: NewRateLimiter(perMin*4, clock), perSync: NewRateLimiter(perMin, clock)}
}

// dummySecret 讓「id 不存在」與「簽章錯誤」花費相近的時間。
var dummySecret = []byte("gitsync-dummy-webhook-secret-0123456789")

// Webhook 處理一次 webhook：先套全域限流，再（對未知 id 與未啟用者）用假密鑰驗證，最後套該 sync 的限流；
// 通過驗證才觸發一次 sync-now（replay 無害：它只是請求一次檢查）。
// id 不存在、未啟用 webhook 與簽章錯誤一律回傳 ErrWebhookDenied；超過限流回傳 ErrRateLimited。
func (m *Manager) Webhook(ctx context.Context, id string, body []byte, h WebhookHeaders) error {
	if !m.wh.global.Allow("global") {
		return ErrRateLimited
	}
	if len(body) > MaxWebhookBody {
		return ErrWebhookDenied
	}
	secret := dummySecret
	valid := false
	s, err := m.dbGet(ctx, id)
	if err == nil && s.Webhook && len(s.webhookSealed) > 0 {
		if plain, oerr := m.box.Open(s.webhookSealed, webhookAAD(s.ID)); oerr == nil {
			secret, valid = plain, true
		}
	}
	verified := VerifyWebhook(secret, body, h)
	if !valid || !verified {
		return ErrWebhookDenied
	}
	if !m.wh.perSync.Allow(id) {
		return ErrRateLimited
	}
	if s.Paused {
		return nil
	}
	m.enqueue(id, TriggerWebhook)
	return nil
}
