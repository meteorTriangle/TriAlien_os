// Package safe 是 git-service 唯一允許呼叫 `git` 的地方。
//
// 威脅模型：repo 目錄在使用者可寫的 volume 內，所以 .git/config、.git/hooks、.gitattributes、alternates
// 都可能是惡意的；遠端 repo 與其 .gitmodules 也不可信。防線分三層，缺一不可：
//  1. 乾淨的環境與固定的命令列設定（-c 優先於 repo 設定）：停用 hooks、fsmonitor、pager、editor、credential helper、
//     外部 diff／textconv、非白名單的傳輸協定（ext::、fd::…）、gc 自動維護與 gpg。
//  2. repo 設定白名單（CheckRepo）：命令列蓋不掉的機制（filter.*.clean／smudge、diff.*.command、merge.*.driver、
//     alias、include、remote.*.uploadpack、core.worktree…）只要出現在 repo 設定中就拒絕執行，而不是嘗試過濾。
//  3. 輸入驗證：遠端網址（ValidateRemote）、ref／revision／路徑（names.go）不得以 `-` 開頭，一律以參數陣列傳遞，不經 shell。
package safe

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

const (
	DefaultTimeout   = 2 * time.Minute
	DefaultMaxOutput = 64 << 20
)

var (
	ErrOutputTooLarge = errors.New("git: output exceeds the size limit")
	ErrTimeout        = errors.New("git: operation timed out")
)

// Runner 以固定的安全設定執行 git。零值不可用，請用 NewRunner。
type Runner struct {
	// GitPath 預設 "git"。
	GitPath string
	// Home 是 git 的 HOME（必須存在且只有服務帳號可寫）；全域設定一律不讀，這裡只放 known_hosts 之類的狀態。
	Home string
	// KnownHosts 是 ssh 的 known_hosts 檔案（TOFU：第一次見到的主機金鑰會被記下，之後變更會拒絕）。
	KnownHosts string
	// Askpass 是 GIT_ASKPASS 要執行的程式（通常是 git-service 自己；它在 WEBOS_GIT_ASKPASS=1 時只印出環境變數中的帳密）。
	Askpass string
	// AllowHTTPPlain 允許 http://（預設只允許 https 與 ssh）。
	AllowHTTPPlain bool
	// Timeout 與 MaxOutput 是預設上限，可由 Opts 覆寫。
	Timeout   time.Duration
	MaxOutput int64
}

// NewRunner 回傳套用預設值的 Runner。
func NewRunner(home string) *Runner {
	return &Runner{GitPath: "git", Home: home, Timeout: DefaultTimeout, MaxOutput: DefaultMaxOutput}
}

// Credential 是這一次執行要提供給 git 的 HTTPS 帳密（只透過該行程的環境變數傳遞，不寫入檔案或命令列）。
type Credential struct {
	Username string
	Secret   string
	// Host 不為空時，askpass 只回答提示中網址的主機與它相同的帳密請求：伺服器把請求導向別的主機時，
	// git 會在新主機上再次詢問帳密，沒有這個限制的 askpass 會把權杖交出去。
	Host string
}

// Opts 是單次執行的選項。
type Opts struct {
	// Dir 是 repo 的工作目錄（已由 VFS 解析並驗證權限的實體路徑）。Bare repo 則是 repo 目錄本身。
	Dir string
	// Root 是 Dir 所在 volume 的實體根目錄：alternates、gitfile 這類由 repo 內容指出的路徑必須在其中。
	Root string
	// NoRepo 為 true 時 Dir 還不是 repo（clone、init），略過 repo 檢查；Dir 仍是工作目錄。
	NoRepo bool
	// Network 允許遠端傳輸（https、ssh；AllowLocal 時另加 file）。
	Network bool
	// AllowLocal 允許 file 傳輸（來源必須是呼叫端已用 VFS 驗證過的實體路徑）。
	AllowLocal bool
	// SSHKey 是私鑰檔案的路徑（由呼叫端建立 0600 暫存檔，用完刪除）；空字串表示不使用金鑰。
	SSHKey string
	// Cred 是 HTTPS 帳密；空表示沒有。
	Cred *Credential
	// Stdin 為 git 的標準輸入（例如 `git apply` 的 patch）。
	Stdin io.Reader
	// Stdout 不為 nil 時串流輸出（不計入 MaxOutput，由呼叫端自行限制）；否則收集到 Result.Stdout。
	Stdout io.Writer
	// Stderr 不為 nil 時，git 的標準錯誤（例如 --progress 的進度）會同時串流給它；Result.Stderr 仍照常收集。
	Stderr io.Writer
	// Env 是額外的環境變數，鍵必須以 GIT_AUTHOR_、GIT_COMMITTER_ 開頭（commit 身分），其餘會被拒絕。
	Env       []string
	Timeout   time.Duration
	MaxOutput int64
}

