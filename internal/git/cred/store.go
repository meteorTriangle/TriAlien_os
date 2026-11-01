// Package cred 是 git-service 的憑證儲存：每位使用者各自的 HTTPS 權杖與 SSH 私鑰，以 AES-256-GCM 加密後存放在
// <data_dir>/git/git.db（SQLite）；另外保存每位使用者的 git 作者身分。
//
// 安全性質：
//   - 密文以 owner、id、kind、host、username 當 AAD，資料列被竄改或換位（例如把權杖的 host 改成別的主機）會解密失敗；
//   - 列表與 API 回應只有中繼資料（Meta），沒有任何方法會把密鑰交給 API 層；
//   - 所有方法都以 owner 限定資料列，別人的憑證等同不存在（錯誤訊息一致）；
//   - 密鑰不進日誌與錯誤訊息；HTTPS 帳密只交給 safe.Runner 以單一行程的環境變數傳遞，SSH 私鑰只以 0600 暫存檔存在於操作期間。
//
// Store 實作 git.CredentialProvider 與 git.IdentityProvider。
package cred

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"

	"webos/internal/db"
	"webos/internal/git"
	"webos/internal/git/safe"
)

// 種類。
const (
	KindHTTPSToken = "https-token"
	KindSSHKey     = "ssh-key"
)

const (
	maxPerOwner  = 50
	maxSecretLen = 16 << 10
)

var (
	// ErrNotFound：憑證不存在或不屬於呼叫者（兩者不可區分）。
	ErrNotFound = errors.New("credential not found")
	// ErrInvalid 是輸入驗證失敗；訊息可安全顯示給使用者。
	ErrInvalid = errors.New("invalid credential")
	// ErrQuota：每位使用者的憑證數量上限。
	ErrQuota = errors.New("too many credentials")
)

// Meta 是憑證的中繼資料（API 唯一會回傳的形式）。
type Meta struct {
	ID          string
	Label       string
	Kind        string
	Host        string
	Username    string
	Fingerprint string
	PublicKey   string
	Created     time.Time
}

// New 是建立憑證的輸入。
type New struct {
	Kind     string
	Label    string
	Host     string // https-token
	Username string // https-token
	Secret   string // https-token 的權杖；ssh-key 的 PEM／OpenSSH 私鑰
}

// Options 是 Open 的選項。
type Options struct {
	// DataDir 是 data_dir；資料庫在 <DataDir>/git/git.db，暫存金鑰在 <DataDir>/tmp/git-keys。
	DataDir string
	// Getenv 預設 os.Getenv（讀取 WEBOS_GIT_SECRET_KEY）。
	Getenv func(string) string
	Logger *slog.Logger
	Now    func() time.Time
}

// Store 是憑證與身分儲存。
type Store struct {
	db      *sql.DB
	box     *Box
	log     *slog.Logger
	now     func() time.Time
	keysDir string
}

var migrations = []string{`
CREATE TABLE credentials (
	id          TEXT PRIMARY KEY,
	owner       TEXT NOT NULL,
	label       TEXT NOT NULL,
	kind        TEXT NOT NULL CHECK (kind IN ('https-token','ssh-key')),
	host        TEXT NOT NULL DEFAULT '',
	username    TEXT NOT NULL DEFAULT '',
	fingerprint TEXT NOT NULL DEFAULT '',
	public_key  TEXT NOT NULL DEFAULT '',
	secret      BLOB NOT NULL,
	created     INTEGER NOT NULL
);
CREATE INDEX credentials_owner ON credentials(owner);
CREATE TABLE identities (
	owner   TEXT PRIMARY KEY,
	name    TEXT NOT NULL,
	email   TEXT NOT NULL,
	updated INTEGER NOT NULL
);`}

