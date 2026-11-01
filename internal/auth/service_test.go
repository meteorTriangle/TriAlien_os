package auth

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"webos/internal/common"
)

var bg = context.Background()

func testConfig() common.AuthConfig {
	return common.AuthConfig{SessionTTL: time.Hour, MaxFailures: 3, LockoutBase: time.Second, LockoutMax: time.Minute}
}

func newService(t *testing.T) (*Service, *fakeClock) {
	t.Helper()
	s, err := Open(bg, filepath.Join(t.TempDir(), "auth.db"), testConfig())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	c := newFakeClock()
	s.now = c.now
	return s, c
}

func mustCreate(t *testing.T, s *Service, id, pw string, groups ...string) {
	t.Helper()
	if err := s.CreateUser(bg, id, pw, groups); err != nil {
		t.Fatalf("create %s: %v", id, err)
	}
}

func TestCreateAndListUsers(t *testing.T) {
	s, _ := newService(t)
	mustCreate(t, s, "alice", "password-a")
	mustCreate(t, s, "Bob", "password-b", "admin", "users", "admin")

	users, err := s.ListUsers(bg)
	if err != nil {
		t.Fatal(err)
	}
	if len(users) != 2 || users[0].ID != "alice" || !slices.Equal(users[0].Groups, []string{"users"}) ||
		users[1].ID != "Bob" || !slices.Equal(users[1].Groups, []string{"admin", "users"}) {
		t.Fatalf("users = %+v", users)
	}

	cases := []struct {
		id, pw string
		groups []string
		want   error
	}{
		{"alice", "password-x", nil, ErrUserExists},
		{"ALICE", "password-x", nil, ErrUserExists}, // 不分大小寫
		{"../x", "password-x", nil, ErrInvalidInput},
		{"", "password-x", nil, ErrInvalidInput},
		{"carol", "short", nil, ErrInvalidInput},
		{"carol", "password-x", []string{"bad group"}, ErrInvalidInput},
	}
	for _, c := range cases {
		if err := s.CreateUser(bg, c.id, c.pw, c.groups); !errors.Is(err, c.want) {
			t.Errorf("CreateUser(%q) = %v, want %v", c.id, err, c.want)
		}
	}
}

func TestLoginValidateLogout(t *testing.T) {
	s, _ := newService(t)
	mustCreate(t, s, "alice", "password-a", "users", "admin")

	sess, err := s.Login(bg, "ALICE", "password-a", "1.2.3.4")
	if err != nil {
		t.Fatal(err)
	}
	if len(sess.Token) < 40 || sess.Principal.UserID != "alice" || !sess.Principal.IsAdmin() {
		t.Fatalf("session = %+v", sess)
	}
	p, exp, err := s.Validate(bg, sess.Token)
	if err != nil || p.UserID != "alice" || !exp.Equal(sess.ExpiresAt) {
		t.Fatalf("validate = %+v %v %v", p, exp, err)
	}
	// 資料庫只保存雜湊。
	var stored string
	if err := s.db.QueryRow("SELECT token_hash FROM sessions").Scan(&stored); err != nil || stored == sess.Token || strings.Contains(stored, sess.Token) {
		t.Fatalf("token stored in plain text: %q", stored)
	}

	if err := s.Logout(bg, sess.Token); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Validate(bg, sess.Token); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("after logout: %v", err)
	}
	if err := s.Logout(bg, sess.Token); err != nil {
		t.Fatal("second logout should be no-op")
	}
	if err := s.Logout(bg, ""); err != nil {
		t.Fatal(err)
	}
}

func TestLoginFailures(t *testing.T) {
	s, _ := newService(t)
	mustCreate(t, s, "alice", "password-a")
	cases := []struct{ id, pw string }{
		{"alice", "wrong-pass"},
		{"nobody", "password-a"},
		{"../etc", "password-a"},
		{"alice", strings.Repeat("x", maxPasswordLen+1)},
	}
	for i, c := range cases {
		_, err := s.Login(bg, c.id, c.pw, "10.0.0."+string(rune('1'+i)))
		if !errors.Is(err, ErrInvalidCredentials) {
			t.Errorf("Login(%q) = %v", c.id, err)
		}
	}
}

func TestValidateRejectsBadTokens(t *testing.T) {
	s, _ := newService(t)
	for _, tok := range []string{"", "nope", strings.Repeat("a", 200), "' OR 1=1 --"} {
		if _, _, err := s.Validate(bg, tok); !errors.Is(err, ErrUnauthenticated) {
			t.Errorf("Validate(%q) = %v", tok, err)
		}
	}
}

