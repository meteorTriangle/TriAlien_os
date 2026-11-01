package gitsync

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"

	"webos/internal/git"
	"webos/internal/git/safe"
	"webos/internal/vfs"
)

// permanentError 表示重試沒有意義（目的地被刪除／換掉、擁有者失去權限）：sync 會被暫停並標示 error。
type permanentError struct{ err error }

func (p permanentError) Error() string { return p.err.Error() }
func (p permanentError) Unwrap() error { return p.err }

func permanent(format string, a ...any) error { return permanentError{fmt.Errorf(format, a...)} }

// engine 執行單次同步所需的全部 git 操作。所有 git 呼叫都經 safe.Runner。
type engine struct {
	cfg     Config
	runner  *safe.Runner
	vfs     *vfs.VFS
	creds   git.CredentialProvider
	scratch string
	log     *slog.Logger
	clock   Clock

	mu     sync.Mutex
	counts map[string]int64
}

func (e *engine) count(sub string) {
	e.mu.Lock()
	if e.counts == nil {
		e.counts = map[string]int64{}
	}
	e.counts[sub]++
	e.mu.Unlock()
}

// Counts 回傳各 git 子命令（ls-remote、fetch、clone…）至今的呼叫次數。
func (e *engine) Counts() map[string]int64 {
	e.mu.Lock()
	defer e.mu.Unlock()
	out := make(map[string]int64, len(e.counts))
	for k, v := range e.counts {
		out[k] = v
	}
	return out
}

func (e *engine) run(ctx context.Context, o safe.Opts, args ...string) (safe.Result, error) {
	e.count(args[0])
	if o.Timeout == 0 {
		if o.Network {
			o.Timeout = e.cfg.NetworkTimeout
		} else {
			o.Timeout = e.cfg.OpTimeout
		}
	}
	if o.MaxOutput == 0 {
		o.MaxOutput = int64(e.cfg.MaxOutputMB) << 20
	}
	return e.runner.Run(ctx, o, args...)
}

func (e *engine) out(ctx context.Context, o safe.Opts, args ...string) (string, error) {
	r, err := e.run(ctx, o, args...)
	return strings.TrimSpace(string(r.Stdout)), err
}

// target 是一次執行解析好的遠端與目的地。
type target struct {
	dir, root string // dest 的實體目錄與其 volume 根目錄（clone 時 dir 為待建立的路徑）
	remote    safe.Remote
	url       string // 交給 git 的網址（本機遠端為實體路徑）
	local     bool
	auth      git.Auth
}

func (t *target) cleanup() {
	if t.auth.Cleanup != nil {
		t.auth.Cleanup()
	}
}

func (t *target) repoOpts() safe.Opts { return safe.Opts{Dir: t.dir, Root: t.root} }

func (t *target) netOpts(dir, root string, noRepo bool) safe.Opts {
	o := safe.Opts{Dir: dir, Root: root, NoRepo: noRepo, Network: true, AllowLocal: t.local, SSHKey: t.auth.SSHKeyPath}
	if t.auth.Cred != nil {
		o.Cred = t.auth.Cred
	}
	return o
}

// redact 從錯誤訊息中移除該次執行使用的密鑰（縱深防禦：git 本身不會印出它），並把實體路徑換成佔位符，
// 避免把伺服器上的目錄結構交給使用者。
func (t *target) redact(err error) error {
	if err == nil {
		return nil
	}
	msg := err.Error()
	out := msg
	if t.auth.Cred != nil && t.auth.Cred.Secret != "" {
		out = strings.ReplaceAll(out, t.auth.Cred.Secret, "***")
	}
	for _, p := range []string{t.dir, t.root} {
		if len(p) > 1 {
			out = strings.ReplaceAll(out, p, "<path>")
		}
	}
	if t.local && len(t.url) > 1 {
		out = strings.ReplaceAll(out, t.url, "<remote>")
	}
	if out == msg {
		return err
	}
	var pe permanentError
	if errors.As(err, &pe) {
		return permanentError{errors.New(out)}
	}
	return redacted{errors.New(out), err}
}