// Open 開啟憑證資料庫並載入（必要時產生）主金鑰；金鑰檔權限不安全時失敗。
func Open(ctx context.Context, o Options) (*Store, error) {
	box, err := LoadBox(o.DataDir, o.Getenv)
	if err != nil {
		return nil, err
	}
	d, err := db.Open(ctx, filepath.Join(o.DataDir, "git", "git.db"), migrations)
	if err != nil {
		return nil, err
	}
	s := &Store{db: d, box: box, log: o.Logger, now: o.Now, keysDir: filepath.Join(o.DataDir, "tmp", "git-keys")}
	if s.log == nil {
		s.log = slog.New(slog.NewTextHandler(io.Discard, nil))
	}
	if s.now == nil {
		s.now = time.Now
	}
	// 上次異常結束可能留下暫存私鑰。
	_ = os.RemoveAll(s.keysDir)
	return s, nil
}

// Box 回傳同一把主金鑰的加解密器（供 webhook 密鑰等同類資料使用）。
func (s *Store) Box() *Box { return s.box }

// Close 關閉資料庫並刪除暫存私鑰。
func (s *Store) Close() error {
	_ = os.RemoveAll(s.keysDir)
	return s.db.Close()
}

func newID() string {
	b := make([]byte, 12)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func aad(owner, id, kind, host, username string) []byte {
	return []byte("webos-git-cred\x00" + owner + "\x00" + id + "\x00" + kind + "\x00" + host + "\x00" + username)
}

func hasControl(s string) bool {
	for _, c := range s {
		if c < 0x20 || c == 0x7f {
			return true
		}
	}
	return false
}

func validHost(h string) bool {
	if h == "" || len(h) > 253 || strings.HasPrefix(h, "-") {
		return false
	}
	for _, c := range h {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '.' || c == '-') {
			return false
		}
	}
	return true
}

// Create 儲存一筆憑證，回傳中繼資料。
func (s *Store) Create(ctx context.Context, owner string, in New) (Meta, error) {
	label := strings.TrimSpace(in.Label)
	if label == "" || len(label) > 80 || hasControl(label) {
		return Meta{}, fmt.Errorf("%w: label must be 1-80 printable characters", ErrInvalid)
	}
	m := Meta{ID: newID(), Label: label, Kind: in.Kind}
	secret := in.Secret
	switch in.Kind {
	case KindHTTPSToken:
		m.Host = strings.ToLower(strings.TrimSpace(in.Host))
		m.Username = in.Username
		if !validHost(m.Host) {
			return Meta{}, fmt.Errorf("%w: host must be a plain host name (no scheme, path or port)", ErrInvalid)
		}
		if m.Username == "" || len(m.Username) > 255 || hasControl(m.Username) {
			return Meta{}, fmt.Errorf("%w: username must be 1-255 printable characters", ErrInvalid)
		}
		if secret == "" || len(secret) > 4096 || strings.ContainsAny(secret, "\x00\r\n") {
			return Meta{}, fmt.Errorf("%w: token must be 1-4096 characters without newlines", ErrInvalid)
		}
	case KindSSHKey:
		fp, pub, err := inspectPrivateKey([]byte(secret))
		if err != nil {
			return Meta{}, err
		}
		m.Fingerprint, m.PublicKey = fp, pub
		secret = strings.TrimSpace(secret) + "\n"
	default:
		return Meta{}, fmt.Errorf("%w: kind must be %q or %q", ErrInvalid, KindHTTPSToken, KindSSHKey)
	}
	return s.insert(ctx, owner, m, secret)
}

