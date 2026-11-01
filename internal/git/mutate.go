package git

import (
	"context"
	"errors"
	"strconv"
	"strings"

	"webos/internal/git/safe"
	"webos/internal/vfs"
)

const maxMessageBytes = 64 << 10

type pathsParams struct {
	Paths   []string `json:"paths"`
	Confirm bool     `json:"confirm"`
}

type stagePatchParams struct {
	Patch   string `json:"patch"`
	Reverse bool   `json:"reverse"`
}

type commitParams struct {
	Message string `json:"message"`
	Amend   bool   `json:"amend"`
	SignOff bool   `json:"sign_off"`
}

type checkoutParams struct {
	Ref    string `json:"ref"`
	Sha    string `json:"sha"`
	Tag    string `json:"tag"`
	Create bool   `json:"create"`
	Force  bool   `json:"force"`
}

type branchCreateParams struct {
	Name     string `json:"name"`
	Start    string `json:"start"`
	Checkout bool   `json:"checkout"`
}

type branchDeleteParams struct {
	Name  string `json:"name"`
	Force bool   `json:"force"`
}

type branchRenameParams struct {
	Old string `json:"old"`
	New string `json:"new"`
}

type tagCreateParams struct {
	Name    string `json:"name"`
	Rev     string `json:"rev"`
	Message string `json:"message"`
}

type nameParams struct {
	Name string `json:"name"`
}

type mergeParams struct {
	Rev     string `json:"rev"`
	Mode    string `json:"mode"`
	Message string `json:"message"`
}

type rebaseParams struct {
	Onto string `json:"onto"`
}

type cherryPickParams struct {
	Revs []string `json:"revs"`
}

type revertParams struct {
	Rev string `json:"rev"`
}

type resetParams struct {
	Rev     string `json:"rev"`
	Mode    string `json:"mode"`
	Confirm bool   `json:"confirm"`
}

type stashParams struct {
	Action           string `json:"action"`
	Index            *int   `json:"index"`
	Message          string `json:"message"`
	IncludeUntracked bool   `json:"include_untracked"`
}

type opParams struct {
	Op string `json:"op"`
}

type resolveParams struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

type gitignoreParams struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

type remoteParams struct {
	Name string `json:"name"`
	URL  string `json:"url"`
}

type initParams struct {
	Branch string `json:"branch"`
}

var okResp = map[string]any{"ok": true}

// mutate 執行會改動 repo 的命令；衝突時在錯誤的 detail 加上未合併的檔案。
func (r *repo) mutate(ctx context.Context, o safe.Opts, args ...string) (safe.Result, error) {
	res, err := r.gitOpts(ctx, o, args...)
	if err != nil {
		var ge *Error
		if errors.As(err, &ge) && ge.Code == CodeConflict {
			ge.Detail["files"] = r.unmerged(ctx)
		}
	}
	return res, err
}

func (r *repo) unmerged(ctx context.Context) []string {
	files := []string{}
	if res, err := r.s.Runner.Run(ctx, r.opts(), "diff", "--name-only", "--diff-filter=U", "-z", "--ignore-submodules=all"); err == nil {
		for _, f := range strings.Split(string(res.Stdout), "\x00") {
			if f != "" {
				files = append(files, f)
			}
		}
	}
	return files
}

func (r *repo) head(ctx context.Context) string {
	sha, _ := r.text(ctx, "rev-parse", "--verify", "--quiet", "HEAD")
	return sha
}

func (r *repo) headResult(ctx context.Context) map[string]any {
	return map[string]any{"ok": true, "head": r.head(ctx)}
}

func (r *repo) hasHead(ctx context.Context) bool {
	_, err := r.s.Runner.Run(ctx, r.opts(), "rev-parse", "--verify", "--quiet", "HEAD")
	return err == nil
}

func (r *repo) stage(ctx context.Context, p pathsParams) (any, error) {
	paths, err := cleanPaths(p.Paths)
	if err != nil {
		return nil, err
	}
	_, err = r.git(ctx, append([]string{"add", "-A", "--"}, lits(paths)...)...)
	return okResp, err
}

