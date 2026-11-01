package common

import (
	"strings"
	"testing"
)

func TestValidUserID(t *testing.T) {
	for _, id := range []string{"alice", "a", "_svc", "bob.smith", "u-1", strings.Repeat("a", 64)} {
		if !ValidUserID(id) {
			t.Errorf("expected valid: %q", id)
		}
	}
	for _, id := range []string{"", ".", "..", ".hidden", "-x", "a/b", "a b", "../x", strings.Repeat("a", 65), "中文"} {
		if ValidUserID(id) {
			t.Errorf("expected invalid: %q", id)
		}
	}
}

func TestPrincipalGroups(t *testing.T) {
	p := Principal{UserID: "alice", Groups: []string{"users", AdminGroup}}
	if !p.InGroup("users") || p.InGroup("nobody") || !p.IsAdmin() {
		t.Fatal("group checks wrong")
	}
	if (Principal{UserID: "bob", Groups: []string{"users"}}).IsAdmin() {
		t.Fatal("non-admin reported as admin")
	}
	if (Principal{UserID: "../x", Groups: []string{AdminGroup}}).IsAdmin() {
		t.Fatal("invalid user id must not be admin")
	}
}
