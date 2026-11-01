package git

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
)

type handler func(ctx context.Context, r *repo, params json.RawMessage) (any, error)

type method struct {
	write bool
	fn    handler
}

func decode[T any](params json.RawMessage) (T, error) {
	var v T
	if len(bytes.TrimSpace(params)) == 0 || string(bytes.TrimSpace(params)) == "null" {
		return v, nil
	}
	dec := json.NewDecoder(bytes.NewReader(params))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&v); err != nil {
		return v, badRequest("invalid parameters: %v", err)
	}
	return v, nil
}

func read[T any](f func(ctx context.Context, r *repo, p T) (any, error)) method {
	return method{fn: func(ctx context.Context, r *repo, params json.RawMessage) (any, error) {
		p, err := decode[T](params)
		if err != nil {
			return nil, err
		}
		return f(ctx, r, p)
	}}
}

func mut[T any](f func(ctx context.Context, r *repo, p T) (any, error)) method {
	m := read(f)
	m.write = true
	return m
}

type revParams struct {
	Rev string `json:"rev"`
}

type treeParams struct {
	Rev  string `json:"rev"`
	Path string `json:"path"`
}

type blameParams struct {
	Rev  string `json:"rev"`
	Path string `json:"path"`
}

type pathParam struct {
	Path string `json:"path"`
}

type none struct{}

var methods = map[string]method{
	// 唯讀（GIT_API.md §1）
	"status":     read(func(ctx context.Context, r *repo, _ none) (any, error) { return r.status(ctx) }),
	"refs":       read(func(ctx context.Context, r *repo, _ none) (any, error) { return r.refs(ctx) }),
	"graph":      read(func(ctx context.Context, r *repo, p GraphParams) (any, error) { return r.graph(ctx, p) }),
	"commit":     read(func(ctx context.Context, r *repo, p revParams) (any, error) { return r.commit(ctx, p.Rev) }),
	"diff":       read(func(ctx context.Context, r *repo, p DiffParams) (any, error) { return r.diff(ctx, p) }),
	"tree":       read(func(ctx context.Context, r *repo, p treeParams) (any, error) { return r.tree(ctx, p.Rev, p.Path) }),
	"blame":      read(func(ctx context.Context, r *repo, p blameParams) (any, error) { return r.blame(ctx, p.Rev, p.Path) }),
	"filelog":    read(func(ctx context.Context, r *repo, p FileLogParams) (any, error) { return r.filelog(ctx, p) }),
	"search":     read(func(ctx context.Context, r *repo, p SearchParams) (any, error) { return r.search(ctx, p) }),
	"resolve":    read(func(ctx context.Context, r *repo, p revParams) (any, error) { return r.resolve(ctx, p.Rev) }),
	"remotes":    read(func(ctx context.Context, r *repo, _ none) (any, error) { return remotesResult(r.remotes(ctx)) }),
	"submodules": read(func(ctx context.Context, r *repo, _ none) (any, error) { return submodulesResult(r.submodules(ctx)) }),
	"gitignore":  read(func(ctx context.Context, r *repo, p pathParam) (any, error) { return r.gitignoreGet(p.Path) }),
	"conflict":   read(func(ctx context.Context, r *repo, p pathParam) (any, error) { return r.conflict(ctx, p.Path) }),

	// 變更（GIT_API.md §2）
	"stage":         mut(func(ctx context.Context, r *repo, p pathsParams) (any, error) { return r.stage(ctx, p) }),
	"unstage":       mut(func(ctx context.Context, r *repo, p pathsParams) (any, error) { return r.unstage(ctx, p) }),
	"discard":       mut(func(ctx context.Context, r *repo, p pathsParams) (any, error) { return r.discard(ctx, p) }),
	"stage-patch":   mut(func(ctx context.Context, r *repo, p stagePatchParams) (any, error) { return r.stagePatch(ctx, p) }),
	"commit/create": mut(func(ctx context.Context, r *repo, p commitParams) (any, error) { return r.commitOp(ctx, p) }),
	"checkout":      mut(func(ctx context.Context, r *repo, p checkoutParams) (any, error) { return r.checkout(ctx, p) }),
	"branch/create": mut(func(ctx context.Context, r *repo, p branchCreateParams) (any, error) { return r.branchCreate(ctx, p) }),
	"branch/delete": mut(func(ctx context.Context, r *repo, p branchDeleteParams) (any, error) { return r.branchDelete(ctx, p) }),
	"branch/rename": mut(func(ctx context.Context, r *repo, p branchRenameParams) (any, error) { return r.branchRename(ctx, p) }),
	"tag/create":    mut(func(ctx context.Context, r *repo, p tagCreateParams) (any, error) { return r.tagCreate(ctx, p) }),
	"tag/delete":    mut(func(ctx context.Context, r *repo, p nameParams) (any, error) { return r.tagDelete(ctx, p) }),
	"merge":         mut(func(ctx context.Context, r *repo, p mergeParams) (any, error) { return r.merge(ctx, p) }),
	"rebase":        mut(func(ctx context.Context, r *repo, p rebaseParams) (any, error) { return r.rebase(ctx, p) }),
	"cherry-pick":   mut(func(ctx context.Context, r *repo, p cherryPickParams) (any, error) { return r.cherryPick(ctx, p) }),
	"revert":        mut(func(ctx context.Context, r *repo, p revertParams) (any, error) { return r.revert(ctx, p) }),
	"reset":         mut(func(ctx context.Context, r *repo, p resetParams) (any, error) { return r.reset(ctx, p) }),
	"stash":         mut(func(ctx context.Context, r *repo, p stashParams) (any, error) { return r.stash(ctx, p) }),
	"continue":      mut(func(ctx context.Context, r *repo, p opParams) (any, error) { return r.sequence(ctx, "continue", p) }),
	"abort":         mut(func(ctx context.Context, r *repo, p opParams) (any, error) { return r.sequence(ctx, "abort", p) }),
	"skip":          mut(func(ctx context.Context, r *repo, p opParams) (any, error) { return r.sequence(ctx, "skip", p) }),
	"resolve/write": mut(func(ctx context.Context, r *repo, p resolveParams) (any, error) { return r.resolveFile(ctx, p) }),
	"gitignore/put": mut(func(ctx context.Context, r *repo, p gitignoreParams) (any, error) {
		res, err := r.gitignorePut(p.Path, p.Content)
		return res, err
	}),
	"remote/add":     mut(func(ctx context.Context, r *repo, p remoteParams) (any, error) { return r.remoteAdd(ctx, p) }),
	"remote/remove":  mut(func(ctx context.Context, r *repo, p nameParams) (any, error) { return r.remoteRemove(ctx, p) }),
	"remote/set-url": mut(func(ctx context.Context, r *repo, p remoteParams) (any, error) { return r.remoteSetURL(ctx, p) }),
	"quarantine":     mut(func(ctx context.Context, r *repo, _ none) (any, error) { return r.quarantine(ctx) }),
}

