package git

import (
	"context"
	"regexp"
	"strconv"
	"strings"
	"time"
)

func rfc3339(unix int64) string {
	if unix == 0 {
		return ""
	}
	return time.Unix(unix, 0).UTC().Format(time.RFC3339)
}

func atoi64(s string) int64 { n, _ := strconv.ParseInt(strings.TrimSpace(s), 10, 64); return n }

// BranchInfo 是 refs 的本機分支。
type BranchInfo struct {
	Name     string `json:"name"`
	Sha      string `json:"sha"`
	Upstream string `json:"upstream"`
	Ahead    int    `json:"ahead"`
	Behind   int    `json:"behind"`
	Current  bool   `json:"current"`
	Subject  string `json:"subject"`
	Time     string `json:"time"`
}

// RemoteBranch 是遠端追蹤分支。
type RemoteBranch struct {
	Name string `json:"name"`
	Sha  string `json:"sha"`
}

// TagInfo 是標籤。
type TagInfo struct {
	Name      string `json:"name"`
	Sha       string `json:"sha"`
	Target    string `json:"target"`
	Annotated bool   `json:"annotated"`
	Message   string `json:"message"`
	Tagger    string `json:"tagger"`
	Time      string `json:"time"`
}

// StashInfo 是 stash 項目。
type StashInfo struct {
	Index   int    `json:"index"`
	Message string `json:"message"`
	Time    string `json:"time"`
}

// Refs 是 refs 端點的回應。
type Refs struct {
	Head           string         `json:"head"`
	Detached       bool           `json:"detached"`
	Branches       []BranchInfo   `json:"branches"`
	RemoteBranches []RemoteBranch `json:"remote_branches"`
	Tags           []TagInfo      `json:"tags"`
	Stashes        []StashInfo    `json:"stashes"`
}

var trackRe = regexp.MustCompile(`(ahead|behind) (\d+)`)

const (
	fieldSep = "\x1f"
	recSep   = "\x1e"
)

func (r *repo) forEachRef(ctx context.Context, format string, patterns ...string) ([][]string, error) {
	args := append([]string{"for-each-ref", "--format=" + format + "%1e"}, patterns...)
	res, err := r.git(ctx, args...)
	if err != nil {
		return nil, err
	}
	var out [][]string
	for _, rec := range strings.Split(string(res.Stdout), recSep) {
		rec = strings.TrimLeft(rec, "\r\n")
		if rec == "" {
			continue
		}
		out = append(out, strings.Split(rec, fieldSep))
	}
	return out, nil
}

// Refs 回傳分支、遠端分支、標籤與 stash。
func (s *Service) Refs(ctx context.Context, p Principal, repoPath string) (*Refs, error) {
	r, err := s.open(ctx, p, repoPath, false)
	if err != nil {
		return nil, err
	}
	return r.refs(ctx)
}

func (r *repo) refs(ctx context.Context) (*Refs, error) {
	out := &Refs{Branches: []BranchInfo{}, RemoteBranches: []RemoteBranch{}, Tags: []TagInfo{}, Stashes: []StashInfo{}}

	if res, err := r.s.Runner.Run(ctx, r.opts(), "symbolic-ref", "-q", "--short", "HEAD"); err == nil {
		out.Head = strings.TrimSpace(string(res.Stdout))
	} else if sha, e2 := r.text(ctx, "rev-parse", "--verify", "--quiet", "HEAD"); e2 == nil {
		out.Head, out.Detached = sha, true
	}

	rows, err := r.forEachRef(ctx, "%(refname)%1f%(objectname)%1f%(upstream:short)%1f%(upstream:track)%1f%(HEAD)%1f%(contents:subject)%1f%(committerdate:unix)", "refs/heads")
	if err != nil {
		return nil, err
	}
	for _, f := range rows {
		if len(f) < 7 {
			continue
		}
		b := BranchInfo{Name: strings.TrimPrefix(f[0], "refs/heads/"), Sha: f[1], Upstream: f[2], Current: strings.TrimSpace(f[4]) == "*",
			Subject: f[5], Time: rfc3339(atoi64(f[6]))}
		for _, m := range trackRe.FindAllStringSubmatch(f[3], -1) {
			n, _ := strconv.Atoi(m[2])
			if m[1] == "ahead" {
				b.Ahead = n
			} else {
				b.Behind = n
			}
		}
		out.Branches = append(out.Branches, b)
	}

	rows, err = r.forEachRef(ctx, "%(refname)%1f%(objectname)", "refs/remotes")
	if err != nil {
		return nil, err
	}
	for _, f := range rows {
		if len(f) < 2 || strings.HasSuffix(f[0], "/HEAD") {
			continue
		}
		out.RemoteBranches = append(out.RemoteBranches, RemoteBranch{Name: strings.TrimPrefix(f[0], "refs/remotes/"), Sha: f[1]})
	}

	rows, err = r.forEachRef(ctx, "%(refname)%1f%(objectname)%1f%(*objectname)%1f%(objecttype)%1f%(taggername)%1f%(taggerdate:unix)%1f%(creatordate:unix)%1f%(contents)", "--sort=-creatordate", "refs/tags")
	if err != nil {
		return nil, err
	}
	for _, f := range rows {
		if len(f) < 8 {
			continue
		}
		t := TagInfo{Name: strings.TrimPrefix(f[0], "refs/tags/"), Sha: f[1], Target: f[1], Annotated: f[3] == "tag"}
		if t.Annotated {
			if f[2] != "" {
				t.Target = f[2]
			}
			t.Tagger = f[4]
			t.Time = rfc3339(atoi64(f[5]))
			t.Message = truncate(strings.TrimSpace(f[7]), 4096)
		} else {
			t.Time = rfc3339(atoi64(f[6]))
		}
		out.Tags = append(out.Tags, t)
	}

	if res, err := r.git(ctx, "stash", "list", "--format=%gd%x1f%ct%x1f%gs%x1e"); err == nil {
		for _, rec := range strings.Split(string(res.Stdout), recSep) {
			f := strings.Split(strings.TrimLeft(rec, "\r\n"), fieldSep)
			if len(f) < 3 {
				continue
			}
			idx := strings.TrimSuffix(strings.TrimPrefix(f[0], "stash@{"), "}")
			n, _ := strconv.Atoi(idx)
			out.Stashes = append(out.Stashes, StashInfo{Index: n, Time: rfc3339(atoi64(f[1])), Message: f[2]})
		}
	}
	return out, nil
}