// redacted 保留原始錯誤的種類（errors.As／Is 仍可判斷 ExitError），但訊息已經過清理。
type redacted struct {
	msg   error
	cause error
}

func (r redacted) Error() string { return r.msg.Error() }
func (r redacted) Unwrap() error { return r.cause }

func principalOf(owner string, groups []string) vfs.Principal {
	return vfs.Principal{UserID: owner, Groups: groups}
}

// normalizeDest 回傳規範化的 "<volume>:/path"；並檢查不是 volume 根目錄。
func normalizeDest(dest string) (string, error) {
	i := strings.Index(dest, ":/")
	if i <= 0 {
		return "", errors.New("dest must look like <volume>:/path")
	}
	for _, c := range dest {
		if c < 0x20 || c == 0x7f || c == '\\' {
			return "", errors.New("dest contains control characters or backslashes")
		}
	}
	p := path.Clean(dest[i+1:])
	if p == "/" || p == "." {
		return "", errors.New("dest must not be a volume root")
	}
	if err := safe.ValidateRelPath(strings.TrimPrefix(p, "/")); err != nil {
		return "", errors.New("dest contains an invalid path component")
	}
	return dest[:i] + ":" + p, nil
}

func splitDest(dest string) (parent, base string) {
	i := strings.Index(dest, ":/")
	p := dest[i+1:]
	return dest[:i] + ":" + path.Dir(p), path.Base(p)
}

func (e *engine) policy() safe.RemotePolicy {
	return safe.RemotePolicy{AllowHTTP: e.cfg.AllowHTTP, AllowPrivateHosts: e.cfg.AllowPrivateHosts, AllowLocal: true}
}

// validateURL 套用 URL 政策（含 SSRF 檢查）；不碰檔案系統。
func (e *engine) validateURL(ctx context.Context, raw string) (safe.Remote, error) {
	r, err := safe.ValidateRemote(raw, e.policy())
	if err != nil {
		return r, err
	}
	if r.Kind != "local" && !e.cfg.AllowPrivateHosts {
		if err := safe.CheckHostPublic(ctx, r.Host); err != nil {
			return r, err
		}
	}
	return r, nil
}

// resolveRemote 驗證遠端、解析本機遠端的實體路徑，並取得憑證。呼叫端必須呼叫 cleanup。
func (e *engine) resolveRemote(ctx context.Context, s Sync, p vfs.Principal) (*target, error) {
	r, err := e.validateURL(ctx, s.URL)
	if err != nil {
		return nil, err
	}
	t := &target{remote: r, url: r.URL}
	if r.Kind == "local" {
		src, srcRoot, err := e.vfs.RealDir(ctx, p, r.Path, false)
		if err != nil {
			return nil, fmt.Errorf("local remote: %w", err)
		}
		if err := safe.CheckRepo(ctx, e.runner, src, srcRoot); err != nil {
			return nil, fmt.Errorf("local remote: %w", err)
		}
		t.url, t.local = src, true
	}
	if e.creds != nil {
		auth, err := e.creds.Resolve(ctx, s.Owner, s.CredentialID, r.Host, r.Kind)
		if err != nil {
			return nil, err
		}
		t.auth = auth
	}
	return t, nil
}

type refEntry struct{ ref, sha string }

func (e *engine) lsRemote(ctx context.Context, t *target) ([]refEntry, error) {
	r, err := e.run(ctx, t.netOpts(e.scratch, "", true), "ls-remote", "--heads", "--tags", t.url)
	if err != nil {
		return nil, t.redact(err)
	}
	var out []refEntry
	sc := bufio.NewScanner(bytes.NewReader(r.Stdout))
	sc.Buffer(make([]byte, 0, 64<<10), 1<<20)
	for sc.Scan() {
		sha, ref, ok := strings.Cut(sc.Text(), "\t")
		if !ok || len(sha) < 40 || !strings.HasPrefix(ref, "refs/") {
			continue
		}
		out = append(out, refEntry{ref: ref, sha: sha})
	}
	return out, sc.Err()
}

