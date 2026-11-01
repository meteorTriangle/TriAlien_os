package safe

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
)

// UnsafeRepoError 表示 repo 的設定或結構含有可能執行程式碼或讀取 volume 之外檔案的項目。
// API 層應把 Reason 原樣顯示給使用者，並提供 Quarantine 作為明確的修復動作。
type UnsafeRepoError struct {
	Dir    string
	File   string // 相對於 repo 的檔案，例如 ".git/config"
	Key    string // 設定鍵（若適用）
	Value  string
	Reason string
}

func (e *UnsafeRepoError) Error() string {
	if e.Key != "" {
		return fmt.Sprintf("unsafe repository: %s: %s = %q: %s", e.File, e.Key, e.Value, e.Reason)
	}
	return fmt.Sprintf("unsafe repository: %s: %s", e.File, e.Reason)
}

// ConfigEntry 是 `git config --list -z` 的一筆。
type ConfigEntry struct {
	Key   string // section[.subsection].name，section 與 name 小寫、subsection 保持原樣
	Value string
}

type cfgKey struct{ section, sub, name string }

func splitKey(key string) cfgKey {
	first := strings.IndexByte(key, '.')
	last := strings.LastIndexByte(key, '.')
	if first < 0 {
		return cfgKey{name: key}
	}
	if first == last {
		return cfgKey{section: key[:first], name: key[first+1:]}
	}
	return cfgKey{section: key[:first], sub: key[first+1 : last], name: key[last+1:]}
}

// allowedCore 是 core.* 中沒有執行程式碼或存取外部路徑風險的項目。
var allowedCore = map[string]bool{
	"repositoryformatversion": true, "filemode": true, "bare": true, "logallrefupdates": true, "ignorecase": true,
	"precomposeunicode": true, "symlinks": true, "autocrlf": true, "safecrlf": true, "eol": true, "quotepath": true,
	"whitespace": true, "longpaths": true, "sparsecheckout": true, "sparsecheckoutcone": true, "protecthfs": true,
	"protectntfs": true, "trustctime": true, "checkstat": true, "commentchar": true, "abbrev": true, "preloadindex": true,
	"compression": true, "loosecompression": true, "bigfilethreshold": true, "splitindex": true, "ignorestat": true,
}

// 其他 section 的白名單：section -> 允許的 name（sub 為空）；帶 subsection 的 section 另列。
var allowedPlain = map[string]map[string]bool{
	"extensions": {"objectformat": true, "worktreeconfig": true, "preciousobjects": true, "partialclone": true, "noop": true},
	"user":       {"name": true, "email": true, "useconfigonly": true},
	"init":       {"defaultbranch": true},
	"pull":       {"rebase": true, "ff": true},
	"push":       {"default": true, "autosetupremote": true, "followtags": true},
	"fetch":      {"prune": true, "prunetags": true, "parallel": true, "writecommitgraph": true},
	"merge":      {"ff": true, "conflictstyle": true, "renames": true, "verbosity": true, "stat": true},
	"diff":       {"algorithm": true, "renames": true, "context": true, "colormoved": true, "ignoresubmodules": true, "mnemonicprefix": true, "noprefix": true},
	"rebase":     {"autosquash": true, "autostash": true, "updaterefs": true},
	"rerere":     {"enabled": true},
	"status":     {"showuntrackedfiles": true, "branch": true, "short": true},
	"log":        {"date": true, "decorate": true, "showsignature": false},
	"gc":         {"auto": true, "autodetach": true, "pruneexpire": true, "reflogexpire": true},
	"pack":       {"threads": true, "windowmemory": true, "compression": true},
	"index":      {"version": true, "threads": true},
	"feature":    {"manyfiles": true},
	"tag":        {"sort": true},
	"branch":     {"sort": true, "autosetupmerge": true, "autosetuprebase": true},
}

