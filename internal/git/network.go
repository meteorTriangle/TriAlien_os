package git

import (
	"context"
	"errors"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"webos/internal/git/safe"
	"webos/internal/vfs"
)

// Progress 回報長時間操作的進度（0..1）與訊息。可為 nil。
type Progress func(frac float64, msg string)

// CloneParams 是 clone 的參數。
type CloneParams struct {
	URL          string `json:"url"`
	Dest         string `json:"dest"`
	Branch       string `json:"branch"`
	Tag          string `json:"tag"`
	Depth        int    `json:"depth"`
	CredentialID string `json:"credential_id"`
}

// FetchParams 是 fetch 的參數。
type FetchParams struct {
	Repo         string `json:"repo"`
	Remote       string `json:"remote"`
	Prune        bool   `json:"prune"`
	Tags         bool   `json:"tags"`
	CredentialID string `json:"credential_id"`
}

// PullParams 是 pull 的參數。
type PullParams struct {
	Repo         string `json:"repo"`
	Remote       string `json:"remote"`
	Branch       string `json:"branch"`
	Mode         string `json:"mode"` // ff-only | merge | rebase
	CredentialID string `json:"credential_id"`
}

// PushParams 是 push 的參數。
type PushParams struct {
	Repo           string `json:"repo"`
	Remote         string `json:"remote"`
	Branch         string `json:"branch"`
	SetUpstream    bool   `json:"set_upstream"`
	Tags           bool   `json:"tags"`
	ForceWithLease bool   `json:"force_with_lease"`
	CredentialID   string `json:"credential_id"`
}

// RefChange 是一個 ref 的變動。
type RefChange struct {
	Ref string `json:"ref"`
	Old string `json:"old"`
	New string `json:"new"`
}

// ---- 進度解析 ----

var progressRe = regexp.MustCompile(`(Enumerating objects|Counting objects|Compressing objects|Receiving objects|Unpacking objects|Writing objects|Resolving deltas|Updating files|Checking out files):\s+(\d{1,3})%`)

var progressPhases = map[string][2]float64{
	"Enumerating objects": {0, 0.05}, "Counting objects": {0, 0.05}, "Compressing objects": {0.05, 0.1},
	"Receiving objects": {0.15, 0.65}, "Writing objects": {0.15, 0.65}, "Unpacking objects": {0.15, 0.65},
	"Resolving deltas": {0.8, 0.15}, "Updating files": {0.95, 0.05}, "Checking out files": {0.95, 0.05},
}

// progressWriter 解析 git --progress 的 stderr（以 \r 或 \n 分行）。
type progressWriter struct {
	mu   sync.Mutex
	buf  []byte
	cb   Progress
	last float64
	at   time.Time
}

func newProgressWriter(cb Progress) *progressWriter { return &progressWriter{cb: cb} }

func (w *progressWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.buf = append(w.buf, p...)
	for {
		i := strings.IndexAny(string(w.buf), "\r\n")
		if i < 0 {
			break
		}
		line := string(w.buf[:i])
		w.buf = w.buf[i+1:]
		w.line(line)
	}
	if len(w.buf) > 4096 {
		w.buf = nil
	}
	return len(p), nil
}

func (w *progressWriter) line(line string) {
	if w.cb == nil {
		return
	}
	m := progressRe.FindStringSubmatch(line)
	if m == nil {
		return
	}
	pct := float64(atoi64(m[2])) / 100
	ph := progressPhases[m[1]]
	frac := ph[0] + ph[1]*pct
	if frac < w.last || (frac-w.last < 0.01 && pct < 1 && time.Since(w.at) < 250*time.Millisecond) {
		return
	}
	w.last, w.at = frac, time.Now()
	msg := strings.TrimSpace(strings.TrimPrefix(line, "remote:"))
	w.cb(min(frac, 0.99), truncate(msg, 200))
}

// ---- 遠端解析 ----

type target struct {
	url   string // 交給 git 的網址（本機為實體路徑）
	kind  string
	host  string
	local bool
	dir   string // 本機遠端的實體目錄
	root  string
	vpath string
}