func remotesResult(list []RemoteInfo, err error) (any, error) {
	if err != nil {
		return nil, err
	}
	return map[string]any{"remotes": list}, nil
}

func submodulesResult(list []SubmoduleInfo, err error) (any, error) {
	if err != nil {
		return nil, err
	}
	return map[string]any{"submodules": list}, nil
}

// IsWrite 回報 method 是否需要 write 權限（未知 method 回 false, false）。
func IsWrite(name string) (write, known bool) {
	if name == "init" {
		return true, true
	}
	m, ok := methods[name]
	return m.write, ok
}

// Call 執行 name 指定的讀取或變更操作，回傳可直接 JSON 編碼的結果。
func (s *Service) Call(ctx context.Context, p Principal, name, repoPath string, params json.RawMessage) (any, error) {
	name = strings.Trim(name, "/")
	if name == "init" {
		ip, err := decode[initParams](params)
		if err != nil {
			return nil, err
		}
		return s.initRepo(ctx, p, repoPath, ip)
	}
	m, ok := methods[name]
	if !ok {
		return nil, badRequest("unknown method %q", name)
	}
	open := s.open
	if name == "quarantine" {
		open = s.openRaw // 要修復的正是通不過檢查的 repo
	}
	r, err := open(ctx, p, repoPath, m.write)
	if err != nil {
		return nil, err
	}
	return m.fn(ctx, r, params)
}

// Run 執行長時間操作（clone、fetch、pull、push），params 是該操作的 JSON 參數。
func (s *Service) Run(ctx context.Context, p Principal, op string, params json.RawMessage, progress Progress) (any, error) {
	switch op {
	case "clone":
		v, err := decode[CloneParams](params)
		if err != nil {
			return nil, err
		}
		return s.Clone(ctx, p, v, progress)
	case "fetch":
		v, err := decode[FetchParams](params)
		if err != nil {
			return nil, err
		}
		return s.Fetch(ctx, p, v, progress)
	case "pull":
		v, err := decode[PullParams](params)
		if err != nil {
			return nil, err
		}
		return s.Pull(ctx, p, v, progress)
	case "push":
		v, err := decode[PushParams](params)
		if err != nil {
			return nil, err
		}
		return s.Push(ctx, p, v, progress)
	}
	return nil, badRequest("unknown operation %q", op)
}