func TestSessionExpiry(t *testing.T) {
	s, c := newService(t)
	mustCreate(t, s, "alice", "password-a")
	sess, err := s.Login(bg, "alice", "password-a", "ip")
	if err != nil {
		t.Fatal(err)
	}
	other, _ := s.Login(bg, "alice", "password-a", "ip")
	c.advance(time.Hour - time.Second)
	if _, _, err := s.Validate(bg, sess.Token); err != nil {
		t.Fatalf("expired too early: %v", err)
	}
	c.advance(time.Second)
	if _, _, err := s.Validate(bg, sess.Token); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("not expired: %v", err)
	}
	if n, err := s.PurgeExpired(bg); err != nil || n != 1 { // sess 已在 Validate 時刪除
		t.Fatalf("purge = %d, %v", n, err)
	}
	if _, _, err := s.Validate(bg, other.Token); !errors.Is(err, ErrUnauthenticated) {
		t.Fatal("purged session still valid")
	}
}

func TestRevokeAndDeleteUser(t *testing.T) {
	s, _ := newService(t)
	mustCreate(t, s, "alice", "password-a")
	mustCreate(t, s, "bob", "password-b")
	a1, _ := s.Login(bg, "alice", "password-a", "ip")
	a2, _ := s.Login(bg, "alice", "password-a", "ip")
	b1, _ := s.Login(bg, "bob", "password-b", "ip")

	if n, err := s.RevokeUser(bg, "ALICE"); err != nil || n != 2 {
		t.Fatalf("revoke = %d, %v", n, err)
	}
	for _, tok := range []string{a1.Token, a2.Token} {
		if _, _, err := s.Validate(bg, tok); !errors.Is(err, ErrUnauthenticated) {
			t.Fatal("revoked session still valid")
		}
	}
	if _, _, err := s.Validate(bg, b1.Token); err != nil {
		t.Fatal("other user's session revoked")
	}

	if err := s.DeleteUser(bg, "bob"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Validate(bg, b1.Token); !errors.Is(err, ErrUnauthenticated) {
		t.Fatal("deleted user's session still valid")
	}
	if _, err := s.Login(bg, "bob", "password-b", "ip2"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatal("deleted user can log in")
	}
	if err := s.DeleteUser(bg, "bob"); !errors.Is(err, ErrUserNotFound) {
		t.Fatalf("delete missing = %v", err)
	}
	if users, _ := s.ListUsers(bg); len(users) != 1 {
		t.Fatalf("users = %+v", users)
	}
}

// 暴力登入：同一帳號或同一來源失敗過多時，即使密碼正確也會被拒絕直到鎖定結束。
func TestBruteForceThrottled(t *testing.T) {
	s, c := newService(t)
	mustCreate(t, s, "alice", "password-a")

	for i := 0; i < 3; i++ {
		if _, err := s.Login(bg, "alice", "guess", "6.6.6.6"); !errors.Is(err, ErrInvalidCredentials) {
			t.Fatalf("attempt %d: %v", i, err)
		}
	}
	_, err := s.Login(bg, "alice", "password-a", "7.7.7.7") // 換來源也不行（帳號鎖定）
	var te *ThrottledError
	if !errors.As(err, &te) || !errors.Is(err, ErrThrottled) || te.RetryAfter != time.Second {
		t.Fatalf("err = %v", err)
	}
	c.advance(time.Second)
	if _, err := s.Login(bg, "alice", "guess", "6.6.6.6"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatal(err)
	}
	if _, err := s.Login(bg, "alice", "password-a", "8.8.8.8"); !errors.As(err, &te) || te.RetryAfter != 2*time.Second {
		t.Fatalf("backoff not doubled: %v", err)
	}
	c.advance(2 * time.Second)
	if _, err := s.Login(bg, "alice", "password-a", "8.8.8.8"); err != nil {
		t.Fatalf("login after lockout: %v", err)
	}

	// 同一來源嘗試不同帳號（帳號噴灑）也會被限速。
	for i := 0; i < 3; i++ {
		s.Login(bg, "user"+string(rune('a'+i)), "guess", "9.9.9.9")
	}
	if _, err := s.Login(bg, "alice", "password-a", "9.9.9.9"); !errors.Is(err, ErrThrottled) {
		t.Fatalf("ip not throttled: %v", err)
	}
}

func TestConcurrentLogins(t *testing.T) {
	s, _ := newService(t)
	mustCreate(t, s, "alice", "password-a")
	var wg sync.WaitGroup
	tokens := make(chan string, 8)
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			sess, err := s.Login(bg, "alice", "password-a", "ip")
			if err != nil {
				t.Error(err)
				return
			}
			tokens <- sess.Token
		}()
	}
	wg.Wait()
	close(tokens)
	seen := map[string]bool{}
	for tok := range tokens {
		if seen[tok] {
			t.Fatal("duplicate token")
		}
		seen[tok] = true
	}
}

func TestLoginContextCanceled(t *testing.T) {
	s, _ := newService(t)
	mustCreate(t, s, "alice", "password-a")
	ctx, cancel := context.WithCancel(bg)
	cancel()
	if _, err := s.Login(ctx, "alice", "password-a", "ip"); err == nil {
		t.Fatal("expected error")
	}
}

func TestOpenError(t *testing.T) {
	file := filepath.Join(t.TempDir(), "f")
	if err := os.WriteFile(file, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(bg, filepath.Join(file, "x.db"), testConfig()); err == nil {
		t.Fatal("expected error")
	}
}