// resolveRemote 驗證遠端網址並解析：本機 `<volume>:/path` 經 VFS 檢查權限並換成實體路徑；網路主機不得是私有位址。
func (s *Service) resolveRemote(ctx context.Context, p Principal, raw string, write bool) (*target, error) {
	rem, err := safe.ValidateRemote(raw, s.policy())
	if err != nil {
		return nil, badRequest("%v", err)
	}
	if rem.Kind == "local" {
		dir, root, err := s.VFS.RealDir(ctx, p, rem.Path, write)
		if err != nil {
			return nil, mapError(err, scrubber{})
		}
		return &target{url: dir, kind: "local", local: true, dir: dir, root: root, vpath: rem.Path}, nil
	}
	if !s.cfg.AllowPrivateHosts {
		if err := safe.CheckHostPublic(ctx, rem.Host); err != nil {
			return nil, badRequest("%v", err)
		}
	}
	return &target{url: rem.URL, kind: rem.Kind, host: rem.Host}, nil
}

// checkLocalStructure 檢查本機來源 repo 的結構（symlink 的 .git、gitfile、alternates 必須在同一個 volume 內）。
// 不檢查設定：`clone --local` 只複製檔案，不會執行來源 repo 的任何東西。
func checkLocalStructure(dir, root string) error {
	gd, _, err := safe.GitDir(dir, root)
	if err != nil {
		return err
	}
	if _, err := os.Lstat(filepath.Join(gd, "objects", "info", "http-alternates")); err == nil {
		return &safe.UnsafeRepoError{Dir: dir, File: "objects/info/http-alternates", Reason: "http-alternates is not supported"}
	}
	objects := filepath.Join(gd, "objects")
	if fi, err := os.Lstat(objects); err != nil || fi.Mode()&os.ModeSymlink != 0 {
		return &safe.UnsafeRepoError{Dir: dir, File: "objects", Reason: "objects is not a regular directory"}
	}
	b, err := os.ReadFile(filepath.Join(objects, "info", "alternates"))
	if err != nil {
		return nil
	}
	for _, line := range strings.Split(string(b), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		p := line
		if !filepath.IsAbs(p) {
			p = filepath.Join(objects, p)
		}
		real, err := filepath.EvalSymlinks(filepath.Clean(p))
		if err != nil || root == "" {
			return &safe.UnsafeRepoError{Dir: dir, File: "objects/info/alternates", Value: line, Reason: "alternates points outside the volume"}
		}
		if rel, err := filepath.Rel(root, real); err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return &safe.UnsafeRepoError{Dir: dir, File: "objects/info/alternates", Value: line, Reason: "alternates points outside the volume"}
		}
	}
	return nil
}

// netOpts 組出遠端操作的選項（含憑證）；回傳的 cleanup 必須呼叫。
func (s *Service) netOpts(ctx context.Context, p Principal, base safe.Opts, t *target, credID string, progress Progress) (safe.Opts, func(), error) {
	o := base
	o.Network = true
	o.AllowLocal = t.local
	o.Timeout = s.cfg.NetworkTimeout
	if progress != nil {
		o.Stderr = newProgressWriter(progress)
	}
	cleanup := func() {}
	if credID != "" && !t.local {
		kind := "https-token"
		if t.kind == "ssh" {
			kind = "ssh-key"
		}
		auth, err := s.Creds.Resolve(ctx, p.UserID, credID, t.host, kind)
		if err != nil {
			return o, cleanup, &Error{Code: CodeBadRequest, Message: "credential unavailable"}
		}
		if auth.Cleanup != nil {
			cleanup = auth.Cleanup
		}
		o.Cred, o.SSHKey = auth.Cred, auth.SSHKeyPath
	}
	return o, cleanup, nil
}

// ---- clone ----

