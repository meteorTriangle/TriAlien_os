package cred

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/crypto/ssh"
)

func testKey(t *testing.T) string {
	t.Helper()
	k := make([]byte, 32)
	_, _ = rand.Read(k)
	return base64.StdEncoding.EncodeToString(k)
}

func openStore(t *testing.T, dir string, env map[string]string, log *slog.Logger) *Store {
	t.Helper()
	s, err := Open(context.Background(), Options{DataDir: dir, Logger: log, Getenv: func(k string) string { return env[k] }})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func TestBoxRoundTripWrongKeyAndTamper(t *testing.T) {
	k1, k2 := make([]byte, 32), make([]byte, 32)
	_, _ = rand.Read(k1)
	_, _ = rand.Read(k2)
	b1, _ := NewBox(k1)
	b2, _ := NewBox(k2)
	sealed, err := b1.Seal([]byte("hunter2"), []byte("a"))
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(sealed, []byte("hunter2")) {
		t.Fatal("plaintext visible in ciphertext")
	}
	got, err := b1.Open(sealed, []byte("a"))
	if err != nil || string(got) != "hunter2" {
		t.Fatalf("round trip: %q %v", got, err)
	}
	if _, err := b2.Open(sealed, []byte("a")); !errors.Is(err, ErrDecrypt) {
		t.Fatalf("wrong key: %v", err)
	}
	if _, err := b1.Open(sealed, []byte("b")); !errors.Is(err, ErrDecrypt) {
		t.Fatalf("wrong aad: %v", err)
	}
	for i := range sealed {
		c := bytes.Clone(sealed)
		c[i] ^= 1
		if _, err := b1.Open(c, []byte("a")); !errors.Is(err, ErrDecrypt) {
			t.Fatalf("tamper at byte %d not detected", i)
		}
	}
	if _, err := b1.Open(sealed[:5], []byte("a")); !errors.Is(err, ErrDecrypt) {
		t.Fatal("truncated ciphertext accepted")
	}
	// nonce 隨機：同一明文兩次加密結果不同。
	s2, _ := b1.Seal([]byte("hunter2"), []byte("a"))
	if bytes.Equal(sealed, s2) {
		t.Fatal("nonce reused")
	}
}

func TestKeyFileGeneratedAndFailClosed(t *testing.T) {
	dir := t.TempDir()
	s := openStore(t, dir, nil, nil)
	kf := filepath.Join(dir, "git", "secret.key")
	st, err := os.Stat(kf)
	if err != nil {
		t.Fatal(err)
	}
	if st.Mode().Perm() != 0o600 {
		t.Fatalf("key mode = %o", st.Mode().Perm())
	}
	m, err := s.Create(context.Background(), "alice", New{Kind: KindHTTPSToken, Label: "x", Host: "example.com", Username: "u", Secret: "tok"})
	if err != nil {
		t.Fatal(err)
	}
	s.Close()
	// 重新開啟仍可解密（同一把金鑰）。
	s2 := openStore(t, dir, nil, nil)
	if _, err := s2.Resolve(context.Background(), "alice", m.ID, "example.com", "https"); err != nil {
		t.Fatalf("reopen: %v", err)
	}
	s2.Close()
	for _, mode := range []os.FileMode{0o640, 0o604, 0o644, 0o660} {
		if err := os.Chmod(kf, mode); err != nil {
			t.Fatal(err)
		}
		if _, err := Open(context.Background(), Options{DataDir: dir, Getenv: func(string) string { return "" }}); err == nil || !strings.Contains(err.Error(), "accessible by group or others") {
			t.Fatalf("mode %o: want fail-closed error, got %v", mode, err)
		}
	}
	// 符號連結也拒絕。
	_ = os.Chmod(kf, 0o600)
	real := filepath.Join(dir, "real.key")
	_ = os.Rename(kf, real)
	_ = os.Symlink(real, kf)
	if _, err := Open(context.Background(), Options{DataDir: dir, Getenv: func(string) string { return "" }}); err == nil {
		t.Fatal("symlinked key file accepted")
	}
}

func TestEnvKeyAndWrongKey(t *testing.T) {
	dir := t.TempDir()
	env := map[string]string{EnvSecretKey: testKey(t)}
	s := openStore(t, dir, env, nil)
	if _, err := os.Stat(filepath.Join(dir, "git", "secret.key")); err == nil {
		t.Fatal("key file created although env key given")
	}
	m, err := s.Create(context.Background(), "alice", New{Kind: KindHTTPSToken, Label: "x", Host: "example.com", Username: "u", Secret: "tok-123"})
	if err != nil {
		t.Fatal(err)
	}
	s.Close()
	wrong := openStore(t, dir, map[string]string{EnvSecretKey: testKey(t)}, nil)
	_, err = wrong.Resolve(context.Background(), "alice", m.ID, "example.com", "https")
	if !errors.Is(err, ErrDecrypt) {
		t.Fatalf("wrong key: %v", err)
	}
	if strings.Contains(err.Error(), "tok-123") {
		t.Fatal("secret in error")
	}
	if _, err := Open(context.Background(), Options{DataDir: dir, Getenv: func(string) string { return "not-base64!" }}); err == nil {
		t.Fatal("bad env key accepted")
	}
	if _, err := Open(context.Background(), Options{DataDir: dir, Getenv: func(string) string { return base64.StdEncoding.EncodeToString([]byte("short")) }}); err == nil {
		t.Fatal("short env key accepted")
	}
}

func TestDatabaseTamperDetected(t *testing.T) {
	dir := t.TempDir()
	s := openStore(t, dir, nil, nil)
	ctx := context.Background()
	m, _ := s.Create(ctx, "alice", New{Kind: KindHTTPSToken, Label: "x", Host: "good.example.com", Username: "u", Secret: "tok"})
	// 攻擊者改資料庫：把主機改成自己的，想讓權杖被送到他那裡。
	if _, err := s.db.Exec(`UPDATE credentials SET host = 'evil.example.net' WHERE id = ?`, m.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Resolve(ctx, "alice", m.ID, "evil.example.net", "https"); !errors.Is(err, ErrDecrypt) {
		t.Fatalf("host tamper: %v", err)
	}
	// 把別人的密文換到自己的資料列也要失敗。
	_, _ = s.Create(ctx, "bob", New{Kind: KindHTTPSToken, Label: "y", Host: "good.example.com", Username: "u", Secret: "bobs"})
	if _, err := s.db.Exec(`UPDATE credentials SET host = 'good.example.com' WHERE id = ?`, m.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`UPDATE credentials SET secret = (SELECT secret FROM credentials WHERE owner = 'bob') WHERE id = ?`, m.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Resolve(ctx, "alice", m.ID, "good.example.com", "https"); !errors.Is(err, ErrDecrypt) {
		t.Fatalf("swapped ciphertext: %v", err)
	}
}

func TestOwnershipIsolation(t *testing.T) {
	s := openStore(t, t.TempDir(), nil, nil)
	ctx := context.Background()
	a, err := s.Create(ctx, "alice", New{Kind: KindHTTPSToken, Label: "a", Host: "example.com", Username: "u", Secret: "alice-secret"})
	if err != nil {
		t.Fatal(err)
	}
	g, err := s.GenerateSSH(ctx, "alice", "k")
	if err != nil {
		t.Fatal(err)
	}
	if l, _ := s.List(ctx, "bob"); len(l) != 0 {
		t.Fatalf("bob sees %d credentials", len(l))
	}
	if l, _ := s.List(ctx, "alice"); len(l) != 2 {
		t.Fatalf("alice sees %d credentials", len(l))
	}
	for _, id := range []string{a.ID, g.ID} {
		if _, err := s.Resolve(ctx, "bob", id, "example.com", "https"); !errors.Is(err, ErrNotFound) {
			t.Fatalf("bob resolve %s: %v", id, err)
		}
		if err := s.Delete(ctx, "bob", id); !errors.Is(err, ErrNotFound) {
			t.Fatalf("bob delete %s: %v", id, err)
		}
	}
	if l, _ := s.List(ctx, "alice"); len(l) != 2 {
		t.Fatal("alice lost credentials")
	}
	if err := s.Delete(ctx, "alice", a.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete(ctx, "alice", a.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("double delete: %v", err)
	}
	// 身分也是每位使用者各自的。
	if err := s.SetIdentity(ctx, "alice", "Alice A", "a@example.com"); err != nil {
		t.Fatal(err)
	}
	if n, e, _ := s.Identity(ctx, "bob"); n != "bob" || e != "bob@webos.local" {
		t.Fatalf("bob identity %q %q", n, e)
	}
	if n, e, _ := s.Identity(ctx, "alice"); n != "Alice A" || e != "a@example.com" {
		t.Fatalf("alice identity %q %q", n, e)
	}
	for _, bad := range [][2]string{{"", "a@b.c"}, {"x", "nope"}, {"x\ny", "a@b.c"}, {"x", "a@b.c\nBcc: z"}, {"<x>", "a@b.c"}} {
		if err := s.SetIdentity(ctx, "alice", bad[0], bad[1]); !errors.Is(err, ErrInvalidIdentity) {
			t.Fatalf("identity %q accepted: %v", bad, err)
		}
	}
}

func TestListNeverReturnsSecrets(t *testing.T) {
	s := openStore(t, t.TempDir(), nil, nil)
	ctx := context.Background()
	if _, err := s.Create(ctx, "alice", New{Kind: KindHTTPSToken, Label: "a", Host: "example.com", Username: "u", Secret: "TOPSECRETTOKEN"}); err != nil {
		t.Fatal(err)
	}
	g, err := s.GenerateSSH(ctx, "alice", "k")
	if err != nil {
		t.Fatal(err)
	}
	l, _ := s.List(ctx, "alice")
	var dump strings.Builder
	for _, m := range l {
		dump.WriteString(m.ID + m.Label + m.Kind + m.Host + m.Username + m.Fingerprint + m.PublicKey)
	}
	if strings.Contains(dump.String(), "TOPSECRETTOKEN") || strings.Contains(dump.String(), "PRIVATE KEY") {
		t.Fatal("secret in metadata")
	}
	if !strings.HasPrefix(g.PublicKey, "ssh-ed25519 ") || !strings.HasPrefix(g.Fingerprint, "SHA256:") {
		t.Fatalf("generated key metadata: %+v", g)
	}
	// 資料庫中看不到明文。
	files, _ := filepath.Glob(filepath.Join(filepath.Dir(filepath.Dir(s.keysDir)), "git", "git.db*"))
	if len(files) == 0 {
		t.Fatal("no database files found")
	}
	for _, f := range files {
		raw, _ := os.ReadFile(f)
		if bytes.Contains(raw, []byte("TOPSECRETTOKEN")) {
			t.Fatalf("plaintext token in %s", f)
		}
	}
}

func TestHostMatchingAndKinds(t *testing.T) {
	s := openStore(t, t.TempDir(), nil, nil)
	ctx := context.Background()
	h, _ := s.Create(ctx, "alice", New{Kind: KindHTTPSToken, Label: "gh", Host: "GitHub.com", Username: "me", Secret: "tok"})
	k, _ := s.GenerateSSH(ctx, "alice", "key")
	auth, err := s.Resolve(ctx, "alice", h.ID, "github.com", "https")
	if err != nil || auth.Cred == nil || auth.Cred.Username != "me" || auth.Cred.Secret != "tok" || auth.Cred.Host != "github.com" || auth.SSHKeyPath != "" {
		t.Fatalf("matching host: %+v %v", auth, err)
	}
	auth.Cleanup()
	for _, host := range []string{"github.com.evil.net", "evilgithub.com", "api.github.com", "github.co", ""} {
		if a, err := s.Resolve(ctx, "alice", h.ID, host, "https"); err == nil || a.Cred != nil {
			t.Fatalf("host %q matched: %+v %v", host, a, err)
		}
	}
	if _, err := s.Resolve(ctx, "alice", h.ID, "github.com", "ssh"); err == nil {
		t.Fatal("https token used for ssh remote")
	}
	if _, err := s.Resolve(ctx, "alice", k.ID, "github.com", "https"); err == nil {
		t.Fatal("ssh key used for https remote")
	}
	if _, err := s.Resolve(ctx, "alice", "doesnotexist", "github.com", "https"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing credential must be an error, got %v", err)
	}
	if a, err := s.Resolve(ctx, "alice", "", "github.com", "https"); err != nil || a.Cred != nil || a.SSHKeyPath != "" {
		t.Fatalf("no credential requested: %+v %v", a, err)
	}
}

func TestSSHKeyTempFileLifecycle(t *testing.T) {
	dir := t.TempDir()
	s := openStore(t, dir, nil, nil)
	ctx := context.Background()
	k, err := s.GenerateSSH(ctx, "alice", "key")
	if err != nil {
		t.Fatal(err)
	}
	auth, err := s.Resolve(ctx, "alice", k.ID, "git.example.com", "ssh")
	if err != nil {
		t.Fatal(err)
	}
	st, err := os.Stat(auth.SSHKeyPath)
	if err != nil {
		t.Fatal(err)
	}
	if st.Mode().Perm() != 0o600 {
		t.Fatalf("key file mode %o", st.Mode().Perm())
	}
	if !strings.HasPrefix(auth.SSHKeyPath, filepath.Join(dir, "tmp", "git-keys")+"/") {
		t.Fatalf("key path %s", auth.SSHKeyPath)
	}
	if !shellSafe(auth.SSHKeyPath) {
		t.Fatalf("key path %q is not shell safe", auth.SSHKeyPath)
	}
	b, _ := os.ReadFile(auth.SSHKeyPath)
	signer, err := ssh.ParsePrivateKey(b)
	if err != nil {
		t.Fatal(err)
	}
	if ssh.FingerprintSHA256(signer.PublicKey()) != k.Fingerprint {
		t.Fatal("stored key does not match reported fingerprint")
	}
	auth.Cleanup()
	auth.Cleanup() // 可重複呼叫
	if _, err := os.Stat(auth.SSHKeyPath); !os.IsNotExist(err) {
		t.Fatalf("key file not removed: %v", err)
	}
	// 殘留的檔案在下次開啟時清掉。
	auth2, _ := s.Resolve(ctx, "alice", k.ID, "git.example.com", "ssh")
	s.Close()
	_ = openStore(t, dir, nil, nil)
	if _, err := os.Stat(auth2.SSHKeyPath); !os.IsNotExist(err) {
		t.Fatal("stale key file survived restart")
	}
}

func TestImportSSHKey(t *testing.T) {
	s := openStore(t, t.TempDir(), nil, nil)
	ctx := context.Background()
	g, _ := s.GenerateSSH(ctx, "alice", "src")
	auth, _ := s.Resolve(ctx, "alice", g.ID, "h.example.com", "ssh")
	pemText, _ := os.ReadFile(auth.SSHKeyPath)
	auth.Cleanup()
	m, err := s.Create(ctx, "bob", New{Kind: KindSSHKey, Label: "imported", Secret: string(pemText)})
	if err != nil {
		t.Fatal(err)
	}
	if m.Fingerprint != g.Fingerprint {
		t.Fatal("fingerprint mismatch after import")
	}
	for _, bad := range []string{"", "not a key", "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----", strings.Repeat("x", 20000)} {
		_, err := s.Create(ctx, "bob", New{Kind: KindSSHKey, Label: "bad", Secret: bad})
		if !errors.Is(err, ErrInvalid) {
			t.Fatalf("bad key accepted: %v", err)
		}
		if bad != "" && strings.Contains(err.Error(), bad[:min(len(bad), 8)]+"\n") {
			t.Fatal("key material in error")
		}
	}
	// 有 passphrase 的金鑰：以 ssh-keygen 的等價（x/crypto 的 MarshalPrivateKeyWithPassphrase）建立。
	pk, _ := ssh.ParseRawPrivateKey(pemText)
	blk, err := ssh.MarshalPrivateKeyWithPassphrase(pk, "c", []byte("pw"))
	if err != nil {
		t.Fatal(err)
	}
	var enc bytes.Buffer
	_ = pem.Encode(&enc, blk)
	if _, err := s.Create(ctx, "bob", New{Kind: KindSSHKey, Label: "pp", Secret: enc.String()}); !errors.Is(err, ErrInvalid) || !strings.Contains(err.Error(), "passphrase") {
		t.Fatalf("passphrase key: %v", err)
	}
}

func TestValidationAndQuota(t *testing.T) {
	s := openStore(t, t.TempDir(), nil, nil)
	ctx := context.Background()
	bad := []New{
		{Kind: "password", Label: "x"},
		{Kind: KindHTTPSToken, Label: "", Host: "a.com", Username: "u", Secret: "t"},
		{Kind: KindHTTPSToken, Label: "x", Host: "https://a.com", Username: "u", Secret: "t"},
		{Kind: KindHTTPSToken, Label: "x", Host: "a.com/path", Username: "u", Secret: "t"},
		{Kind: KindHTTPSToken, Label: "x", Host: "-a.com", Username: "u", Secret: "t"},
		{Kind: KindHTTPSToken, Label: "x", Host: "a.com", Username: "", Secret: "t"},
		{Kind: KindHTTPSToken, Label: "x", Host: "a.com", Username: "u", Secret: "t\nx"},
		{Kind: KindHTTPSToken, Label: "x", Host: "a.com", Username: "u", Secret: ""},
	}
	for i, in := range bad {
		if _, err := s.Create(ctx, "alice", in); !errors.Is(err, ErrInvalid) {
			t.Fatalf("case %d accepted: %v", i, err)
		}
	}
	for i := range maxPerOwner {
		if _, err := s.Create(ctx, "alice", New{Kind: KindHTTPSToken, Label: "x", Host: "a.com", Username: "u", Secret: "t"}); err != nil {
			t.Fatalf("create %d: %v", i, err)
		}
	}
	if _, err := s.Create(ctx, "alice", New{Kind: KindHTTPSToken, Label: "x", Host: "a.com", Username: "u", Secret: "t"}); !errors.Is(err, ErrQuota) {
		t.Fatalf("quota: %v", err)
	}
	if _, err := s.Create(ctx, "bob", New{Kind: KindHTTPSToken, Label: "x", Host: "a.com", Username: "u", Secret: "t"}); err != nil {
		t.Fatalf("bob blocked by alice's quota: %v", err)
	}
	if err := s.DeleteOwner(ctx, "alice"); err != nil {
		t.Fatal(err)
	}
	if l, _ := s.List(ctx, "alice"); len(l) != 0 {
		t.Fatal("DeleteOwner left credentials")
	}
}

// 把一組帶有 canary 的操作跑完，確認日誌與所有錯誤字串都沒有密鑰。
func TestSecretCanaryNeverLeaks(t *testing.T) {
	const canary = "CANARY-7f3a9c-DO-NOT-LEAK"
	var logs bytes.Buffer
	log := slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	dir := t.TempDir()
	s := openStore(t, dir, nil, log)
	ctx := context.Background()
	var errs []string
	note := func(err error) {
		if err != nil {
			errs = append(errs, err.Error())
		}
	}
	h, err := s.Create(ctx, "alice", New{Kind: KindHTTPSToken, Label: "t", Host: "example.com", Username: "u", Secret: canary})
	note(err)
	_, err = s.Create(ctx, "alice", New{Kind: KindHTTPSToken, Label: "t", Host: "bad host", Username: "u", Secret: canary})
	note(err)
	_, err = s.Create(ctx, "alice", New{Kind: KindSSHKey, Label: "t", Secret: canary})
	note(err)
	_, err = s.Create(ctx, "alice", New{Kind: KindHTTPSToken, Label: "t", Host: "example.com", Username: "u", Secret: canary + "\n"})
	note(err)
	a, err := s.Resolve(ctx, "alice", h.ID, "example.com", "https")
	note(err)
	a.Cleanup()
	_, err = s.Resolve(ctx, "alice", h.ID, "other.com", "https")
	note(err)
	_, err = s.Resolve(ctx, "alice", h.ID, "example.com", "ssh")
	note(err)
	_, err = s.Resolve(ctx, "bob", h.ID, "example.com", "https")
	note(err)
	note(s.Delete(ctx, "bob", h.ID))
	_, _ = s.List(ctx, "alice")
	s.Close()
	wrong := openStore(t, dir, map[string]string{EnvSecretKey: testKey(t)}, log)
	_, err = wrong.Resolve(ctx, "alice", h.ID, "example.com", "https")
	note(err)
	if len(errs) < 6 {
		t.Fatalf("expected the error paths to run, got %d errors", len(errs))
	}
	for _, e := range errs {
		if strings.Contains(e, canary) {
			t.Fatalf("canary in error: %s", e)
		}
	}
	if strings.Contains(logs.String(), canary) {
		t.Fatalf("canary in log output:\n%s", logs.String())
	}
	if logs.Len() == 0 {
		t.Fatal("test captured no log output")
	}
}