func (r *repo) unstage(ctx context.Context, p pathsParams) (any, error) {
	paths, err := cleanPaths(p.Paths)
	if err != nil {
		return nil, err
	}
	if r.hasHead(ctx) {
		_, err = r.git(ctx, append([]string{"reset", "-q", "--"}, lits(paths)...)...)
	} else {
		_, err = r.git(ctx, append([]string{"rm", "--cached", "-r", "-q", "--ignore-unmatch", "--"}, lits(paths)...)...)
	}
	return okResp, err
}

func (r *repo) discard(ctx context.Context, p pathsParams) (any, error) {
	if !p.Confirm {
		return nil, badRequest("discard requires confirm:true")
	}
	paths, err := cleanPaths(p.Paths)
	if err != nil {
		return nil, err
	}
	res, err := r.git(ctx, append([]string{"ls-files", "-z", "--"}, lits(paths)...)...)
	if err != nil {
		return nil, err
	}
	tracked := map[string]bool{}
	for _, f := range strings.Split(string(res.Stdout), "\x00") {
		if f != "" {
			tracked[f] = true
		}
	}
	isTracked := func(p string) bool {
		if tracked[p] {
			return true
		}
		for t := range tracked {
			if strings.HasPrefix(t, p+"/") {
				return true
			}
		}
		return false
	}
	var restore, clean []string
	for _, p := range paths {
		if isTracked(p) {
			restore = append(restore, lit(p))
		} else {
			clean = append(clean, lit(p))
		}
	}
	if len(restore) > 0 {
		if _, err := r.git(ctx, append([]string{"restore", "--worktree", "--"}, restore...)...); err != nil {
			return nil, err
		}
	}
	if len(clean) > 0 {
		if _, err := r.git(ctx, append([]string{"clean", "-f", "-d", "-q", "--"}, clean...)...); err != nil {
			return nil, err
		}
	}
	return okResp, nil
}

func (r *repo) stagePatch(ctx context.Context, p stagePatchParams) (any, error) {
	patch, err := normalizePatch(p.Patch)
	if err != nil {
		return nil, err
	}
	o := r.opts()
	o.Stdin = strings.NewReader(patch)
	args := []string{"apply", "--cached", "--whitespace=nowarn"}
	if p.Reverse {
		args = append(args, "-R")
	}
	_, err = r.gitOpts(ctx, o, append(args, "-")...)
	return okResp, err
}

func (r *repo) commitOp(ctx context.Context, p commitParams) (any, error) {
	if len(p.Message) > maxMessageBytes || strings.ContainsRune(p.Message, 0) {
		return nil, badRequest("invalid message")
	}
	msg := strings.TrimSpace(p.Message)
	if msg == "" && !p.Amend {
		return nil, badRequest("message is required")
	}
	o, err := r.writeOpts(ctx)
	if err != nil {
		return nil, err
	}
	args := []string{"commit", "--quiet"}
	if p.Amend {
		args = append(args, "--amend")
	}
	if p.SignOff {
		args = append(args, "--signoff")
	}
	if msg == "" {
		args = append(args, "--no-edit")
	} else {
		args = append(args, "-F", "-")
		o.Stdin = strings.NewReader(msg + "\n")
	}
	if _, err := r.mutate(ctx, o, args...); err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "sha": r.head(ctx)}, nil
}

func (r *repo) refExists(ctx context.Context, full string) bool {
	_, err := r.s.Runner.Run(ctx, r.opts(), "show-ref", "--verify", "--quiet", full)
	return err == nil
}

func (r *repo) checkout(ctx context.Context, p checkoutParams) (any, error) {
	o, err := r.writeOpts(ctx)
	if err != nil {
		return nil, err
	}
	args := []string{"switch"}
	if p.Force {
		args = append(args, "--force")
	}
	switch {
	case p.Create:
		if err := checkRefName(p.Ref); err != nil {
			return nil, err
		}
		args = append(args, "-c", p.Ref)
		start := p.Sha
		if p.Tag != "" {
			start = "refs/tags/" + p.Tag
		}
		if start != "" {
			if err := checkRev(start); err != nil {
				return nil, err
			}
			args = append(args, start)
		}
	case p.Tag != "":
		if err := checkRefName(p.Tag); err != nil {
			return nil, err
		}
		args = append(args, "--detach", "refs/tags/"+p.Tag+"^{commit}")
	case p.Sha != "":
		if err := safe.ValidateSHA(p.Sha); err != nil {
			return nil, badRequest("invalid sha")
		}
		args = append(args, "--detach", p.Sha+"^{commit}")
	case p.Ref != "":
		if err := checkRefName(p.Ref); err != nil {
			return nil, err
		}
		if !r.refExists(ctx, "refs/heads/"+p.Ref) {
			if !r.refExists(ctx, "refs/remotes/"+p.Ref) {
				return nil, notFound("branch %q not found", p.Ref)
			}
			args = append(args, "--track")
		}
		args = append(args, p.Ref)
	default:
		return nil, badRequest("ref, sha or tag is required")
	}
	if _, err := r.mutate(ctx, o, args...); err != nil {
		return nil, err
	}
	return r.headResult(ctx), nil
}