func (s *Store) insert(ctx context.Context, owner string, m Meta, secret string) (Meta, error) {
	var n int
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM credentials WHERE owner = ?`, owner).Scan(&n); err != nil {
		return Meta{}, fmt.Errorf("cred: %w", err)
	}
	if n >= maxPerOwner {
		return Meta{}, fmt.Errorf("%w (limit %d)", ErrQuota, maxPerOwner)
	}
	sealed, err := s.box.Seal([]byte(secret), aad(owner, m.ID, m.Kind, m.Host, m.Username))
	if err != nil {
		return Meta{}, fmt.Errorf("cred: %w", err)
	}
	m.Created = s.now().UTC().Truncate(time.Second)
	_, err = s.db.ExecContext(ctx, `INSERT INTO credentials (id, owner, label, kind, host, username, fingerprint, public_key, secret, created)
		VALUES (?,?,?,?,?,?,?,?,?,?)`, m.ID, owner, m.Label, m.Kind, m.Host, m.Username, m.Fingerprint, m.PublicKey, sealed, m.Created.Unix())
	if err != nil {
		return Meta{}, fmt.Errorf("cred: %w", err)
	}
	s.log.InfoContext(ctx, "git credential stored", "owner", owner, "id", m.ID, "kind", m.Kind, "host", m.Host)
	return m, nil
}

// GenerateSSH 產生 ed25519 金鑰並儲存；回傳的 Meta 帶有 OpenSSH 公鑰與指紋（私鑰不會離開儲存）。
func (s *Store) GenerateSSH(ctx context.Context, owner, label string) (Meta, error) {
	label = strings.TrimSpace(label)
	if label == "" || len(label) > 80 || hasControl(label) {
		return Meta{}, fmt.Errorf("%w: label must be 1-80 printable characters", ErrInvalid)
	}
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return Meta{}, fmt.Errorf("cred: %w", err)
	}
	blk, err := ssh.MarshalPrivateKey(priv, "webos-git")
	if err != nil {
		return Meta{}, fmt.Errorf("cred: %w", err)
	}
	spub, err := ssh.NewPublicKey(pub)
	if err != nil {
		return Meta{}, fmt.Errorf("cred: %w", err)
	}
	m := Meta{ID: newID(), Label: label, Kind: KindSSHKey, Fingerprint: ssh.FingerprintSHA256(spub),
		PublicKey: strings.TrimSpace(string(ssh.MarshalAuthorizedKey(spub)))}
	return s.insert(ctx, owner, m, string(pem.EncodeToMemory(blk)))
}

// inspectPrivateKey 驗證私鑰可解析且沒有 passphrase，回傳指紋與 authorized_keys 格式的公鑰。錯誤訊息不含私鑰內容。
func inspectPrivateKey(b []byte) (fingerprint, public string, err error) {
	if len(b) == 0 || len(b) > maxSecretLen {
		return "", "", fmt.Errorf("%w: private key must be 1 byte to %d KiB", ErrInvalid, maxSecretLen>>10)
	}
	key, perr := ssh.ParseRawPrivateKey(b)
	if perr != nil {
		var pm *ssh.PassphraseMissingError
		if errors.As(perr, &pm) {
			return "", "", fmt.Errorf("%w: keys protected by a passphrase are not supported", ErrInvalid)
		}
		return "", "", fmt.Errorf("%w: cannot parse private key", ErrInvalid)
	}
	signer, serr := ssh.NewSignerFromKey(key)
	if serr != nil {
		return "", "", fmt.Errorf("%w: unsupported private key type", ErrInvalid)
	}
	pub := signer.PublicKey()
	return ssh.FingerprintSHA256(pub), strings.TrimSpace(string(ssh.MarshalAuthorizedKey(pub))), nil
}

// List 回傳 owner 的憑證中繼資料（不含密鑰），依建立時間排序。
func (s *Store) List(ctx context.Context, owner string) ([]Meta, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, label, kind, host, username, fingerprint, public_key, created
		FROM credentials WHERE owner = ? ORDER BY created, id`, owner)
	if err != nil {
		return nil, fmt.Errorf("cred: %w", err)
	}
	defer rows.Close()
	var out []Meta
	for rows.Next() {
		var m Meta
		var created int64
		if err := rows.Scan(&m.ID, &m.Label, &m.Kind, &m.Host, &m.Username, &m.Fingerprint, &m.PublicKey, &created); err != nil {
			return nil, fmt.Errorf("cred: %w", err)
		}
		m.Created = time.Unix(created, 0).UTC()
		out = append(out, m)
	}
	return out, rows.Err()
}

