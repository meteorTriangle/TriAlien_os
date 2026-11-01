// Package auth 實作使用者、群組、密碼（argon2id）、Session 與登入節流。
// 資料存於 SQLite；Session token 只以 SHA-256 雜湊形式保存。
package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"webos/internal/common"
	"webos/internal/db"
)

var (
	ErrInvalidCredentials = errors.New("invalid username or password")
	ErrInvalidInput       = errors.New("invalid input")
	ErrUserExists         = errors.New("user already exists")
	ErrUserNotFound       = errors.New("user not found")
	ErrUnauthenticated    = errors.New("unauthenticated")
	ErrThrottled          = errors.New("too many failed attempts")
)

// ThrottledError 表示登入被節流；RetryAfter 為建議的等待時間。
type ThrottledError struct{ RetryAfter time.Duration }

func (e *ThrottledError) Error() string { return ErrThrottled.Error() }
func (e *ThrottledError) Is(target error) bool {
	return target == ErrThrottled
}

const (
	tokenBytes     = 32
	maxTokenLen    = 128
	hashingWorkers = 2 // 同時進行的 argon2 計算上限（每個約 19 MiB）
)

var migrations = []string{`
CREATE TABLE users (
	id            TEXT PRIMARY KEY COLLATE NOCASE,
	password_hash TEXT NOT NULL,
	created_at    INTEGER NOT NULL
);
CREATE TABLE user_groups (
	user_id    TEXT NOT NULL COLLATE NOCASE REFERENCES users(id) ON DELETE CASCADE,
	group_name TEXT NOT NULL,
	PRIMARY KEY (user_id, group_name)
);
CREATE TABLE sessions (
	token_hash TEXT PRIMARY KEY,
	user_id    TEXT NOT NULL COLLATE NOCASE REFERENCES users(id) ON DELETE CASCADE,
	created_at INTEGER NOT NULL,
	expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expires ON sessions(expires_at);
`}

// User 是使用者資料（不含密碼雜湊）。
type User struct {
	ID        string    `json:"id"`
	Groups    []string  `json:"groups"`
	CreatedAt time.Time `json:"created_at"`
}

// Session 是登入結果。Token 只在此時回傳一次，伺服器端只保存其雜湊。
type Session struct {
	Token     string
	Principal common.Principal
	ExpiresAt time.Time
}

// Service 提供驗證功能。可被多個 goroutine 同時使用。
type Service struct {
	db        *sql.DB
	ttl       time.Duration
	throttle  *throttle
	now       func() time.Time
	hashSem   chan struct{}
	dummyHash string
}

// Open 開啟 path 的資料庫並建立 Service。
func Open(ctx context.Context, path string, cfg common.AuthConfig) (*Service, error) {
	d, err := db.Open(ctx, path, migrations)
	if err != nil {
		return nil, err
	}
	dummy, err := hashPassword("dummy-password-for-timing")
	if err != nil {
		d.Close()
		return nil, err
	}
	s := &Service{
		db: d, ttl: cfg.SessionTTL, now: time.Now,
		hashSem: make(chan struct{}, hashingWorkers), dummyHash: dummy,
	}
	s.throttle = newThrottle(cfg.MaxFailures, cfg.LockoutBase, cfg.LockoutMax, func() time.Time { return s.now() })
	return s, nil
}

// Close 關閉資料庫。
func (s *Service) Close() error { return s.db.Close() }

func normalizeGroups(groups []string) ([]string, error) {
	if len(groups) == 0 {
		return []string{common.DefaultUserGroup}, nil
	}
	out := slices.Clone(groups)
	for _, g := range out {
		if !common.ValidUserID(g) {
			return nil, ErrInvalidInput
		}
	}
	slices.Sort(out)
	return slices.Compact(out), nil
}

// CreateUser 建立使用者。groups 為空時使用預設群組 users。
func (s *Service) CreateUser(ctx context.Context, id, password string, groups []string) error {
	if !common.ValidUserID(id) || !validPassword(password) {
		return ErrInvalidInput
	}
	groups, err := normalizeGroups(groups)
	if err != nil {
		return err
	}
	hash, err := s.hash(ctx, password)
	if err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var n int
	if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM users WHERE id = ?", id).Scan(&n); err != nil {
		return err
	}
	if n > 0 {
		return ErrUserExists
	}
	if _, err := tx.ExecContext(ctx, "INSERT INTO users (id, password_hash, created_at) VALUES (?, ?, ?)",
		id, hash, s.now().UnixMilli()); err != nil {
		return err
	}
	for _, g := range groups {
		if _, err := tx.ExecContext(ctx, "INSERT INTO user_groups (user_id, group_name) VALUES (?, ?)", id, g); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// DeleteUser 刪除使用者及其所有 Session（使用者檔案不刪除）。
func (s *Service) DeleteUser(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, "DELETE FROM users WHERE id = ?", id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrUserNotFound
	}
	return nil
}