func snapshotHash(refs []refEntry) string {
	lines := make([]string, len(refs))
	for i, r := range refs {
		lines[i] = r.sha + " " + r.ref
	}
	sort.Strings(lines)
	h := sha256.Sum256([]byte(strings.Join(lines, "\n")))
	return hex.EncodeToString(h[:])
}

func tipOf(refs []refEntry, branch string) string {
	for _, r := range refs {
		if r.ref == "refs/heads/"+branch {
			return r.sha
		}
	}
	return ""
}

func hasHeads(refs []refEntry) bool {
	for _, r := range refs {
		if strings.HasPrefix(r.ref, "refs/heads/") {
			return true
		}
	}
	return false
}

func isHex40(s string) bool {
	if len(s) != 40 && len(s) != 64 {
		return false
	}
	_, err := hex.DecodeString(s)
	return err == nil
}

// revParse 回傳 rev 解析出的 commit sha；不存在時回傳空字串與 nil。
func (e *engine) revParse(ctx context.Context, o safe.Opts, rev string) (string, error) {
	r, err := e.run(ctx, o, "rev-parse", "--verify", "-q", rev+"^{commit}")
	if err != nil {
		var ee *safe.ExitError
		if errors.As(err, &ee) && ee.ExitCode == 1 {
			return "", nil
		}
		return "", err
	}
	s := strings.TrimSpace(string(r.Stdout))
	if !isHex40(s) {
		return "", nil
	}
	return s, nil
}

// countNew 回傳 newSHA 中 oldSHA 不可達的 commit 數；任一為空或失敗時回傳 0。
func (e *engine) countNew(ctx context.Context, o safe.Opts, oldSHA, newSHA string) int {
	if newSHA == "" || oldSHA == newSHA {
		return 0
	}
	args := []string{"rev-list", "--count", newSHA}
	if oldSHA != "" {
		args = append(args, "^"+oldSHA)
	}
	s, err := e.out(ctx, o, args...)
	if err != nil {
		return 0
	}
	n, _ := strconv.Atoi(s)
	return n
}

// verifyDest 確認 dest 仍是我們建立的那個 repo：種類（bare／一般）、origin 網址與最初的 commit。
func (e *engine) verifyDest(ctx context.Context, s Sync, t *target) error {
	o := t.repoOpts()
	bare, err := e.out(ctx, o, "rev-parse", "--is-bare-repository")
	if err != nil {
		if errors.Is(err, safe.ErrNotRepo) {
			return permanent("the destination is no longer a git repository (it was replaced or emptied)")
		}
		return err
	}
	if (bare == "true") != (s.Mode == ModeMirror) {
		return permanent("the destination was replaced by a different kind of repository")
	}
	origin, err := e.out(ctx, o, "config", "--get", "remote.origin.url")
	if err != nil || origin != t.url {
		return permanent("the destination's origin does not match this sync; it was replaced by a different repository")
	}
	if s.rootCommit != "" {
		if _, err := e.run(ctx, o, "cat-file", "-e", s.rootCommit+"^{commit}"); err != nil {
			var ee *safe.ExitError
			if errors.As(err, &ee) {
				return permanent("the destination no longer contains this repository's history; it was replaced by a different repository")
			}
			return err
		}
	}
	return nil
}

// pathCause 去掉 *PathError 中的實體路徑，只留下原因（例如 "permission denied"）。
func pathCause(err error) error {
	var pe *os.PathError
	if errors.As(err, &pe) {
		return pe.Err
	}
	return err
}