// Delete 刪除 owner 的憑證；不存在或不屬於 owner 時回傳 ErrNotFound。
func (s *Store) Delete(ctx context.Context, owner, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM credentials WHERE id = ? AND owner = ?`, id, owner)
	if err != nil {
		return fmt.Errorf("cred: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	s.log.InfoContext(ctx, "git credential deleted", "owner", owner, "id", id)
	return nil
}

// Exists 回報 owner 是否擁有憑證 id。
func (s *Store) Exists(ctx context.Context, owner, id string) (bool, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM credentials WHERE id = ? AND owner = ?`, id, owner).Scan(&n)
	return n > 0, err
}

// DeleteOwner 刪除一位使用者的全部憑證與身分（使用者被移除時）。
func (s *Store) DeleteOwner(ctx context.Context, owner string) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM credentials WHERE owner = ?`, owner); err != nil {
		return fmt.Errorf("cred: %w", err)
	}
	if _, err := s.db.ExecContext(ctx, `DELETE FROM identities WHERE owner = ?`, owner); err != nil {
		return fmt.Errorf("cred: %w", err)
	}
	return nil
}

type secretRow struct {
	Meta
	secret []byte
}

func (s *Store) load(ctx context.Context, owner, id string) (secretRow, string, error) {
	var r secretRow
	var created int64
	err := s.db.QueryRowContext(ctx, `SELECT id, label, kind, host, username, fingerprint, public_key, created, secret
		FROM credentials WHERE id = ? AND owner = ?`, id, owner).
		Scan(&r.ID, &r.Label, &r.Kind, &r.Host, &r.Username, &r.Fingerprint, &r.PublicKey, &created, &r.secret)
	if errors.Is(err, sql.ErrNoRows) {
		return r, "", ErrNotFound
	}
	if err != nil {
		return r, "", fmt.Errorf("cred: %w", err)
	}
	plain, err := s.box.Open(r.secret, aad(owner, r.ID, r.Kind, r.Host, r.Username))
	if err != nil {
		return r, "", err
	}
	return r, string(plain), nil
}

// Resolve 實作 git.CredentialProvider。credentialID 為空表示不用憑證（公開 repo）。
// remoteKind 是遠端種類（https、http、ssh、local；也接受 https-token／ssh-key）。
// 明確指定的憑證不存在、不屬於 owner、種類或主機不符時回傳錯誤，而不是靜默退回無驗證。
func (s *Store) Resolve(ctx context.Context, owner, credentialID, remoteHost, remoteKind string) (git.Auth, error) {
	if credentialID == "" {
		return git.Auth{}, nil
	}
	r, secret, err := s.load(ctx, owner, credentialID)
	if err != nil {
		return git.Auth{}, err
	}
	switch r.Kind {
	case KindHTTPSToken:
		if remoteKind != "https" && remoteKind != "http" && remoteKind != KindHTTPSToken {
			return git.Auth{}, fmt.Errorf("credential %q is an https token and cannot be used for a %s remote", credentialID, remoteKind)
		}
		if !strings.EqualFold(r.Host, remoteHost) {
			return git.Auth{}, fmt.Errorf("credential %q is for host %q, not %q", credentialID, r.Host, remoteHost)
		}
		return git.Auth{Cred: &safe.Credential{Username: r.Username, Secret: secret, Host: r.Host}, Cleanup: func() {}}, nil
	case KindSSHKey:
		if remoteKind != "ssh" && remoteKind != KindSSHKey {
			return git.Auth{}, fmt.Errorf("credential %q is an ssh key and cannot be used for a %s remote", credentialID, remoteKind)
		}
		path, cleanup, err := s.writeKey(secret)
		if err != nil {
			return git.Auth{}, err
		}
		return git.Auth{SSHKeyPath: path, Cleanup: cleanup}, nil
	}
	return git.Auth{}, ErrNotFound
}

// shellSafe 與 safe 套件的規則相同（GIT_SSH_COMMAND 會被 shell 切字）：
// safe 對不合規則的金鑰路徑會靜默略過 -i，所以這裡直接報錯，不讓操作在沒有金鑰的情況下進行。
func shellSafe(p string) bool {
	for _, c := range p {
		switch {
		case c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z', c >= '0' && c <= '9', strings.ContainsRune("/._-=+,:@", c):
		default:
			return false
		}
	}
	return p != ""
}

func (s *Store) writeKey(pemText string) (string, func(), error) {
	if !shellSafe(s.keysDir) {
		return "", nil, errors.New("cred: data_dir contains characters that cannot be used in an ssh key path (allowed: letters, digits and /._-=+,:@)")
	}
	if err := os.MkdirAll(s.keysDir, 0o700); err != nil {
		return "", nil, fmt.Errorf("cred: %w", err)
	}
	var f *os.File
	var path string
	for range 5 {
		b := make([]byte, 8)
		_, _ = rand.Read(b)
		path = filepath.Join(s.keysDir, "k"+hex.EncodeToString(b)+".key")
		var err error
		f, err = os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if err == nil {
			break
		}
		if !os.IsExist(err) {
			return "", nil, fmt.Errorf("cred: %w", err)
		}
		f = nil
	}
	if f == nil {
		return "", nil, errors.New("cred: cannot create key file")
	}
	_, werr := f.WriteString(pemText)
	if cerr := f.Close(); werr == nil {
		werr = cerr
	}
	if werr != nil {
		os.Remove(path)
		return "", nil, fmt.Errorf("cred: %w", werr)
	}
	var once sync.Once
	return path, func() { once.Do(func() { _ = os.Remove(path) }) }, nil
}

var errBadIdentity = errors.New("invalid identity")

// Identity 實作 git.IdentityProvider：沒有設定時是 <owner> 與 <owner>@webos.local。
func (s *Store) Identity(ctx context.Context, owner string) (string, string, error) {
	var name, email string
	err := s.db.QueryRowContext(ctx, `SELECT name, email FROM identities WHERE owner = ?`, owner).Scan(&name, &email)
	if errors.Is(err, sql.ErrNoRows) {
		return owner, owner + "@webos.local", nil
	}
	if err != nil {
		return "", "", fmt.Errorf("cred: %w", err)
	}
	return name, email, nil
}

// ErrInvalidIdentity 是 SetIdentity 的驗證錯誤。
var ErrInvalidIdentity = errBadIdentity

// SetIdentity 儲存 owner 的作者身分。
func (s *Store) SetIdentity(ctx context.Context, owner, name, email string) error {
	name, email = strings.TrimSpace(name), strings.TrimSpace(email)
	if name == "" || len(name) > 200 || hasControl(name) || strings.ContainsAny(name, "<>") {
		return fmt.Errorf("%w: name must be 1-200 characters without control characters or <>", errBadIdentity)
	}
	at := strings.IndexByte(email, '@')
	if email == "" || len(email) > 254 || hasControl(email) || strings.ContainsAny(email, "<> ") || at < 1 || at == len(email)-1 {
		return fmt.Errorf("%w: email is not valid", errBadIdentity)
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO identities (owner, name, email, updated) VALUES (?,?,?,?)
		ON CONFLICT(owner) DO UPDATE SET name = excluded.name, email = excluded.email, updated = excluded.updated`,
		owner, name, email, s.now().Unix())
	if err != nil {
		return fmt.Errorf("cred: %w", err)
	}
	return nil
}

var (
	_ git.CredentialProvider = (*Store)(nil)
	_ git.IdentityProvider   = (*Store)(nil)
)