// Result 是執行結果。
type Result struct {
	Stdout   []byte
	Stderr   string
	ExitCode int
}

// ExitError 是 git 以非零狀態結束。
type ExitError struct {
	Args     []string
	ExitCode int
	Stderr   string
}

func (e *ExitError) Error() string {
	msg := strings.TrimSpace(e.Stderr)
	if len(msg) > 2000 {
		msg = msg[:2000] + "…"
	}
	return fmt.Sprintf("git %s: exit %d: %s", strings.Join(e.Args, " "), e.ExitCode, msg)
}

// hardening 是每次都放在命令列最前面的設定；命令列的 -c 優先於任何 repo 設定。
func (r *Runner) hardening(o Opts) []string {
	cfg := []string{
		"core.hooksPath=/dev/null",
		"core.fsmonitor=false",
		"core.untrackedCache=false",
		"core.pager=cat",
		"core.editor=true",
		"core.askPass=",
		"core.sshCommand=" + r.sshCommand(o),
		"core.gitProxy=",
		"core.attributesFile=/dev/null",
		"core.excludesFile=/dev/null",
		"credential.helper=",
		"gc.auto=0",
		"gc.autoDetach=false",
		"maintenance.auto=false",
		"commit.gpgSign=false",
		"tag.gpgSign=false",
		"push.gpgSign=false",
		"gpg.program=false",
		"submodule.recurse=false",
		"fetch.recurseSubmodules=false",
		"transfer.fsckObjects=true",
		"advice.detachedHead=false",
		"color.ui=false",
		"core.quotePath=false",
		"protocol.allow=never",
		"protocol.ext.allow=never",
		"protocol.fd.allow=never",
		"protocol.git.allow=never",
	}
	if o.Network {
		cfg = append(cfg, "protocol.https.allow=always", "protocol.ssh.allow=always")
		if r.AllowHTTPPlain {
			cfg = append(cfg, "protocol.http.allow=always")
		}
		if o.AllowLocal {
			cfg = append(cfg, "protocol.file.allow=always")
		}
	}
	if o.Dir != "" {
		cfg = append(cfg, "safe.directory="+o.Dir)
	}
	args := make([]string, 0, len(cfg)*2+1)
	for _, c := range cfg {
		args = append(args, "-c", c)
	}
	return append(args, "--no-pager", "--no-optional-locks")
}

func (r *Runner) sshCommand(o Opts) string {
	parts := []string{"ssh", "-F", "/dev/null", "-o", "BatchMode=yes", "-o", "IdentityAgent=none",
		"-o", "ProxyCommand=none", "-o", "PermitLocalCommand=no", "-o", "ConnectTimeout=20",
		"-o", "StrictHostKeyChecking=accept-new"}
	if r.KnownHosts != "" && shellSafe(r.KnownHosts) {
		parts = append(parts, "-o", "UserKnownHostsFile="+r.KnownHosts)
	}
	if o.SSHKey != "" && shellSafe(o.SSHKey) {
		parts = append(parts, "-o", "IdentitiesOnly=yes", "-i", o.SSHKey)
	}
	return strings.Join(parts, " ")
}