// allowedSub：section.<subsection>.name 的白名單。
var allowedSub = map[string]map[string]bool{
	"remote":    {"url": true, "pushurl": true, "fetch": true, "push": true, "tagopt": true, "prune": true, "prunetags": true, "mirror": true, "promisor": true, "partialclonefilter": true, "skipdefaultupdate": true, "skipfetchall": true},
	"branch":    {"remote": true, "merge": true, "rebase": true, "description": true, "pushremote": true, "mergeoptions": true},
	"submodule": {"url": true, "active": true, "branch": true, "fetchrecursesubmodules": true, "ignore": true, "update": true},
}

// configAllowed 判斷一筆設定是否可接受；回傳空字串表示接受，否則是拒絕原因。
func configAllowed(e ConfigEntry) string {
	k := splitKey(e.Key)
	val := e.Value
	switch k.section {
	case "core":
		if k.sub != "" {
			return "unknown core subsection"
		}
		if !allowedCore[k.name] {
			switch k.name {
			case "hookspath", "fsmonitor", "sshcommand", "gitproxy", "pager", "editor", "askpass", "worktree", "attributesfile",
				"excludesfile", "alternaterefscommand", "alternaterefsprefixes", "untrackedcache":
				return "core." + k.name + " can run programs or read files outside the repository"
			}
			return "core." + k.name + " is not on the allow-list"
		}
		return ""
	case "remote":
		if k.sub == "" || !allowedSub["remote"][k.name] {
			return "remote option is not allowed (uploadpack, receivepack, vcs and proxy run programs)"
		}
		if k.name == "url" || k.name == "pushurl" {
			if err := checkStoredURL(val); err != nil {
				return err.Error()
			}
		}
		return ""
	case "submodule":
		if k.sub == "" || !allowedSub["submodule"][k.name] {
			return "submodule option is not allowed"
		}
		if k.name == "url" {
			if err := checkStoredURL(val); err != nil {
				return err.Error()
			}
		}
		if k.name == "update" && val != "checkout" && val != "rebase" && val != "merge" && val != "none" {
			return "submodule.update must not be a command"
		}
		return ""
	case "branch":
		if k.sub != "" {
			if allowedSub["branch"][k.name] {
				if k.name == "remote" || k.name == "pushremote" || k.name == "merge" {
					if strings.HasPrefix(val, "-") {
						return "value must not start with '-'"
					}
				}
				return ""
			}
			return "branch option is not allowed"
		}
	}
	if k.sub == "" {
		if names, ok := allowedPlain[k.section]; ok && names[k.name] {
			return ""
		}
	}
	return k.section + " option is not on the allow-list"
}

// checkStoredURL：repo 設定中的遠端網址必須通過與使用者輸入相同的檢查（不含本機路徑解析）。
func checkStoredURL(u string) error {
	if u == "" {
		return errors.New("empty url")
	}
	// 設定裡可能存相對於 volume 的路徑（本機 bare repo 的 origin）；它們不會被 git 當成程式執行，
	// 只要不是 transport helper（foo::bar）、不是以 '-' 開頭即可。真正的存取檢查在 ValidateRemote。
	if strings.HasPrefix(u, "-") || strings.Contains(u, "::") {
		return errors.New("remote url uses a transport helper or looks like an option")
	}
	if strings.Contains(u, "://") {
		if _, err := ValidateRemote(u, RemotePolicy{AllowHTTP: true, AllowPrivateHosts: true}); err != nil {
			return err
		}
	}
	return nil
}

type cacheEntry struct {
	sig string
	err error
}

var checkCache sync.Map // gitDir -> cacheEntry

