package git

import (
	"context"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

const maxStatusFiles = 20000

// FileStatus 是 status 的一個檔案。
type FileStatus struct {
	Path       string `json:"path"`
	OrigPath   string `json:"orig_path,omitempty"`
	Index      string `json:"index"`
	Worktree   string `json:"worktree"`
	Conflicted bool   `json:"conflicted"`
}

// Status 是工作目錄狀態。
type Status struct {
	Branch    string       `json:"branch"`
	Head      string       `json:"head"`
	Detached  bool         `json:"detached"`
	Upstream  string       `json:"upstream"`
	Ahead     int          `json:"ahead"`
	Behind    int          `json:"behind"`
	State     *string      `json:"state"`
	Files     []FileStatus `json:"files"`
	Truncated bool         `json:"truncated,omitempty"`
}

// Status 回傳 repo 狀態（`status --porcelain=v2 -z --branch`）。
func (s *Service) Status(ctx context.Context, p Principal, repoPath string) (*Status, error) {
	r, err := s.open(ctx, p, repoPath, false)
	if err != nil {
		return nil, err
	}
	return r.status(ctx)
}

func (r *repo) status(ctx context.Context) (*Status, error) {
	res, err := r.git(ctx, "status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all", "--ignore-submodules=all")
	if err != nil {
		return nil, err
	}
	st := parseStatus(res.Stdout)
	gd, _, err := r.gitDir()
	if err != nil {
		return nil, err
	}
	st.State = repoState(gd)
	return st, nil
}

func parseStatus(out []byte) *Status {
	st := &Status{Files: []FileStatus{}}
	recs := strings.Split(string(out), "\x00")
	for i := 0; i < len(recs); i++ {
		rec := recs[i]
		if rec == "" {
			continue
		}
		if strings.HasPrefix(rec, "# ") {
			parseBranchHeader(st, rec[2:])
			continue
		}
		if len(st.Files) >= maxStatusFiles {
			st.Truncated = true
			if rec[0] == '2' {
				i++
			}
			continue
		}
		switch rec[0] {
		case '1':
			f := strings.SplitN(rec, " ", 9)
			if len(f) == 9 {
				st.Files = append(st.Files, fileFromXY(f[1], f[8], ""))
			}
		case '2':
			f := strings.SplitN(rec, " ", 10)
			orig := ""
			if i+1 < len(recs) {
				i++
				orig = recs[i]
			}
			if len(f) == 10 {
				st.Files = append(st.Files, fileFromXY(f[1], f[9], orig))
			}
		case 'u':
			f := strings.SplitN(rec, " ", 11)
			if len(f) == 11 {
				fs := fileFromXY(f[1], f[10], "")
				fs.Conflicted = true
				st.Files = append(st.Files, fs)
			}
		case '?':
			st.Files = append(st.Files, FileStatus{Path: rec[2:], Index: "?", Worktree: "?"})
		}
	}
	return st
}

func fileFromXY(xy, path, orig string) FileStatus {
	f := FileStatus{Path: path, OrigPath: orig, Index: ".", Worktree: "."}
	if len(xy) == 2 {
		f.Index, f.Worktree = xy[:1], xy[1:]
	}
	return f
}

func parseBranchHeader(st *Status, h string) {
	key, val, _ := strings.Cut(h, " ")
	switch key {
	case "branch.oid":
		if val != "(initial)" {
			st.Head = val
		}
	case "branch.head":
		if val == "(detached)" {
			st.Detached = true
		} else {
			st.Branch = val
		}
	case "branch.upstream":
		st.Upstream = val
	case "branch.ab":
		for _, f := range strings.Fields(val) {
			n, _ := strconv.Atoi(f[1:])
			switch f[0] {
			case '+':
				st.Ahead = n
			case '-':
				st.Behind = n
			}
		}
	}
}

// repoState 依 .git 內的標記檔判斷進行中的操作。
func repoState(gitDir string) *string {
	exists := func(n string) bool { _, err := os.Lstat(filepath.Join(gitDir, n)); return err == nil }
	var s string
	switch {
	case exists("rebase-merge") || exists("rebase-apply"):
		s = "rebase"
	case exists("MERGE_HEAD"):
		s = "merge"
	case exists("CHERRY_PICK_HEAD"):
		s = "cherry-pick"
	case exists("REVERT_HEAD"):
		s = "revert"
	default:
		return nil
	}
	return &s
}