// shellSafe：GIT_SSH_COMMAND 會被 shell 切字，路徑只允許不含空白與 shell 特殊字元的內容。
func shellSafe(s string) bool {
	for _, c := range s {
		switch {
		case c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z', c >= '0' && c <= '9', strings.ContainsRune("/._-=+,:@", c):
		default:
			return false
		}
	}
	return s != ""
}

func (r *Runner) env(o Opts) ([]string, error) {
	home := r.Home
	if home == "" {
		home = os.TempDir()
	}
	env := []string{
		"PATH=/usr/local/bin:/usr/bin:/bin",
		"HOME=" + home,
		"LC_ALL=C",
		"LANG=C",
		"GIT_CONFIG_NOSYSTEM=1",
		"GIT_CONFIG_GLOBAL=/dev/null",
		"GIT_ATTR_NOSYSTEM=1",
		"GIT_TERMINAL_PROMPT=0",
		"GIT_PAGER=cat",
		"GIT_EDITOR=true",
		"GIT_SEQUENCE_EDITOR=true",
		"GIT_MERGE_AUTOEDIT=no",
		"GIT_ASKPASS=true",
		"SSH_ASKPASS=true",
		"GIT_OPTIONAL_LOCKS=0",
	}
	allowed := "https:ssh"
	if r.AllowHTTPPlain {
		allowed = "https:http:ssh"
	}
	if !o.Network {
		allowed = ""
	} else if o.AllowLocal {
		allowed += ":file"
	}
	env = append(env, "GIT_ALLOW_PROTOCOL="+allowed)
	if o.Dir != "" {
		// 不往上層目錄搜尋 repo：Dir 就是 repo。
		env = append(env, "GIT_CEILING_DIRECTORIES="+filepath.Dir(filepath.Clean(o.Dir)))
	}
	if o.Cred != nil {
		if r.Askpass == "" {
			return nil, errors.New("git: credential requested but no askpass helper is configured")
		}
		env = append(env, "GIT_ASKPASS="+r.Askpass, "WEBOS_GIT_ASKPASS=1",
			"WEBOS_GIT_USER="+o.Cred.Username, "WEBOS_GIT_SECRET="+o.Cred.Secret, "WEBOS_GIT_HOST="+o.Cred.Host)
	}
	for _, e := range o.Env {
		k, _, ok := strings.Cut(e, "=")
		if !ok || !(strings.HasPrefix(k, "GIT_AUTHOR_") || strings.HasPrefix(k, "GIT_COMMITTER_")) {
			return nil, fmt.Errorf("git: environment variable %q is not allowed", k)
		}
		env = append(env, e)
	}
	return env, nil
}