func classifyDestErr(err error) error {
	switch {
	case errors.Is(err, vfs.ErrNotFound):
		return permanent("the destination directory no longer exists")
	case errors.Is(err, vfs.ErrPermission), errors.Is(err, vfs.ErrEscape):
		return permanent("the owner no longer has write permission on the destination")
	case errors.Is(err, vfs.ErrUnknownVolume), errors.Is(err, vfs.ErrInvalidPath):
		return permanent("the destination is no longer valid")
	}
	return err
}

// syncResult 是 syncOnce 的輸出。
type syncResult struct {
	s    Sync
	hist HistoryEntry
	// fetched 為 true 表示這次真的執行了 fetch。
	fetched bool
}

// syncOnce 執行一次檢查／同步。onFetch 在確定要 fetch（遠端有變動）時呼叫，讓呼叫端發布 syncing 狀態。
func (e *engine) syncOnce(ctx context.Context, s Sync, groups []string, trigger string, onFetch func()) (syncResult, error) {
	p := principalOf(s.Owner, groups)
	dir, root, err := e.vfs.RealDir(ctx, p, s.Dest, true)
	if err != nil {
		return syncResult{}, classifyDestErr(err)
	}
	t, err := e.resolveRemote(ctx, s, p)
	if err != nil {
		return syncResult{}, err
	}
	defer t.cleanup()
	t.dir, t.root = dir, root
	if err := e.verifyDest(ctx, s, t); err != nil {
		return syncResult{}, t.redact(err)
	}
	refs, err := e.lsRemote(ctx, t)
	if err != nil {
		return syncResult{}, err
	}
	hash := snapshotHash(refs)
	changed := hash != s.snapshot
	tip := tipOf(refs, s.Branch)
	now := e.clock.Now().UTC()
	res := syncResult{s: s}
	res.s.LastChecked = now
	res.hist = HistoryEntry{Time: now, Trigger: trigger, OldHead: s.RemoteHead, NewHead: s.RemoteHead, Result: ResultUpToDate}

	var notes []string
	var rejected []string
	if changed {
		onFetch()
		res.fetched = true
		var ferr error
		rejected, notes, ferr = e.fetch(ctx, s, t)
		if ferr != nil {
			return syncResult{}, t.redact(ferr)
		}
		res.s.snapshot = hash
	}

	oldRemote := s.RemoteHead
	switch s.Mode {
	case ModeMirror:
		if changed {
			res.s.RemoteHead = tip
			if tip != "" {
				if h, _ := e.revParse(ctx, t.repoOpts(), "refs/heads/"+s.Branch); h != "" {
					res.s.Head = h
				}
			}
			res.hist.OldHead, res.hist.NewHead = oldRemote, tip
			res.hist.NewCommits = e.countNew(ctx, t.repoOpts(), oldRemote, res.s.Head)
			res.hist.Result = ResultUpdated
			if len(rejected) > 0 {
				res.s.State = StateDiverged
				res.hist.Result = ResultDiverged
				res.hist.Message = "local refs were not overwritten: " + strings.Join(rejected, "; ")
				res.s.LastError = res.hist.Message
			} else {
				res.s.State = StateIdle
				res.s.LastError = ""
				res.s.LastSynced = now
				res.hist.Message = strings.Join(notes, "; ")
			}
		} else if s.State == StateDiverged {
			res.hist.Result = ResultDiverged
			res.hist.Message = s.LastError
		}
	case ModeTrack:
		if changed || s.Behind > 0 || s.State == StateDiverged {
			if err := e.evalTrack(ctx, t, &res, s, oldRemote, changed, notes); err != nil {
				return syncResult{}, t.redact(err)
			}
		}
	}
	if res.hist.Result != ResultDiverged && res.hist.Result != ResultError {
		res.s.LastError = ""
	}
	res.s.fails = 0
	return res, nil
}

var rejectedRe = func(line string) (string, bool) {
	if !strings.Contains(line, "[rejected]") && !strings.Contains(line, "[would clobber") {
		return "", false
	}
	return strings.Join(strings.Fields(strings.TrimLeft(line, " !+*-=")), " "), true
}

