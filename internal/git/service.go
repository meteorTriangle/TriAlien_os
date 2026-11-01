package git

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"

	"webos/internal/common"
	"webos/internal/git/safe"
	"webos/internal/vfs"
)

const (
	defaultFileLimit  = 16 << 20
	defaultDiffLimit  = 2 << 20
	defaultStageLimit = 5000
)

// Principal 是呼叫者身分。
type Principal = common.Principal

// Config 是 Service 的設定（由 common.GitConfig 與資料目錄組成）。
type Config struct {
	Binary            string
	AllowHTTP         bool
	AllowPrivateHosts bool
	// MaxOutput 是單次 git 呼叫收集輸出的上限（位元組）。
	MaxOutput      int64
	OpTimeout      time.Duration
	NetworkTimeout time.Duration
	// Home、KnownHosts、Askpass 傳給 safe.Runner。
	Home       string
	KnownHosts string
	Askpass    string
}

// ConfigFrom 從全域設定建立 Config；dataDir 用來決定 git 的 HOME 與 known_hosts。
func ConfigFrom(c common.GitConfig, dataDir string) Config {
	return Config{
		Binary: c.Binary, AllowHTTP: c.AllowHTTP, AllowPrivateHosts: c.AllowPrivateHosts,
		MaxOutput: int64(c.MaxOutputMB) << 20, OpTimeout: c.OpTimeout, NetworkTimeout: c.NetworkTimeout,
		Home:       filepath.Join(dataDir, "git", "home"),
		KnownHosts: filepath.Join(dataDir, "git", "known_hosts"),
	}
}

// Service 是 repo 操作的入口。Creds 與 Identity 可在建立後替換（整合憑證儲存時）。
type Service struct {
	VFS      *vfs.VFS
	Runner   *safe.Runner
	Creds    CredentialProvider
	Identity IdentityProvider
	Logger   *slog.Logger
	cfg      Config
}

// New 建立 Service；會建立 git 的 HOME 目錄（0700）。
func New(v *vfs.VFS, cfg Config, logger *slog.Logger) (*Service, error) {
	if cfg.Home != "" {
		if err := os.MkdirAll(cfg.Home, 0o700); err != nil {
			return nil, err
		}
		if err := os.Chmod(cfg.Home, 0o700); err != nil {
			return nil, err
		}
	}
	if cfg.KnownHosts != "" {
		if err := os.MkdirAll(filepath.Dir(cfg.KnownHosts), 0o700); err != nil {
			return nil, err
		}
	}
	if logger == nil {
		logger = slog.New(slog.NewTextHandler(io.Discard, nil))
	}
	r := safe.NewRunner(cfg.Home)
	if cfg.Binary != "" {
		r.GitPath = cfg.Binary
	}
	r.KnownHosts = cfg.KnownHosts
	r.Askpass = cfg.Askpass
	r.AllowHTTPPlain = cfg.AllowHTTP
	if cfg.OpTimeout > 0 {
		r.Timeout = cfg.OpTimeout
	}
	if cfg.MaxOutput > 0 {
		r.MaxOutput = cfg.MaxOutput
	}
	return &Service{VFS: v, Runner: r, Creds: NoCredentials{}, Identity: DefaultIdentity{}, Logger: logger, cfg: cfg}, nil
}

// DefaultIdentity 是沒有身分儲存時的預設：name=<id>、email=<id>@webos.local。
type DefaultIdentity struct{}

func (DefaultIdentity) Identity(_ context.Context, owner string) (string, string, error) {
	return owner, owner + "@webos.local", nil
}

func (s *Service) policy() safe.RemotePolicy {
	return safe.RemotePolicy{AllowHTTP: s.cfg.AllowHTTP, AllowPrivateHosts: s.cfg.AllowPrivateHosts, AllowLocal: true}
}

// repo 是一次請求中已解析並檢查過權限的 repo。
type repo struct {
	s     *Service
	p     common.Principal
	vpath string
	dir   string
	root  string
	write bool
}

// open 解析 repo 並做設定／結構檢查（結果有快取）；任何會執行 git 的操作都從這裡進入。
func (s *Service) open(ctx context.Context, p common.Principal, vpath string, write bool) (*repo, error) {
	r, err := s.openRaw(ctx, p, vpath, write)
	if err != nil {
		return nil, err
	}
	if err := r.fail(safe.CheckRepo(ctx, s.Runner, r.dir, r.root)); err != nil {
		return nil, err
	}
	return r, nil
}

