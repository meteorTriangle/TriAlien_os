package common

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"regexp"
)

// RequestIDHeader 是傳遞 request id 的 HTTP 標頭。
const RequestIDHeader = "X-Request-ID"

type requestIDKey struct{}

// 僅接受安全字元，避免日誌注入與過長的值。
var validRequestID = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)

// NewRequestID 產生 128-bit 隨機 request id（32 個十六進位字元）。
func NewRequestID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic("crypto/rand failed: " + err.Error())
	}
	return hex.EncodeToString(b[:])
}

// ValidRequestID 回報 id 是否可被接受為外部傳入的 request id。
func ValidRequestID(id string) bool {
	return validRequestID.MatchString(id)
}

// WithRequestID 回傳帶有 request id 的 context。
func WithRequestID(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, requestIDKey{}, id)
}

// RequestIDFromContext 取出 context 中的 request id。
func RequestIDFromContext(ctx context.Context) (string, bool) {
	id, ok := ctx.Value(requestIDKey{}).(string)
	return id, ok && id != ""
}