// fetch 取得遠端更新。mirror：heads／tags 都以「不強制」的 refspec 寫入同名 ref 並 prune，被拒絕的更新（遠端改寫歷史）
// 回報在 rejected、不會覆蓋本機。track：heads 寫入 refs/remotes/origin/*（這是我們自己的追蹤 ref，可強制），tags 不強制且不 prune。
func (e *engine) fetch(ctx context.Context, s Sync, t *target) (rejected, notes []string, err error) {
	o := t.netOpts(t.dir, t.root, false)
	if s.Mode == ModeMirror {
		_, err := e.run(ctx, o, "fetch", "--prune", "--no-tags", "--no-write-fetch-head", t.url, "refs/heads/*:refs/heads/*", "refs/tags/*:refs/tags/*")
		if err == nil {
			return nil, nil, nil
		}
		var ee *safe.ExitError
		if errors.As(err, &ee) {
			for _, ln := range strings.Split(ee.Stderr, "\n") {
				if r, ok := rejectedRe(ln); ok {
					rejected = append(rejected, r)
				}
			}
			if len(rejected) > 0 {
				return rejected, nil, nil
			}
		}
		return nil, nil, err
	}
	if _, err := e.run(ctx, o, "fetch", "--prune", "--no-tags", "--no-write-fetch-head", t.url, "+refs/heads/*:refs/remotes/origin/*"); err != nil {
		return nil, nil, err
	}
	if _, err := e.run(ctx, o, "fetch", "--no-tags", "--no-write-fetch-head", t.url, "refs/tags/*:refs/tags/*"); err != nil {
		var ee *safe.ExitError
		if errors.As(err, &ee) && strings.Contains(ee.Stderr, "would clobber existing tag") {
			notes = append(notes, "some tags changed on the remote and were not overwritten locally")
			return nil, notes, nil
		}
		return nil, nil, err
	}
	return nil, nil, nil
}

// inProgress 回傳 repo 是否有進行中的 merge／rebase／cherry-pick／revert。
func inProgress(t *target) bool {
	gd, _, err := safe.GitDir(t.dir, t.root)
	if err != nil {
		return true
	}
	for _, f := range []string{"MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"} {
		if _, err := os.Lstat(filepath.Join(gd, f)); err == nil {
			return true
		}
	}
	return false
}

// cannotAutoPull 回傳不能自動更新工作目錄的原因；空字串表示可以。
func (e *engine) cannotAutoPull(ctx context.Context, t *target) (string, error) {
	if inProgress(t) {
		return "a merge, rebase or cherry-pick is in progress", nil
	}
	st, err := e.out(ctx, t.repoOpts(), "status", "--porcelain")
	if err != nil {
		return "", err
	}
	if st != "" {
		return "the working tree has local changes", nil
	}
	return "", nil
}