// Clone 把遠端 repo 複製到 dest（VFS 路徑；不得已存在，父目錄需 write）。
func (s *Service) Clone(ctx context.Context, p Principal, cp CloneParams, progress Progress) (map[string]any, error) {
	dp, err := vfs.ParsePath(strings.TrimSpace(cp.Dest))
	if err != nil || dp.IsRoot() {
		return nil, badRequest("invalid destination")
	}
	name := path.Base(dp.Path)
	if err := safe.ValidateRelPath(name); err != nil || strings.HasPrefix(name, ".") {
		return nil, badRequest("invalid destination name")
	}
	parentV := dp.Volume + ":" + path.Dir(dp.Path)
	parentDir, parentRoot, err := s.VFS.RealDir(ctx, p, parentV, true)
	if err != nil {
		return nil, mapError(err, scrubber{})
	}
	if _, err := s.VFS.Stat(ctx, p, dp.String()); err == nil {
		return nil, badRequest("destination already exists")
	} else if !errors.Is(err, vfs.ErrNotFound) {
		return nil, mapError(err, scrubber{})
	}
	t, err := s.resolveRemote(ctx, p, cp.URL, false)
	if err != nil {
		return nil, err
	}
	sc := scrubber{dir: parentDir, root: parentRoot, vpath: parentV}
	if t.local {
		if err := checkLocalStructure(t.dir, t.root); err != nil {
			return nil, mapError(err, scrubber{dir: t.dir, root: t.root, vpath: t.vpath})
		}
		sc.dir, sc.root = "", ""
	}
	args := []string{"clone", "--progress", "--no-recurse-submodules", "--template=", "--origin", "origin"}
	if t.local {
		args = append(args, "--local", "--no-hardlinks")
	}
	if cp.Branch != "" && cp.Tag != "" {
		return nil, badRequest("branch and tag are mutually exclusive")
	}
	if b := firstNonEmpty(cp.Branch, cp.Tag); b != "" {
		if err := checkRefName(b); err != nil {
			return nil, err
		}
		args = append(args, "--branch", b)
	}
	if cp.Depth < 0 || cp.Depth > 1_000_000 {
		return nil, badRequest("invalid depth")
	}
	if cp.Depth > 0 && !t.local {
		args = append(args, "--depth", strconv.Itoa(cp.Depth))
	}
	args = append(args, "--end-of-options", t.url, name)

	base := safe.Opts{Dir: parentDir, Root: parentRoot, NoRepo: true}
	o, cleanup, err := s.netOpts(ctx, p, base, t, cp.CredentialID, progress)
	if err != nil {
		return nil, err
	}
	defer cleanup()
	if _, err := s.Runner.Run(ctx, o, args...); err != nil {
		// 取消或逾時時 git 被 SIGKILL，來不及清掉半成品；dest 在上面已確認不存在，所以這個目錄是這次 clone 建立的。
		_ = os.RemoveAll(filepath.Join(parentDir, name))
		return nil, mapError(err, sc)
	}
	r := &repo{s: s, p: p, vpath: dp.String(), dir: filepath.Join(parentDir, name), root: parentRoot, write: true}
	// 本機來源的 origin 網址是實體路徑：改回 VFS 路徑，之後的 fetch／push 才會再經 VFS 解析。
	storedURL := t.url
	if t.local {
		storedURL = t.vpath
	}
	if _, err := r.git(ctx, "config", "remote.origin.url", storedURL); err != nil {
		return nil, err
	}
	return map[string]any{"repo": dp.String(), "head": r.head(ctx)}, nil
}

func firstNonEmpty(ss ...string) string {
	for _, s := range ss {
		if s != "" {
			return s
		}
	}
	return ""
}

// ---- 遠端設定 ----

var refspecRe = regexp.MustCompile(`^\+?[A-Za-z0-9_./*@-]+:[A-Za-z0-9_./*@-]+$`)

func (r *repo) configGet(ctx context.Context, key string) string {
	res, err := r.s.Runner.Run(ctx, r.opts(), "config", "--get", key)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(res.Stdout))
}

func (r *repo) currentBranch(ctx context.Context) string {
	res, err := r.s.Runner.Run(ctx, r.opts(), "symbolic-ref", "-q", "--short", "HEAD")
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(res.Stdout))
}