func (r *repo) branchCreate(ctx context.Context, p branchCreateParams) (any, error) {
	if err := checkRefName(p.Name); err != nil {
		return nil, err
	}
	args := []string{"branch", "--no-track", p.Name}
	if p.Start != "" {
		if err := checkRev(p.Start); err != nil {
			return nil, err
		}
		args = append(args, p.Start)
	}
	if _, err := r.git(ctx, args...); err != nil {
		return nil, err
	}
	if p.Checkout {
		return r.checkout(ctx, checkoutParams{Ref: p.Name})
	}
	return okResp, nil
}

func (r *repo) branchDelete(ctx context.Context, p branchDeleteParams) (any, error) {
	if err := checkRefName(p.Name); err != nil {
		return nil, err
	}
	flag := "-d"
	if p.Force {
		flag = "-D"
	}
	_, err := r.git(ctx, "branch", flag, p.Name)
	return okResp, err
}

func (r *repo) branchRename(ctx context.Context, p branchRenameParams) (any, error) {
	if err := errors.Join(checkRefName(p.Old), checkRefName(p.New)); err != nil {
		return nil, badRequest("invalid branch name")
	}
	_, err := r.git(ctx, "branch", "-m", p.Old, p.New)
	return okResp, err
}

func (r *repo) tagCreate(ctx context.Context, p tagCreateParams) (any, error) {
	if err := checkRefName(p.Name); err != nil {
		return nil, err
	}
	if len(p.Message) > maxMessageBytes || strings.ContainsRune(p.Message, 0) {
		return nil, badRequest("invalid message")
	}
	o, err := r.writeOpts(ctx)
	if err != nil {
		return nil, err
	}
	args := []string{"tag"}
	if strings.TrimSpace(p.Message) != "" {
		args = append(args, "-a", "-F", "-")
		o.Stdin = strings.NewReader(strings.TrimSpace(p.Message) + "\n")
	}
	args = append(args, p.Name)
	if p.Rev != "" {
		if err := checkRev(p.Rev); err != nil {
			return nil, err
		}
		args = append(args, p.Rev)
	}
	_, err = r.gitOpts(ctx, o, args...)
	return okResp, err
}

func (r *repo) tagDelete(ctx context.Context, p nameParams) (any, error) {
	if err := checkRefName(p.Name); err != nil {
		return nil, err
	}
	_, err := r.git(ctx, "tag", "-d", p.Name)
	return okResp, err
}

func (r *repo) merge(ctx context.Context, p mergeParams) (any, error) {
	if err := checkRev(p.Rev); err != nil {
		return nil, err
	}
	o, err := r.writeOpts(ctx)
	if err != nil {
		return nil, err
	}
	args := []string{"merge", "--no-edit", "--quiet"}
	switch p.Mode {
	case "", "ff":
		args = append(args, "--ff")
	case "no-ff":
		args = append(args, "--no-ff")
	case "ff-only":
		args = append(args, "--ff-only")
	default:
		return nil, badRequest("mode must be ff, no-ff or ff-only")
	}
	if p.Message != "" {
		if len(p.Message) > maxMessageBytes || strings.ContainsRune(p.Message, 0) {
			return nil, badRequest("invalid message")
		}
		args = append(args, "-m", p.Message)
	}
	if _, err := r.mutate(ctx, o, append(args, "--end-of-options", p.Rev)...); err != nil {
		return nil, err
	}
	return r.headResult(ctx), nil
}