// evalTrack 比較本機與遠端追蹤分支，必要時 fast-forward；絕不 reset／force／覆寫本機變更。
func (e *engine) evalTrack(ctx context.Context, t *target, res *syncResult, prev Sync, oldRemote string, changed bool, notes []string) error {
	o := t.repoOpts()
	b := prev.Branch
	remoteRef := "refs/remotes/origin/" + b
	rtip, err := e.revParse(ctx, o, remoteRef)
	if err != nil {
		return err
	}
	if rtip == "" {
		return fmt.Errorf("branch %q does not exist on the remote", b)
	}
	cur, _ := e.out(ctx, o, "symbolic-ref", "-q", "--short", "HEAD")
	localRef := "HEAD"
	if cur != b {
		if h, _ := e.revParse(ctx, o, "refs/heads/"+b); h != "" {
			localRef = "refs/heads/" + b
		}
	}
	head, err := e.revParse(ctx, o, localRef)
	if err != nil {
		return err
	}
	counts, err := e.out(ctx, o, "rev-list", "--left-right", "--count", localRef+"..."+remoteRef)
	if err != nil {
		return err
	}
	var ahead, behind int
	if f := strings.Fields(counts); len(f) == 2 {
		ahead, _ = strconv.Atoi(f[0])
		behind, _ = strconv.Atoi(f[1])
	}
	msg := strings.Join(notes, "; ")
	oldLocal := head
	merged := false
	switch {
	case behind > 0 && ahead == 0 && prev.AutoPull:
		reason := ""
		if localRef == "HEAD" {
			if reason, err = e.cannotAutoPull(ctx, t); err != nil {
				return err
			}
			if reason == "" {
				if _, err := e.run(ctx, o, "merge", "--ff-only", "--no-edit", remoteRef); err != nil {
					return err
				}
				merged = true
			}
		} else if _, err := e.run(ctx, o, "update-ref", "-m", "webos sync: fast-forward", localRef, rtip, head); err != nil {
			return err
		} else {
			merged = true
		}
		if merged {
			head, ahead, behind = rtip, 0, 0
		} else {
			msg = joinMsg(msg, fmt.Sprintf("behind by %d commit(s); not updated because %s", behind, reason))
		}
	case behind > 0 && ahead == 0:
		msg = joinMsg(msg, fmt.Sprintf("behind by %d commit(s); auto-pull is off", behind))
	}
	res.s.Head, res.s.RemoteHead, res.s.Ahead, res.s.Behind = head, rtip, ahead, behind
	res.hist.Message = msg
	switch {
	case ahead > 0 && behind > 0:
		res.s.State = StateDiverged
		res.hist.Result = ResultDiverged
		res.hist.Message = joinMsg(fmt.Sprintf("local and remote have diverged (%d ahead, %d behind); nothing was changed", ahead, behind), msg)
		res.s.LastError = res.hist.Message
		res.hist.OldHead, res.hist.NewHead = oldRemote, rtip
	default:
		res.s.State = StateIdle
		res.s.LastSynced = res.s.LastChecked
		switch {
		case merged:
			res.hist.Result = ResultUpdated
			res.hist.OldHead, res.hist.NewHead = oldLocal, head
			res.hist.NewCommits = e.countNew(ctx, o, oldLocal, head)
			res.hist.Message = joinMsg("fast-forwarded", msg)
		case rtip != oldRemote:
			res.hist.Result = ResultUpdated
			res.hist.OldHead, res.hist.NewHead = oldRemote, rtip
			res.hist.NewCommits = e.countNew(ctx, o, oldRemote, rtip)
		case changed:
			res.hist.Result = ResultUpdated
			res.hist.Message = joinMsg("other branches or tags changed", msg)
		}
	}
	return nil
}

func joinMsg(a, b string) string {
	switch {
	case a == "":
		return b
	case b == "":
		return a
	}
	return a + "; " + b
}