// remoteSetup 取得 remote 的網址與 fetch refspec。
func (r *repo) remoteSetup(ctx context.Context, name string) (rawURL string, refspecs []string, err error) {
	if err := checkRemoteName(name); err != nil {
		return "", nil, err
	}
	rawURL = r.configGet(ctx, "remote."+name+".url")
	if rawURL == "" {
		return "", nil, notFound("remote %q not found", name)
	}
	if res, e := r.s.Runner.Run(ctx, r.opts(), "config", "--get-all", "remote."+name+".fetch"); e == nil {
		for _, l := range strings.Split(string(res.Stdout), "\n") {
			if l = strings.TrimSpace(l); l != "" {
				if !refspecRe.MatchString(l) || strings.HasPrefix(l, "-") {
					return "", nil, badRequest("remote %q has an unsupported fetch refspec", name)
				}
				refspecs = append(refspecs, l)
			}
		}
	}
	if len(refspecs) == 0 {
		refspecs = []string{"+refs/heads/*:refs/remotes/" + name + "/*"}
	}
	return rawURL, refspecs, nil
}

func (r *repo) snapshotRefs(ctx context.Context, prefixes ...string) map[string]string {
	out := map[string]string{}
	rows, err := r.forEachRef(ctx, "%(refname)%1f%(objectname)", prefixes...)
	if err != nil {
		return out
	}
	for _, f := range rows {
		if len(f) == 2 && !strings.HasSuffix(f[0], "/HEAD") {
			out[f[0]] = f[1]
		}
	}
	return out
}

func diffRefs(before, after map[string]string) []RefChange {
	out := []RefChange{}
	for ref, n := range after {
		if o := before[ref]; o != n {
			out = append(out, RefChange{Ref: ref, Old: o, New: n})
		}
	}
	for ref, o := range before {
		if _, ok := after[ref]; !ok {
			out = append(out, RefChange{Ref: ref, Old: o})
		}
	}
	sortChanges(out)
	return out
}

func sortChanges(c []RefChange) {
	for i := 1; i < len(c); i++ {
		for j := i; j > 0 && c[j].Ref < c[j-1].Ref; j-- {
			c[j], c[j-1] = c[j-1], c[j]
		}
	}
}

// ---- fetch ----

// Fetch 從 remote 取得新物件並更新遠端追蹤分支。
func (s *Service) Fetch(ctx context.Context, p Principal, fp FetchParams, progress Progress) (map[string]any, error) {
	r, err := s.open(ctx, p, fp.Repo, true)
	if err != nil {
		return nil, err
	}
	changes, err := r.fetch(ctx, firstNonEmpty(fp.Remote, "origin"), fp.Prune, fp.Tags, fp.CredentialID, progress)
	if err != nil {
		return nil, err
	}
	return map[string]any{"updated": changes}, nil
}

func (r *repo) fetch(ctx context.Context, remote string, prune, tags bool, credID string, progress Progress) ([]RefChange, error) {
	rawURL, refspecs, err := r.remoteSetup(ctx, remote)
	if err != nil {
		return nil, err
	}
	t, err := r.s.resolveRemote(ctx, r.p, rawURL, false)
	if err != nil {
		return nil, err
	}
	if t.local {
		// upload-pack 會在來源 repo 內執行（不帶本行程的 -c 設定），所以來源也要通過完整的設定檢查。
		if err := safe.CheckRepo(ctx, r.s.Runner, t.dir, t.root); err != nil {
			return nil, mapError(err, scrubber{dir: t.dir, root: t.root, vpath: t.vpath})
		}
	}
	o, cleanup, err := r.s.netOpts(ctx, r.p, r.opts(), t, credID, progress)
	if err != nil {
		return nil, err
	}
	defer cleanup()
	prefix := "refs/remotes/" + remote + "/"
	before := r.snapshotRefs(ctx, prefix, "refs/tags")
	args := []string{"fetch", "--progress", "--no-recurse-submodules"}
	if prune {
		args = append(args, "--prune")
	}
	if tags {
		args = append(args, "--tags")
	}
	args = append(args, "--end-of-options", t.url)
	args = append(args, refspecs...)
	if _, err := r.gitOpts(ctx, o, args...); err != nil {
		return nil, err
	}
	return diffRefs(before, r.snapshotRefs(ctx, prefix, "refs/tags")), nil
}

// ---- pull ----

