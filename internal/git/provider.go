package git

import (
	"context"

	"webos/internal/git/safe"
)

// Auth 是一次遠端操作取得的驗證資料。呼叫端用完必須呼叫 Cleanup（刪除暫存的私鑰檔）。
type Auth struct {
	// Cred 是 HTTPS 帳密（交給 safe.Opts.Cred）；沒有時為 nil。
	Cred *safe.Credential
	// SSHKeyPath 是 0600 的暫存私鑰檔（交給 safe.Opts.SSHKey）；沒有時為空。
	SSHKeyPath string
	// Cleanup 不為 nil 時，操作結束後必須呼叫。
	Cleanup func()
}

// CredentialProvider 由憑證儲存（internal/git/cred）實作，供 git 操作與同步取得驗證資料。
// credentialID 為空表示不使用憑證（公開 repo）。實作必須：
//   - 只回傳屬於 owner 的憑證；
//   - 只在 https-token 憑證的 host 與 remoteHost 相同時回傳帳密；
//   - 不把密鑰寫入日誌或錯誤訊息。
type CredentialProvider interface {
	Resolve(ctx context.Context, owner, credentialID, remoteHost, kind string) (Auth, error)
}

// IdentityProvider 回傳使用者的 git 作者身分（commit 時以 GIT_AUTHOR_*／GIT_COMMITTER_* 傳入）。
type IdentityProvider interface {
	Identity(ctx context.Context, owner string) (name, email string, err error)
}

// NoCredentials 是沒有憑證儲存時的預設實作：只能存取公開 repo。
type NoCredentials struct{}

func (NoCredentials) Resolve(context.Context, string, string, string, string) (Auth, error) {
	return Auth{}, nil
}