// cloneOnce 建立目的地並做初次 clone。
func (e *engine) cloneOnce(ctx context.Context, s Sync, groups []string) (res syncResult, err error) {
	p := principalOf(s.Owner, groups)
	parentV, base := splitDest(s.Dest)
	parentDir, parentRoot, err := e.vfs.RealDir(ctx, p, parentV, true)
	if err != nil {
		return syncResult{}, classifyDestErr(err)
	}
	t, err := e.resolveRemote(ctx, s, p)
	if err != nil {
		return syncResult{}, err
	}
	defer t.cleanup()

	dest := filepath.Join(parentDir, base)
	if err := os.Mkdir(dest, 0o755); err != nil {
		if !os.IsExist(err) {
			return syncResult{}, fmt.Errorf("cannot create the destination: %w", pathCause(err))
		}
		// 重新啟動後接續：只接受既有的「空目錄」。
		fi, lerr := os.Lstat(dest)
		if lerr != nil || !fi.IsDir() {
			return syncResult{}, permanent("the destination already exists")
		}
		if ents, rerr := os.ReadDir(dest); rerr != nil || len(ents) > 0 {
			return syncResult{}, permanent("the destination already exists and is not empty")
		}
	}
	created, serr := os.Lstat(dest)
	if serr != nil {
		return syncResult{}, serr
	}
	defer func() {
		if err == nil {
			return
		}
		// 只清掉我們自己建立（或確認為空）的目錄；換成別的東西就不碰。
		if fi, lerr := os.Lstat(dest); lerr == nil && os.SameFile(fi, created) {
			_ = os.RemoveAll(dest)
		}
	}()
	t.dir, t.root = dest, parentRoot

	refs, err := e.lsRemote(ctx, t)
	if err != nil {
		return syncResult{}, err
	}
	if !hasHeads(refs) {
		return syncResult{}, errors.New("the remote has no branches (empty repositories are not supported)")
	}
	args := []string{"clone", "--no-hardlinks"}
	if s.Mode == ModeMirror {
		args = append(args, "--bare")
	}
	if s.Branch != "" {
		args = append(args, "--branch", s.Branch)
	}
	args = append(args, t.url, ".")
	if _, err := e.run(ctx, t.netOpts(dest, parentRoot, true), args...); err != nil {
		return syncResult{}, t.redact(err)
	}
	o := t.repoOpts()
	branch, _ := e.out(ctx, o, "symbolic-ref", "-q", "--short", "HEAD")
	if branch == "" {
		return syncResult{}, errors.New("the branch to track is not a branch (tags cannot be tracked)")
	}
	head, err := e.revParse(ctx, o, "refs/heads/"+branch)
	if err != nil || head == "" {
		return syncResult{}, fmt.Errorf("cannot resolve branch %q after clone", branch)
	}
	roots, _ := e.out(ctx, o, "rev-list", "--max-parents=0", head)
	root := ""
	for _, r := range strings.Fields(roots) {
		if root == "" || r < root {
			root = r
		}
	}
	now := e.clock.Now().UTC()
	res.s = s
	res.s.Branch, res.s.Head, res.s.RemoteHead, res.s.rootCommit = branch, head, head, root
	res.s.State, res.s.LastError, res.s.LastChecked, res.s.LastSynced = StateIdle, "", now, now
	res.s.Ahead, res.s.Behind, res.s.fails = 0, 0, 0
	res.s.snapshot = snapshotHash(refs) // clone 之前取得：clone 期間遠端若又前進，下次輪詢會偵測到
	res.fetched = true
	res.hist = HistoryEntry{Time: now, Trigger: TriggerManual, NewHead: head, Result: ResultUpdated, Message: "initial clone"}
	res.hist.NewCommits = e.countNew(ctx, o, "", head)
	return res, nil
}

// removeFiles 刪除 sync 的本機目錄（使用者明確要求時）。必須有 write 權限，且確認它仍是這個 sync 的 repo。
func (e *engine) removeFiles(ctx context.Context, s Sync, p vfs.Principal) error {
	dir, root, err := e.vfs.RealDir(ctx, p, s.Dest, true)
	if err != nil {
		return err
	}
	if filepath.Clean(dir) == filepath.Clean(root) {
		return errors.New("refusing to delete a volume root")
	}
	t := &target{dir: dir, root: root}
	r, err := safe.ValidateRemote(s.URL, e.policy())
	if err != nil {
		return err
	}
	t.url = r.URL
	if r.Kind == "local" {
		src, _, rerr := e.vfs.RealDir(ctx, p, r.Path, false)
		if rerr != nil {
			return fmt.Errorf("cannot confirm the directory belongs to this sync: %w", rerr)
		}
		t.url = src
	}
	if err := e.verifyDest(ctx, s, t); err != nil {
		return fmt.Errorf("refusing to delete files: %w", err)
	}
	return os.RemoveAll(dir)
}