// Pull = fetch + 把遠端追蹤分支整合進目前分支（ff-only｜merge｜rebase）。
func (s *Service) Pull(ctx context.Context, p Principal, pp PullParams, progress Progress) (map[string]any, error) {
	r, err := s.open(ctx, p, pp.Repo, true)
	if err != nil {
		return nil, err
	}
	cur := r.currentBranch(ctx)
	if cur == "" {
		return nil, badRequest("cannot pull while HEAD is detached")
	}
	remote := firstNonEmpty(pp.Remote, r.configGet(ctx, "branch."+cur+".remote"), "origin")
	branch := pp.Branch
	if branch == "" {
		branch = strings.TrimPrefix(r.configGet(ctx, "branch."+cur+".merge"), "refs/heads/")
	}
	branch = firstNonEmpty(branch, cur)
	if err := checkRefName(branch); err != nil {
		return nil, err
	}
	mode := firstNonEmpty(pp.Mode, "ff-only")
	if mode != "ff-only" && mode != "merge" && mode != "rebase" {
		return nil, badRequest("mode must be ff-only, merge or rebase")
	}
	before := r.head(ctx)
	if _, err := r.fetch(ctx, remote, false, false, pp.CredentialID, progress); err != nil {
		return nil, err
	}
	trackRef := "refs/remotes/" + remote + "/" + branch
	if !r.refExists(ctx, trackRef) {
		return nil, notFound("remote branch %s/%s not found", remote, branch)
	}
	o, err := r.writeOpts(ctx)
	if err != nil {
		return nil, err
	}
	o.Timeout = s.cfg.NetworkTimeout
	switch mode {
	case "ff-only":
		_, err = r.mutate(ctx, o, "merge", "--ff-only", "--quiet", "--end-of-options", trackRef)
	case "merge":
		_, err = r.mutate(ctx, o, "merge", "--no-edit", "--quiet", "--end-of-options", trackRef)
	case "rebase":
		_, err = r.mutate(ctx, o, "rebase", "--no-autostash", "--quiet", "--end-of-options", trackRef)
	}
	if err != nil {
		return nil, err
	}
	head := r.head(ctx)
	return map[string]any{"head": head, "updated": head != before}, nil
}

// ---- push ----

var rejectedRe = regexp.MustCompile(`(?i)\[rejected\]|non-fast-forward|stale info|\(fetch first\)|failed to push`)

// Push 把本機分支（與標籤）推到 remote。
func (s *Service) Push(ctx context.Context, p Principal, pp PushParams, progress Progress) (map[string]any, error) {
	r, err := s.open(ctx, p, pp.Repo, true)
	if err != nil {
		return nil, err
	}
	cur := r.currentBranch(ctx)
	branch := firstNonEmpty(pp.Branch, cur)
	if branch == "" && !pp.Tags {
		return nil, badRequest("branch is required while HEAD is detached")
	}
	remote := pp.Remote
	if remote == "" {
		remote = firstNonEmpty(r.configGet(ctx, "branch."+cur+".pushremote"), r.configGet(ctx, "branch."+cur+".remote"), "origin")
	}
	rawURL, _, err := r.remoteSetup(ctx, remote)
	if err != nil {
		return nil, err
	}
	if pushURL := r.configGet(ctx, "remote."+remote+".pushurl"); pushURL != "" {
		rawURL = pushURL
	}
	var localSha, trackRef, expect string
	if branch != "" {
		if err := checkRefName(branch); err != nil {
			return nil, err
		}
		if !r.refExists(ctx, "refs/heads/"+branch) {
			return nil, notFound("branch %q not found", branch)
		}
		localSha, _ = r.text(ctx, "rev-parse", "--verify", "refs/heads/"+branch)
		trackRef = "refs/remotes/" + remote + "/" + branch
		expect, _ = r.text(ctx, "rev-parse", "--verify", "--quiet", trackRef)
	}
	t, err := s.resolveRemote(ctx, p, rawURL, true)
	if err != nil {
		return nil, err
	}
	var pushErr error
	if t.local {
		pushErr = r.pushLocal(ctx, t, branch, pp, expect, progress)
	} else {
		pushErr = r.pushNetwork(ctx, t, branch, pp, expect, progress)
	}
	if pushErr != nil {
		return nil, annotateRejected(pushErr)
	}
	pushed := []RefChange{}
	if branch != "" {
		if localSha != expect {
			pushed = append(pushed, RefChange{Ref: "refs/heads/" + branch, Old: expect, New: localSha})
		}
		if _, err := r.git(ctx, "update-ref", trackRef, localSha); err != nil {
			return nil, err
		}
		if pp.SetUpstream {
			if _, err := r.git(ctx, "branch", "--set-upstream-to="+remote+"/"+branch, branch); err != nil {
				return nil, err
			}
		}
	}
	return map[string]any{"pushed": pushed}, nil
}