// Run 執行 `git <hardening> <args…>`。args 不含 "git"，且必須是已驗證的參數（見 names.go）。
func (r *Runner) Run(ctx context.Context, o Opts, args ...string) (Result, error) {
	if len(args) == 0 {
		return Result{}, errors.New("git: no command")
	}
	if o.Dir != "" && !o.NoRepo {
		if err := CheckRepo(ctx, r, o.Dir, o.Root); err != nil {
			return Result{}, err
		}
	}
	env, err := r.env(o)
	if err != nil {
		return Result{}, err
	}
	timeout := firstDur(o.Timeout, r.Timeout, DefaultTimeout)
	limit := o.MaxOutput
	if limit <= 0 {
		limit = r.MaxOutput
	}
	if limit <= 0 {
		limit = DefaultMaxOutput
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	gitPath := r.GitPath
	if gitPath == "" {
		gitPath = "git"
	}
	args = withDiffSafety(args)
	full := append(r.hardening(o), args...)
	cmd := exec.CommandContext(ctx, gitPath, full...)
	cmd.Dir = o.Dir
	cmd.Env = env
	cmd.Stdin = o.Stdin
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	cmd.WaitDelay = 2 * time.Second

	var out limitedBuffer
	out.limit = limit
	var errBuf limitedBuffer
	errBuf.limit = 64 << 10
	errBuf.truncate = true
	if o.Stdout != nil {
		cmd.Stdout = o.Stdout
	} else {
		cmd.Stdout = &out
	}
	if o.Stderr != nil {
		cmd.Stderr = io.MultiWriter(&errBuf, o.Stderr)
	} else {
		cmd.Stderr = &errBuf
	}
	runErr := cmd.Run()
	res := Result{Stdout: out.buf.Bytes(), Stderr: errBuf.buf.String()}
	switch {
	case out.exceeded:
		return res, ErrOutputTooLarge
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		return res, ErrTimeout
	case ctx.Err() != nil:
		return res, ctx.Err()
	}
	var ee *exec.ExitError
	if errors.As(runErr, &ee) {
		res.ExitCode = ee.ExitCode()
		return res, &ExitError{Args: args, ExitCode: res.ExitCode, Stderr: res.Stderr}
	}
	return res, runErr
}

func firstDur(ds ...time.Duration) time.Duration {
	for _, d := range ds {
		if d > 0 {
			return d
		}
	}
	return 0
}

// limitedBuffer 超過上限時回傳錯誤（使 git 因寫入失敗而結束）；truncate 為 true 時改為靜默丟棄多餘內容。
type limitedBuffer struct {
	buf      bytes.Buffer
	limit    int64
	truncate bool
	exceeded bool
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if int64(b.buf.Len()+len(p)) > b.limit {
		if b.truncate {
			room := int(b.limit) - b.buf.Len()
			if room > 0 {
				b.buf.Write(p[:room])
			}
			return len(p), nil
		}
		b.exceeded = true
		return 0, ErrOutputTooLarge
	}
	return b.buf.Write(p)
}

// RunAskpassIfRequested 讓 git-service 的 main 在啟動最前面呼叫：當它被 git 當成 GIT_ASKPASS 執行
// （環境變數 WEBOS_GIT_ASKPASS=1）時，依提示文字印出帳號或密碼並回傳 true，呼叫端應立刻結束。
func RunAskpassIfRequested(args []string, getenv func(string) string, out io.Writer) bool {
	if getenv("WEBOS_GIT_ASKPASS") != "1" {
		return false
	}
	prompt := ""
	if len(args) > 1 {
		prompt = strings.ToLower(args[1])
	}
	if want := getenv("WEBOS_GIT_HOST"); want != "" && !promptHostMatches(prompt, want) {
		return true // 提示的主機不是這組帳密登記的主機：不回答
	}
	switch {
	case strings.HasPrefix(prompt, "username"):
		fmt.Fprintln(out, getenv("WEBOS_GIT_USER"))
	case strings.HasPrefix(prompt, "password"):
		fmt.Fprintln(out, getenv("WEBOS_GIT_SECRET"))
	default:
		// 其他提示（例如 ssh 的 passphrase、主機金鑰確認）一律不回答。
	}
	return true
}

// promptHostMatches 檢查 git 的提示（例如 "password for 'https://user@host:8080/path': "）中網址的主機是否為 want。
func promptHostMatches(prompt, want string) bool {
	i := strings.IndexByte(prompt, '\'')
	if i < 0 {
		return false
	}
	j := strings.IndexByte(prompt[i+1:], '\'')
	if j < 0 {
		return false
	}
	u, err := url.Parse(prompt[i+1 : i+1+j])
	return err == nil && strings.EqualFold(u.Hostname(), want)
}

// withDiffSafety 對會產生 diff 的子命令加上 --no-ext-diff 與 --no-textconv：外部 diff 與 textconv 都是設定中的程式。
// （命令列無法用 -c 清除 diff.external：空值會被當成要執行的命令。）
func withDiffSafety(args []string) []string {
	switch args[0] {
	case "diff", "log", "show", "format-patch", "whatchanged", "stash":
		if args[0] == "stash" && (len(args) < 2 || (args[1] != "show" && args[1] != "list")) {
			return args
		}
		if args[0] == "stash" {
			return append([]string{args[0], args[1], "--no-ext-diff", "--no-textconv"}, args[2:]...)
		}
		return append([]string{args[0], "--no-ext-diff", "--no-textconv"}, args[1:]...)
	}
	return args
}
