package cred

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"syscall"
)

// EnvSecretKey 是提供主金鑰的環境變數（base64，解碼後 32 位元組）。
const EnvSecretKey = "WEBOS_GIT_SECRET_KEY"

const keyLen = 32

// ErrDecrypt 表示密文無法解密：金鑰錯誤或資料遭竄改。刻意不區分兩者，也不帶任何內容。
var ErrDecrypt = errors.New("cred: cannot decrypt secret (wrong key or tampered data)")

// Box 以 AES-256-GCM 加解密小型密文；每個密文使用隨機 nonce，並以 aad 綁定用途（防止把密文換到別的資料列）。
type Box struct {
	aead cipher.AEAD
}

// NewBox 以 32 位元組金鑰建立 Box。
func NewBox(key []byte) (*Box, error) {
	if len(key) != keyLen {
		return nil, fmt.Errorf("cred: master key must be %d bytes", keyLen)
	}
	blk, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	g, err := cipher.NewGCM(blk)
	if err != nil {
		return nil, err
	}
	return &Box{aead: g}, nil
}

// Seal 回傳 nonce‖密文。
func (b *Box) Seal(plain, aad []byte) ([]byte, error) {
	nonce := make([]byte, b.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return b.aead.Seal(nonce, nonce, plain, aad), nil
}

// Open 解密 Seal 的輸出。
func (b *Box) Open(sealed, aad []byte) ([]byte, error) {
	n := b.aead.NonceSize()
	if len(sealed) < n+b.aead.Overhead() {
		return nil, ErrDecrypt
	}
	plain, err := b.aead.Open(nil, sealed[:n], sealed[n:], aad)
	if err != nil {
		return nil, ErrDecrypt
	}
	return plain, nil
}

// LoadBox 取得主金鑰：環境變數 WEBOS_GIT_SECRET_KEY 優先；否則讀 <dataDir>/git/secret.key，
// 不存在時產生（0600）。檔案若群組／其他人可讀則拒絕（fail closed）。getenv 為 nil 時用 os.Getenv。
func LoadBox(dataDir string, getenv func(string) string) (*Box, error) {
	if getenv == nil {
		getenv = os.Getenv
	}
	if v := strings.TrimSpace(getenv(EnvSecretKey)); v != "" {
		key, err := decodeKey(v)
		if err != nil {
			return nil, fmt.Errorf("cred: %s: %w", EnvSecretKey, err)
		}
		return NewBox(key)
	}
	dir := filepath.Join(dataDir, "git")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("cred: %w", err)
	}
	path := filepath.Join(dir, "secret.key")
	key, err := readKeyFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		key, err = createKeyFile(path)
	}
	if err != nil {
		return nil, err
	}
	return NewBox(key)
}

func decodeKey(s string) ([]byte, error) {
	for _, enc := range []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding, base64.URLEncoding, base64.RawURLEncoding} {
		if b, err := enc.DecodeString(s); err == nil && len(b) == keyLen {
			return b, nil
		}
	}
	return nil, fmt.Errorf("expected base64 of %d bytes", keyLen)
}

func readKeyFile(path string) ([]byte, error) {
	f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if !st.Mode().IsRegular() {
		return nil, fmt.Errorf("cred: %s is not a regular file", path)
	}
	if st.Mode().Perm()&0o077 != 0 {
		return nil, fmt.Errorf("cred: %s is accessible by group or others (mode %o); refusing to use it, chmod 600", path, st.Mode().Perm())
	}
	buf := make([]byte, 256)
	n, _ := f.Read(buf)
	key, err := decodeKey(strings.TrimSpace(string(buf[:n])))
	if err != nil {
		return nil, fmt.Errorf("cred: %s: %w", path, err)
	}
	return key, nil
}

func createKeyFile(path string) ([]byte, error) {
	key := make([]byte, keyLen)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if errors.Is(err, fs.ErrExist) {
		return readKeyFile(path) // 另一個行程剛建立
	}
	if err != nil {
		return nil, fmt.Errorf("cred: %w", err)
	}
	_, werr := f.WriteString(base64.StdEncoding.EncodeToString(key) + "\n")
	if cerr := f.Close(); werr == nil {
		werr = cerr
	}
	if werr != nil {
		os.Remove(path)
		return nil, fmt.Errorf("cred: %w", werr)
	}
	return key, nil
}