func annotateRejected(err error) error {
	var ge *Error
	if errors.As(err, &ge) && ge.Code == CodeGitFailed {
		st, _ := ge.Detail["stderr"].(string)
		if rejectedRe.MatchString(st) {
			line := firstLine(strings.TrimSpace(st))
			for _, l := range strings.Split(st, "\n") {
				if rejectedRe.MatchString(l) {
					line = strings.TrimSpace(l)
					break
				}
			}
			ge.Message = "push rejected: " + truncate(line, 300)
			reason := "rejected"
			if strings.Contains(strings.ToLower(st), "stale info") {
				reason = "stale_info"
			} else if strings.Contains(strings.ToLower(st), "non-fast-forward") || strings.Contains(strings.ToLower(st), "fetch first") {
				reason = "non_fast_forward"
			}
			ge.Detail["reason"] = reason
		}
	}
	return err
}

func (r *repo) pushNetwork(ctx context.Context, t *target, branch string, pp PushParams, expect string, progress Progress) error {
	o, cleanup, err := r.s.netOpts(ctx, r.p, r.opts(), t, pp.CredentialID, progress)
	if err != nil {
		return err
	}
	defer cleanup()
	args := []string{"push", "--porcelain", "--progress"}
	if pp.ForceWithLease && branch != "" {
		args = append(args, "--force-with-lease=refs/heads/"+branch+":"+expect)
	}
	if pp.Tags {
		args = append(args, "--tags")
	}
	args = append(args, "--end-of-options", t.url)
	if branch != "" {
		args = append(args, "refs/heads/"+branch+":refs/heads/"+branch)
	}
	_, err = r.gitOpts(ctx, o, args...)
	return err
}

// pushLocal 把推送改成「在目標 repo 內 fetch 本 repo」：`git push` 到本機路徑會在目標 repo 執行 receive-pack，
// 目標的 hook 會被執行（且不受本行程的硬化設定約束）；改用硬化過的 fetch，hooks 一律停用，目標 repo 也經過設定檢查。
func (r *repo) pushLocal(ctx context.Context, t *target, branch string, pp PushParams, expect string, progress Progress) error {
	tr := &repo{s: r.s, p: r.p, vpath: t.vpath, dir: t.dir, root: t.root, write: true}
	if err := checkLocalStructure(t.dir, t.root); err != nil {
		return tr.fail(err)
	}
	var specs []string
	if branch != "" {
		spec := "refs/heads/" + branch + ":refs/heads/" + branch
		if pp.ForceWithLease {
			cur, _ := tr.text(ctx, "rev-parse", "--verify", "--quiet", "refs/heads/"+branch)
			if cur != expect {
				return &Error{Code: CodeGitFailed, Message: "push rejected: stale info", Detail: map[string]any{
					"stderr": "! [rejected] " + branch + " (stale info)", "reason": "stale_info"}}
			}
			spec = "+" + spec
		}
		specs = append(specs, spec)
	}
	if pp.Tags {
		specs = append(specs, "refs/tags/*:refs/tags/*")
	}
	o, cleanup, err := r.s.netOpts(ctx, r.p, safe.Opts{Dir: t.dir, Root: t.root, MaxOutput: r.s.cfg.MaxOutput}, t, "", progress)
	if err != nil {
		return err
	}
	defer cleanup()
	args := append([]string{"fetch", "--progress", "--no-recurse-submodules", "--no-write-fetch-head", "--end-of-options", r.dir}, specs...)
	_, err = tr.gitOpts(ctx, o, args...)
	return err
}
