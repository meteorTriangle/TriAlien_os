package auth

import (
	"strings"
	"testing"
)

func TestHashAndVerifyPassword(t *testing.T) {
	h, err := hashPassword("correct horse")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(h, "$argon2id$v=19$m=19456,t=2,p=1$") {
		t.Fatalf("hash format = %q", h)
	}
	h2, _ := hashPassword("correct horse")
	if h == h2 {
		t.Fatal("salt not random")
	}
	if ok, err := verifyPassword("correct horse", h); !ok || err != nil {
		t.Fatalf("verify = %v, %v", ok, err)
	}
	if ok, err := verifyPassword("correct horsE", h); ok || err != nil {
		t.Fatalf("wrong password verify = %v, %v", ok, err)
	}
}

func TestVerifyPasswordRejectsMalformed(t *testing.T) {
	good, _ := hashPassword("password1")
	parts := strings.Split(good, "$")
	bad := []string{
		"",
		"plain",
		"$argon2i$v=19$m=19456,t=2,p=1$" + parts[4] + "$" + parts[5],
		"$argon2id$v=18$m=19456,t=2,p=1$" + parts[4] + "$" + parts[5],
		"$argon2id$v=19$m=x,t=2,p=1$" + parts[4] + "$" + parts[5],
		"$argon2id$v=19$m=99999999,t=2,p=1$" + parts[4] + "$" + parts[5], // 資源耗盡
		"$argon2id$v=19$m=19456,t=99,p=1$" + parts[4] + "$" + parts[5],
		"$argon2id$v=19$m=19456,t=2,p=0$" + parts[4] + "$" + parts[5],
		"$argon2id$v=19$m=19456,t=2,p=1$!!!$" + parts[5],
		"$argon2id$v=19$m=19456,t=2,p=1$" + parts[4] + "$AAAA",
		good + "$extra",
	}
	for _, h := range bad {
		if ok, err := verifyPassword("password1", h); ok || err == nil {
			t.Errorf("verify(%q) = %v, %v; want error", h, ok, err)
		}
	}
}

func TestValidPassword(t *testing.T) {
	if validPassword("short") || !validPassword("12345678") || validPassword(strings.Repeat("x", maxPasswordLen+1)) {
		t.Fatal("password length policy wrong")
	}
}