func (r *repo) rebase(ctx context.Context, p rebaseParams) (any, error) {
	if err := checkRev(p.Onto); err != nil {
		return nil, err
	}
	o, err := r.writeOpts(ctx)
	if err != nil {
		return nil, err
	}
	if _, err := r.mutate(ctx, o, "rebase", "--no-autostash", "--no-autosquash", "--quiet", "--end-of-options", p.Onto); err != nil {
		return nil, err
	}
	return r.headResult(ctx), nil
}

func (r *repo) cherryPick(ctx context.Context, p cherryPickParams) (any, error) {
	if len(p.Revs) == 0 || len(p.Revs) > 200 {
		return nil, badRequest("revs is required")
	}
	for _, rev := range p.Revs {
		if err := checkRev(rev); err != nil {
			return nil, err
		}
	}
	o, err := r.writeOpts(ctx)
	if err != nil {
		return nil, err
	}
	if _, err := r.mutate(ctx, o, append([]string{"cherry-pick", "--end-of-options"}, p.Revs...)...); err != nil {
		return nil, err
	}
	return r.headResult(ctx), nil
}

func (r *repo) revert(ctx context.Context, p revertParams) (any, error) {
	if err := checkRev(p.Rev); err != nil {
		return nil, err
	}
	o, err := r.writeOpts(ctx)
	if err != nil {
		return nil, err
	}
	if _, err := r.mutate(ctx, o, "revert", "--no-edit", "--end-of-options", p.Rev); err != nil {
		return nil, err
	}
	return r.headResult(ctx), nil
}

func (r *repo) reset(ctx context.Context, p resetParams) (any, error) {
	if err := checkRev(p.Rev); err != nil {
		return nil, err
	}
	mode := p.Mode
	if mode == "" {
		mode = "mixed"
	}
	switch mode {
	case "soft", "mixed":
	case "hard":
		if !p.Confirm {
			return nil, badRequest("reset --hard requires confirm:true")
		}
	default:
		return nil, badRequest("mode must be soft, mixed or hard")
	}
	o, err := r.writeOpts(ctx)
	if err != nil {
		return nil, err
	}
	if _, err := r.mutate(ctx, o, "reset", "--"+mode, "--quiet", p.Rev); err != nil {
		return nil, err
	}
	return r.headResult(ctx), nil
}

func (r *repo) stash(ctx context.Context, p stashParams) (any, error) {
	o, err := r.writeOpts(ctx)
	if err != nil {
		return nil, err
	}
	var ref string
	if p.Index != nil {
		if *p.Index < 0 || *p.Index > 100000 {
			return nil, badRequest("invalid stash index")
		}
		ref = "stash@{" + strconv.Itoa(*p.Index) + "}"
	}
	switch p.Action {
	case "push", "":
		args := []string{"stash", "push", "--quiet"}
		if p.IncludeUntracked {
			args = append(args, "--include-untracked")
		}
		if p.Message != "" {
			if len(p.Message) > 1000 || strings.ContainsAny(p.Message, "\x00") {
				return nil, badRequest("invalid message")
			}
			args = append(args, "-m", p.Message)
		}
		_, err = r.mutate(ctx, o, args...)
	case "pop", "apply", "drop":
		args := []string{"stash", p.Action, "--quiet"}
		if ref != "" {
			args = append(args, ref)
		}
		_, err = r.mutate(ctx, o, args...)
	default:
		return nil, badRequest("action must be push, pop, apply or drop")
	}
	if err != nil {
		return nil, err
	}
	return okResp, nil
}

var opCommands = map[string]string{"merge": "merge", "rebase": "rebase", "cherry-pick": "cherry-pick", "revert": "revert"}

// sequence 執行 continue／abort／skip。
func (r *repo) sequence(ctx context.Context, action string, p opParams) (any, error) {
	cmd, found := opCommands[p.Op]
	if !found {
		return nil, badRequest("op must be merge, rebase, cherry-pick or revert")
	}
	if action == "skip" && p.Op == "merge" {
		return nil, badRequest("merge cannot be skipped")
	}
	o, err := r.writeOpts(ctx)
	if err != nil {
		return nil, err
	}
	if _, err := r.mutate(ctx, o, cmd, "--"+action); err != nil {
		return nil, err
	}
	return r.headResult(ctx), nil
}