// ListUsers 依 ID 排序列出所有使用者。
func (s *Service) ListUsers(ctx context.Context) ([]User, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT u.id, u.created_at, coalesce(group_concat(g.group_name, ','), '')
		FROM users u LEFT JOIN user_groups g ON g.user_id = u.id
		GROUP BY u.id ORDER BY u.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []User
	for rows.Next() {
		var u User
		var created int64
		var groups string
		if err := rows.Scan(&u.ID, &created, &groups); err != nil {
			return nil, err
		}
		u.CreatedAt = time.UnixMilli(created).UTC()
		u.Groups = []string{}
		if groups != "" {
			u.Groups = strings.Split(groups, ",")
			slices.Sort(u.Groups)
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// Login 驗證帳號密碼並建立 Session。ip 用於來源節流。
// 帳號不存在時仍會執行一次雜湊，避免以回應時間探測帳號。
func (s *Service) Login(ctx context.Context, id, password, ip string) (Session, error) {
	userKey := "u:" + strings.ToLower(id)
	ipKey := "ip:" + ip
	if w := max(s.throttle.wait(userKey), s.throttle.wait(ipKey)); w > 0 {
		return Session{}, &ThrottledError{RetryAfter: w}
	}

	var canonical, hash string
	err := s.db.QueryRowContext(ctx, "SELECT id, password_hash FROM users WHERE id = ?", id).Scan(&canonical, &hash)
	switch {
	case errors.Is(err, sql.ErrNoRows) || !common.ValidUserID(id):
		hash, canonical = s.dummyHash, ""
	case err != nil:
		return Session{}, err
	}
	ok := false
	if len(password) <= maxPasswordLen {
		ok, err = s.verify(ctx, password, hash)
		if err != nil && !errors.Is(err, errBadHash) {
			return Session{}, err
		}
	}
	if !ok || canonical == "" {
		s.throttle.fail(userKey)
		s.throttle.fail(ipKey)
		return Session{}, ErrInvalidCredentials
	}
	s.throttle.reset(userKey)

	token, err := newToken()
	if err != nil {
		return Session{}, err
	}
	now := s.now()
	exp := now.Add(s.ttl)
	if _, err := s.db.ExecContext(ctx,
		"INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
		hashToken(token), canonical, now.UnixMilli(), exp.UnixMilli()); err != nil {
		return Session{}, err
	}
	groups, err := s.groups(ctx, canonical)
	if err != nil {
		return Session{}, err
	}
	return Session{Token: token, Principal: common.Principal{UserID: canonical, Groups: groups}, ExpiresAt: exp.UTC()}, nil
}

// Validate 驗證 Session token，回傳對應身分與到期時間。過期的 Session 會被刪除。
func (s *Service) Validate(ctx context.Context, token string) (common.Principal, time.Time, error) {
	if token == "" || len(token) > maxTokenLen {
		return common.Principal{}, time.Time{}, ErrUnauthenticated
	}
	h := hashToken(token)
	var uid string
	var exp int64
	err := s.db.QueryRowContext(ctx, "SELECT user_id, expires_at FROM sessions WHERE token_hash = ?", h).Scan(&uid, &exp)
	if errors.Is(err, sql.ErrNoRows) {
		return common.Principal{}, time.Time{}, ErrUnauthenticated
	}
	if err != nil {
		return common.Principal{}, time.Time{}, err
	}
	expires := time.UnixMilli(exp)
	if !s.now().Before(expires) {
		_, _ = s.db.ExecContext(ctx, "DELETE FROM sessions WHERE token_hash = ?", h)
		return common.Principal{}, time.Time{}, ErrUnauthenticated
	}
	groups, err := s.groups(ctx, uid)
	if err != nil {
		return common.Principal{}, time.Time{}, err
	}
	return common.Principal{UserID: uid, Groups: groups}, expires.UTC(), nil
}

// Logout 撤銷單一 Session；token 不存在時不視為錯誤。
func (s *Service) Logout(ctx context.Context, token string) error {
	if token == "" || len(token) > maxTokenLen {
		return nil
	}
	_, err := s.db.ExecContext(ctx, "DELETE FROM sessions WHERE token_hash = ?", hashToken(token))
	return err
}

// RevokeUser 撤銷使用者的所有 Session，回傳撤銷數量。
func (s *Service) RevokeUser(ctx context.Context, id string) (int64, error) {
	res, err := s.db.ExecContext(ctx, "DELETE FROM sessions WHERE user_id = ?", id)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// PurgeExpired 刪除所有已過期的 Session，回傳刪除數量。
func (s *Service) PurgeExpired(ctx context.Context) (int64, error) {
	res, err := s.db.ExecContext(ctx, "DELETE FROM sessions WHERE expires_at <= ?", s.now().UnixMilli())
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (s *Service) groups(ctx context.Context, uid string) ([]string, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT group_name FROM user_groups WHERE user_id = ? ORDER BY group_name", uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var g string
		if err := rows.Scan(&g); err != nil {
			return nil, err
		}
		out = append(out, g)
	}
	return out, rows.Err()
}

func (s *Service) acquire(ctx context.Context) error {
	select {
	case s.hashSem <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (s *Service) hash(ctx context.Context, pw string) (string, error) {
	if err := s.acquire(ctx); err != nil {
		return "", err
	}
	defer func() { <-s.hashSem }()
	return hashPassword(pw)
}

func (s *Service) verify(ctx context.Context, pw, encoded string) (bool, error) {
	if err := s.acquire(ctx); err != nil {
		return false, err
	}
	defer func() { <-s.hashSem }()
	return verifyPassword(pw, encoded)
}

func newToken() (string, error) {
	b := make([]byte, tokenBytes)
	if _, err := rand.Read(b); err != nil {
		return "", fmt.Errorf("auth: token: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}