// openRaw 只解析路徑與權限，不檢查 repo 內容（init 與 quarantine 使用）。
func (s *Service) openRaw(ctx context.Context, p common.Principal, vpath string, write bool) (*repo, error) {
	vpath = strings.TrimSpace(vpath)
	if vpath == "" {
		return nil, badRequest("repo is required")
	}
	dir, root, err := s.VFS.RealDir(ctx, p, vpath, write)
	if err != nil {
		return nil, mapError(err, scrubber{})
	}
	return &repo{s: s, p: p, vpath: vpath, dir: dir, root: root, write: write}, nil
}

func (r *repo) scrub() scrubber { return scrubber{dir: r.dir, root: r.root, vpath: r.vpath} }

func (r *repo) fail(err error) error { return mapError(err, r.scrub()) }

func (r *repo) opts() safe.Opts {
	return safe.Opts{Dir: r.dir, Root: r.root, Timeout: r.s.cfg.OpTimeout, MaxOutput: r.s.cfg.MaxOutput}
}

// git 執行一個本機 git 命令；錯誤已轉成 *Error。
func (r *repo) git(ctx context.Context, args ...string) (safe.Result, error) {
	return r.gitOpts(ctx, r.opts(), args...)
}

func (r *repo) gitOpts(ctx context.Context, o safe.Opts, args ...string) (safe.Result, error) {
	res, err := r.s.Runner.Run(ctx, o, args...)
	if err != nil {
		// git 把衝突與「nothing to commit」之類的訊息印在 stdout；分類與 detail 需要看到它。
		var ee *safe.ExitError
		if errors.As(err, &ee) && len(res.Stdout) > 0 {
			cp := *ee
			cp.Stderr = strings.TrimSpace(cp.Stderr + "\n" + truncate(string(res.Stdout), 4096))
			err = &cp
		}
		return res, r.fail(err)
	}
	return res, nil
}

// text 執行 git 並回傳去掉結尾換行的標準輸出。
func (r *repo) text(ctx context.Context, args ...string) (string, error) {
	res, err := r.git(ctx, args...)
	if err != nil {
		return "", err
	}
	return strings.TrimRight(string(res.Stdout), "\r\n"), nil
}

// writeEnv 回傳 commit／tag／merge 等會建立物件的操作所需的作者身分環境變數。
func (r *repo) writeEnv(ctx context.Context) ([]string, error) {
	name, email := r.p.UserID, r.p.UserID+"@webos.local"
	if r.s.Identity != nil {
		n, e, err := r.s.Identity.Identity(ctx, r.p.UserID)
		if err != nil {
			return nil, &Error{Code: CodeInternal, Message: "cannot load git identity"}
		}
		if validIdentPart(n) && n != "" {
			name = n
		}
		if validIdentPart(e) && e != "" && !strings.ContainsAny(e, "<>") {
			email = e
		}
	}
	return []string{"GIT_AUTHOR_NAME=" + name, "GIT_AUTHOR_EMAIL=" + email, "GIT_COMMITTER_NAME=" + name, "GIT_COMMITTER_EMAIL=" + email}, nil
}

func validIdentPart(s string) bool {
	if len(s) > 256 {
		return false
	}
	for _, c := range s {
		if c < 0x20 || c == 0x7f {
			return false
		}
	}
	return !strings.ContainsAny(s, "\x00")
}

// writeOpts 是會建立 commit 物件的操作用的選項（帶身分）。
func (r *repo) writeOpts(ctx context.Context) (safe.Opts, error) {
	env, err := r.writeEnv(ctx)
	if err != nil {
		return safe.Opts{}, err
	}
	o := r.opts()
	o.Env = env
	return o, nil
}

// gitDir 回傳 .git 目錄的實體路徑（驗證 gitfile 在 volume 內）。
func (r *repo) gitDir() (string, bool, error) {
	gd, bare, err := safe.GitDir(r.dir, r.root)
	if err != nil {
		return "", false, r.fail(err)
	}
	return gd, bare, nil
}