func (r *repo) resolveFile(ctx context.Context, p resolveParams) (any, error) {
	path, err := cleanPath(p.Path)
	if err != nil {
		return nil, err
	}
	if len(p.Content) > maxConflictBytes*2 {
		return nil, &Error{Code: CodeTooLarge, Message: "content is too large"}
	}
	if err := r.writeWorktree(path, []byte(p.Content)); err != nil {
		return nil, err
	}
	_, err = r.git(ctx, "add", "--", lit(path))
	return okResp, err
}

func (r *repo) remoteURL(raw string) (string, error) {
	rem, err := safe.ValidateRemote(raw, r.s.policy())
	if err != nil {
		return "", badRequest("%v", err)
	}
	return rem.URL, nil
}

func (r *repo) remoteAdd(ctx context.Context, p remoteParams) (any, error) {
	if err := checkRemoteName(p.Name); err != nil {
		return nil, err
	}
	u, err := r.remoteURL(p.URL)
	if err != nil {
		return nil, err
	}
	_, err = r.git(ctx, "remote", "add", "--", p.Name, u)
	return okResp, err
}

func (r *repo) remoteRemove(ctx context.Context, p nameParams) (any, error) {
	if err := checkRemoteName(p.Name); err != nil {
		return nil, err
	}
	_, err := r.git(ctx, "remote", "remove", "--", p.Name)
	return okResp, err
}

func (r *repo) remoteSetURL(ctx context.Context, p remoteParams) (any, error) {
	if err := checkRemoteName(p.Name); err != nil {
		return nil, err
	}
	u, err := r.remoteURL(p.URL)
	if err != nil {
		return nil, err
	}
	_, err = r.git(ctx, "remote", "set-url", "--", p.Name, u)
	return okResp, err
}

func (r *repo) quarantine(ctx context.Context) (any, error) {
	removed, err := safe.Quarantine(ctx, r.s.Runner, r.dir, r.root)
	if err != nil {
		return nil, r.fail(err)
	}
	type item struct {
		Key   string `json:"key"`
		Value string `json:"value"`
	}
	out := make([]item, 0, len(removed))
	for _, e := range removed {
		out = append(out, item{Key: e.Key, Value: e.Value})
	}
	res := map[string]any{"removed": out}
	if err := safe.CheckRepo(ctx, r.s.Runner, r.dir, r.root); err != nil {
		res["still_unsafe"] = r.fail(err).(*Error).Message
	}
	return res, nil
}

func (s *Service) initRepo(ctx context.Context, p Principal, repoPath string, ip initParams) (any, error) {
	if ip.Branch != "" {
		if err := checkRefName(ip.Branch); err != nil {
			return nil, err
		}
	}
	r, err := s.openRaw(ctx, p, repoPath, true)
	if err != nil {
		var ge *Error
		if !errors.As(err, &ge) || ge.Code != CodeNotFound {
			return nil, err
		}
		if err := s.mkdirAll(ctx, p, strings.TrimSpace(repoPath)); err != nil {
			return nil, err
		}
		if r, err = s.openRaw(ctx, p, repoPath, true); err != nil {
			return nil, err
		}
	}
	if _, _, err := safe.GitDir(r.dir, r.root); err == nil {
		return map[string]any{"ok": true, "created": false}, nil
	} else if !errors.Is(err, safe.ErrNotRepo) {
		return nil, r.fail(err)
	}
	args := []string{"init", "--quiet", "--template="}
	if ip.Branch != "" {
		args = append(args, "--initial-branch="+ip.Branch)
	}
	o := r.opts()
	o.NoRepo = true
	if _, err := r.gitOpts(ctx, o, args...); err != nil {
		return nil, err
	}
	return map[string]any{"ok": true, "created": true}, nil
}

// mkdirAll 逐層建立缺少的目錄（VFS 的 Mkdir 只建立一層）。
func (s *Service) mkdirAll(ctx context.Context, p Principal, vpath string) error {
	vp, err := vfs.ParsePath(vpath)
	if err != nil {
		return mapError(err, scrubber{})
	}
	cur := ""
	for _, seg := range strings.Split(strings.Trim(vp.Path, "/"), "/") {
		cur += "/" + seg
		if _, err := s.VFS.Mkdir(ctx, p, vp.Volume+":"+cur); err != nil && !errors.Is(err, vfs.ErrExist) {
			return mapError(err, scrubber{})
		}
	}
	return nil
}