// GitDir 找出 dir 的 .git 目錄；bare 為 true 表示 dir 本身就是 bare repo。
// .git 為檔案（gitfile）時，指向的目錄必須在 root 之下。
func GitDir(dir, root string) (gitDir string, bare bool, err error) {
	dotgit := filepath.Join(dir, ".git")
	fi, lerr := os.Lstat(dotgit)
	switch {
	case lerr == nil && fi.Mode()&os.ModeSymlink != 0:
		return "", false, &UnsafeRepoError{Dir: dir, File: ".git", Reason: ".git is a symbolic link"}
	case lerr == nil && fi.IsDir():
		return dotgit, false, nil
	case lerr == nil && fi.Mode().IsRegular():
		b, rerr := os.ReadFile(dotgit)
		if rerr != nil || len(b) > 4096 {
			return "", false, &UnsafeRepoError{Dir: dir, File: ".git", Reason: "unreadable gitfile"}
		}
		line := strings.TrimSpace(string(b))
		target, ok := strings.CutPrefix(line, "gitdir:")
		if !ok {
			return "", false, &UnsafeRepoError{Dir: dir, File: ".git", Reason: "malformed gitfile"}
		}
		target = strings.TrimSpace(target)
		if !filepath.IsAbs(target) {
			target = filepath.Join(dir, target)
		}
		target = filepath.Clean(target)
		real, eerr := filepath.EvalSymlinks(target)
		if eerr != nil || root == "" || !under(root, real) {
			return "", false, &UnsafeRepoError{Dir: dir, File: ".git", Value: line, Reason: "gitfile points outside the volume"}
		}
		return real, false, nil
	case lerr != nil && errors.Is(lerr, os.ErrNotExist):
		if st, e := os.Stat(filepath.Join(dir, "HEAD")); e == nil && st.Mode().IsRegular() {
			if st2, e2 := os.Stat(filepath.Join(dir, "objects")); e2 == nil && st2.IsDir() {
				return dir, true, nil
			}
		}
		return "", false, ErrNotRepo
	}
	return "", false, lerr
}

// ErrNotRepo 表示目錄不是 git repo。
var ErrNotRepo = errors.New("git: not a repository")

func under(root, p string) bool {
	rel, err := filepath.Rel(root, p)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// CheckRepo 驗證 repo 的設定與結構；任何不在白名單的項目都回傳 *UnsafeRepoError。
// root 是 volume 的實體根目錄（用於 gitfile 與 alternates）；為空時不允許這兩者。
func CheckRepo(ctx context.Context, r *Runner, dir, root string) error {
	gitDir, _, err := GitDir(dir, root)
	if err != nil {
		return err
	}
	var files []string
	for _, f := range []string{"config", "config.worktree"} {
		p := filepath.Join(gitDir, f)
		if _, err := os.Lstat(p); err == nil {
			files = append(files, p)
		}
	}
	// 以所有設定檔與 alternates 的 mtime／大小當快取簽章，內容沒變就不重跑 `git config`。
	sig := ""
	for _, f := range append(files, filepath.Join(gitDir, "objects", "info", "alternates"), filepath.Join(gitDir, "objects", "info", "http-alternates"), filepath.Join(gitDir, "commondir")) {
		if st, err := os.Lstat(f); err == nil {
			sig += fmt.Sprintf("%s:%d:%d;", f, st.Size(), st.ModTime().UnixNano())
		}
	}
	sig += "|" + root
	if v, ok := checkCache.Load(gitDir); ok {
		if ce := v.(cacheEntry); ce.sig == sig {
			return ce.err
		}
	}
	err = checkRepoUncached(ctx, r, dir, gitDir, root, files)
	checkCache.Store(gitDir, cacheEntry{sig: sig, err: err})
	return err
}

func checkRepoUncached(ctx context.Context, r *Runner, dir, gitDir, root string, files []string) error {
	rel := func(p string) string {
		if x, err := filepath.Rel(dir, p); err == nil {
			return x
		}
		return p
	}
	for _, f := range files {
		entries, err := readConfigFile(ctx, r, f)
		if err != nil {
			return &UnsafeRepoError{Dir: dir, File: rel(f), Reason: "cannot parse configuration: " + err.Error()}
		}
		for _, e := range entries {
			if why := configAllowed(e); why != "" {
				return &UnsafeRepoError{Dir: dir, File: rel(f), Key: e.Key, Value: e.Value, Reason: why}
			}
		}
	}
	if _, err := os.Lstat(filepath.Join(gitDir, "commondir")); err == nil {
		return &UnsafeRepoError{Dir: dir, File: rel(filepath.Join(gitDir, "commondir")), Reason: "linked worktrees are not supported"}
	}
	if _, err := os.Lstat(filepath.Join(gitDir, "objects", "info", "http-alternates")); err == nil {
		return &UnsafeRepoError{Dir: dir, File: rel(filepath.Join(gitDir, "objects", "info", "http-alternates")), Reason: "http-alternates is not supported"}
	}
	altFile := filepath.Join(gitDir, "objects", "info", "alternates")
	if b, err := os.ReadFile(altFile); err == nil {
		for _, line := range strings.Split(string(b), "\n") {
			line = strings.TrimSpace(line)
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			p := line
			if !filepath.IsAbs(p) {
				p = filepath.Join(gitDir, "objects", p)
			}
			real, err := filepath.EvalSymlinks(filepath.Clean(p))
			if err != nil || root == "" || !under(root, real) {
				return &UnsafeRepoError{Dir: dir, File: rel(altFile), Value: line, Reason: "alternates points outside the volume"}
			}
		}
	}
	return nil
}

// readConfigFile 以 `git config --file <f> --list -z --no-includes` 讀取設定（只讀取，不會執行任何東西）。
func readConfigFile(ctx context.Context, r *Runner, file string) ([]ConfigEntry, error) {
	gitPath := "git"
	if r != nil && r.GitPath != "" {
		gitPath = r.GitPath
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, gitPath, "config", "--file", file, "--list", "-z", "--no-includes")
	cmd.Env = []string{"PATH=/usr/local/bin:/usr/bin:/bin", "HOME=" + os.TempDir(), "LC_ALL=C", "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=/dev/null"}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &limit{w: &out, n: 1 << 20}, &errb
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("%v: %s", err, strings.TrimSpace(errb.String()))
	}
	var entries []ConfigEntry
	for _, rec := range bytes.Split(out.Bytes(), []byte{0}) {
		if len(rec) == 0 {
			continue
		}
		k, v, _ := bytes.Cut(rec, []byte{'\n'})
		entries = append(entries, ConfigEntry{Key: string(k), Value: string(v)})
	}
	return entries, nil
}

