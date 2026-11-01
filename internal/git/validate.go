package git

import (
	"context"
	"strings"

	"webos/internal/git/safe"
)

// 驗證輔助：所有使用者提供的字串都要先通過這裡，才能放進 git 命令列。

func checkRev(rev string) error {
	if err := safe.ValidateRev(rev); err != nil || strings.Contains(rev, ":") {
		return badRequest("invalid revision")
	}
	return nil
}

func checkRange(rev string) error {
	if err := safe.ValidateRange(rev); err != nil || strings.Contains(rev, ":") {
		return badRequest("invalid revision")
	}
	return nil
}

func checkRefName(n string) error {
	if err := safe.ValidateRefName(n); err != nil {
		return badRequest("invalid ref name")
	}
	return nil
}

func checkRemoteName(n string) error {
	if err := safe.ValidateRemoteName(n); err != nil {
		return badRequest("invalid remote name")
	}
	return nil
}

// cleanPath 驗證 repo 內的相對路徑（允許結尾的 "/" 與開頭的 "./"）。
func cleanPath(p string) (string, error) {
	p = strings.TrimPrefix(p, "./")
	p = strings.TrimSuffix(p, "/")
	if err := safe.ValidateRelPath(p); err != nil {
		return "", badRequest("invalid path")
	}
	for _, c := range p {
		if c < 0x20 || c == 0x7f || c == '"' {
			return "", badRequest("invalid path")
		}
	}
	return p, nil
}

// cleanPaths 驗證路徑清單（非空、數量受限）。
func cleanPaths(ps []string) ([]string, error) {
	if len(ps) == 0 {
		return nil, badRequest("paths is required")
	}
	if len(ps) > defaultStageLimit {
		return nil, badRequest("too many paths")
	}
	out := make([]string, 0, len(ps))
	for _, p := range ps {
		c, err := cleanPath(p)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, nil
}

// lit 把路徑變成不做萬用字元與魔法展開的 pathspec。
func lit(p string) string { return ":(literal)" + p }

func lits(ps []string) []string {
	out := make([]string, len(ps))
	for i, p := range ps {
		out[i] = lit(p)
	}
	return out
}

// resolveCommit 把 rev 解析成 commit 的完整 SHA。
func (r *repo) resolveCommit(ctx context.Context, rev string) (string, error) {
	if rev == "" {
		rev = "HEAD"
	}
	if err := checkRev(rev); err != nil {
		return "", err
	}
	res, err := r.s.Runner.Run(ctx, r.opts(), "rev-parse", "--verify", "--quiet", "--end-of-options", rev+"^{commit}")
	if err != nil {
		if _, ok := err.(*safe.ExitError); ok {
			return "", notFound("revision %q not found", rev)
		}
		return "", r.fail(err)
	}
	return strings.TrimSpace(string(res.Stdout)), nil
}