type limit struct {
	w *bytes.Buffer
	n int
}

func (l *limit) Write(p []byte) (int, error) {
	if l.w.Len()+len(p) > l.n {
		return 0, ErrOutputTooLarge
	}
	return l.w.Write(p)
}

// Quarantine 把 repo 設定中不在白名單的項目移除，原值寫到 <gitdir>/webos-quarantined-config.txt 供使用者檢視，回傳被移除的項目。
// 這是明確的使用者動作（不會在一般操作中自動發生）。
func Quarantine(ctx context.Context, r *Runner, dir, root string) ([]ConfigEntry, error) {
	gitDir, _, err := GitDir(dir, root)
	if err != nil {
		return nil, err
	}
	var removed []ConfigEntry
	for _, f := range []string{"config", "config.worktree"} {
		p := filepath.Join(gitDir, f)
		if _, err := os.Lstat(p); err != nil {
			continue
		}
		entries, err := readConfigFile(ctx, r, p)
		if err != nil {
			return removed, err
		}
		for _, e := range entries {
			if configAllowed(e) == "" {
				continue
			}
			gitPath := "git"
			if r != nil && r.GitPath != "" {
				gitPath = r.GitPath
			}
			cmd := exec.CommandContext(ctx, gitPath, "config", "--file", p, "--unset-all", "--no-includes", "--", e.Key)
			cmd.Env = []string{"PATH=/usr/local/bin:/usr/bin:/bin", "HOME=" + os.TempDir(), "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=/dev/null"}
			if out, err := cmd.CombinedOutput(); err != nil {
				return removed, fmt.Errorf("unset %s: %v: %s", e.Key, err, strings.TrimSpace(string(out)))
			}
			removed = append(removed, e)
		}
	}
	if len(removed) > 0 {
		var b strings.Builder
		for _, e := range removed {
			fmt.Fprintf(&b, "%s=%s\n", e.Key, strings.ReplaceAll(e.Value, "\n", "\\n"))
		}
		if err := os.WriteFile(filepath.Join(gitDir, "webos-quarantined-config.txt"), []byte(b.String()), 0o600); err != nil {
			return removed, err
		}
	}
	checkCache.Delete(gitDir)
	return removed, nil
}
