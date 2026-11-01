package git

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/url"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"webos/internal/git/safe"
)

func asExit(err error) (*safe.ExitError, bool) {
	var ee *safe.ExitError
	if errors.As(err, &ee) {
		return ee, true
	}
	return nil, false
}

// ---- tree ----

// TreeEntry 是 tree 的一個項目。
type TreeEntry struct {
	Name string `json:"name"`
	Type string `json:"type"` // blob | tree | symlink | submodule
	Mode string `json:"mode"`
	Size *int64 `json:"size,omitempty"`
	Sha  string `json:"sha"`
}

// Tree 是 tree 端點的回應。
type Tree struct {
	RevSha  string      `json:"rev_sha"`
	Path    string      `json:"path"`
	Entries []TreeEntry `json:"entries"`
}

// Tree 列出任意 rev 下某目錄的內容。
func (s *Service) Tree(ctx context.Context, p Principal, repoPath, rev, path string) (*Tree, error) {
	r, err := s.open(ctx, p, repoPath, false)
	if err != nil {
		return nil, err
	}
	return r.tree(ctx, rev, path)
}

func (r *repo) tree(ctx context.Context, rev, path string) (*Tree, error) {
	sha, err := r.resolveCommit(ctx, rev)
	if err != nil {
		return nil, err
	}
	spec := sha
	if path != "" {
		if path, err = cleanPath(path); err != nil {
			return nil, err
		}
		spec = sha + ":" + path
	}
	res, err := r.git(ctx, "ls-tree", "-z", "-l", spec)
	if err != nil {
		if ge := new(Error); errors.As(err, &ge) && ge.Code == CodeGitFailed {
			return nil, notFound("path not found or not a directory")
		}
		return nil, err
	}
	t := &Tree{RevSha: sha, Path: path, Entries: []TreeEntry{}}
	for _, rec := range strings.Split(string(res.Stdout), "\x00") {
		meta, name, ok := strings.Cut(rec, "\t")
		if !ok {
			continue
		}
		f := strings.Fields(meta)
		if len(f) < 4 {
			continue
		}
		e := TreeEntry{Name: name, Mode: f[0], Sha: f[2]}
		switch {
		case f[1] == "tree":
			e.Type = "tree"
		case f[1] == "commit":
			e.Type = "submodule"
		case f[0] == "120000":
			e.Type = "symlink"
		default:
			e.Type = "blob"
		}
		if f[3] != "-" {
			n := atoi64(f[3])
			e.Size = &n
		}
		t.Entries = append(t.Entries, e)
	}
	sort.SliceStable(t.Entries, func(i, j int) bool {
		di, dj := t.Entries[i].Type == "tree", t.Entries[j].Type == "tree"
		if di != dj {
			return di
		}
		return strings.ToLower(t.Entries[i].Name) < strings.ToLower(t.Entries[j].Name)
	})
	return t, nil
}

// ---- file (blob) ----

// BlobInfo 描述一個 blob。
type BlobInfo struct {
	Sha  string
	Size int64
}

// ReadBlob 把 rev:path 的原始位元組寫到 w。onInfo 在寫入前被呼叫（可用來送出標頭）；大小超過 max 時回 too_large。
func (s *Service) ReadBlob(ctx context.Context, p Principal, repoPath, rev, path string, max int64, onInfo func(BlobInfo) error, w io.Writer) error {
	r, err := s.open(ctx, p, repoPath, false)
	if err != nil {
		return err
	}
	if max <= 0 {
		max = defaultFileLimit
	}
	sha, err := r.resolveCommit(ctx, rev)
	if err != nil {
		return err
	}
	if path, err = cleanPath(path); err != nil {
		return err
	}
	o := r.opts()
	o.Stdin = strings.NewReader(sha + ":" + path + "\n")
	res, err := r.gitOpts(ctx, o, "cat-file", "--batch-check")
	if err != nil {
		return err
	}
	f := strings.Fields(strings.TrimSpace(string(res.Stdout)))
	if len(f) != 3 || f[1] != "blob" {
		return notFound("file not found")
	}
	size := atoi64(f[2])
	if size > max {
		return &Error{Code: CodeTooLarge, Message: "file is too large", Detail: map[string]any{"size": size, "limit": max}}
	}
	if onInfo != nil {
		if err := onInfo(BlobInfo{Sha: f[0], Size: size}); err != nil {
			return err
		}
	}
	o = r.opts()
	o.Stdout = w
	_, err = r.gitOpts(ctx, o, "cat-file", "blob", f[0])
	return err
}

// ---- blame ----

// BlameLine 是 blame 的一行。
type BlameLine struct {
	N      int    `json:"n"`
	Sha    string `json:"sha"`
	Author string `json:"author"`
	Time   string `json:"time"`
	Text   string `json:"text"`
}

// BlameCommit 是 blame 涉及的 commit 摘要。
type BlameCommit struct {
	Author  string `json:"author"`
	Time    string `json:"time"`
	Subject string `json:"subject"`
}

// Blame 是 blame 端點的回應。
type Blame struct {
	Lines   []BlameLine            `json:"lines"`
	Commits map[string]BlameCommit `json:"commits"`
}

var blameHeadRe = regexp.MustCompile(`^([0-9a-f]{40,64}) \d+ (\d+)(?: \d+)?$`)

func (r *repo) blame(ctx context.Context, rev, path string) (*Blame, error) {
	sha, err := r.resolveCommit(ctx, rev)
	if err != nil {
		return nil, err
	}
	if path, err = cleanPath(path); err != nil {
		return nil, err
	}
	o := r.opts()
	o.MaxOutput = min(max(r.s.cfg.MaxOutput, 1<<20), 32<<20)
	res, err := r.gitOpts(ctx, o, "blame", "--porcelain", sha, "--", path)
	if err != nil {
		return nil, err
	}
	out := &Blame{Lines: []BlameLine{}, Commits: map[string]BlameCommit{}}
	var cur string
	var curN int
	for _, line := range strings.Split(string(res.Stdout), "\n") {
		if strings.HasPrefix(line, "\t") {
			c := out.Commits[cur]
			out.Lines = append(out.Lines, BlameLine{N: curN, Sha: cur, Author: c.Author, Time: c.Time, Text: line[1:]})
			continue
		}
		if m := blameHeadRe.FindStringSubmatch(line); m != nil {
			cur = m[1]
			curN, _ = strconv.Atoi(m[2])
			if _, ok := out.Commits[cur]; !ok {
				out.Commits[cur] = BlameCommit{}
			}
			continue
		}
		key, val, _ := strings.Cut(line, " ")
		c := out.Commits[cur]
		switch key {
		case "author":
			c.Author = val
		case "author-time":
			c.Time = rfc3339(atoi64(val))
		case "summary":
			c.Subject = val
		default:
			continue
		}
		out.Commits[cur] = c
	}
	return out, nil
}

// ---- filelog ----

// FileLogParams 是 filelog 的參數。
type FileLogParams struct {
	Path  string `json:"path"`
	Rev   string `json:"rev"`
	Limit int    `json:"limit"`
	Skip  int    `json:"skip"`
}

func (r *repo) filelog(ctx context.Context, p FileLogParams) (map[string]any, error) {
	path, err := cleanPath(p.Path)
	if err != nil {
		return nil, err
	}
	rev := "HEAD"
	if p.Rev != "" {
		if err := checkRev(p.Rev); err != nil {
			return nil, err
		}
		rev = p.Rev
	}
	limit, skip := clampLimit(p.Limit), max(p.Skip, 0)
	if skip+limit > maxGraphWindow {
		return nil, badRequest("skip + limit is too large")
	}
	res, err := r.git(ctx, "log", "--follow", "-M", "--decorate=full", logFormat, "--skip="+strconv.Itoa(skip), "--max-count="+strconv.Itoa(limit), rev, "--", lit(path))
	if err != nil {
		if isEmptyHistory(err) {
			return map[string]any{"rows": []LogRow{}}, nil
		}
		return nil, err
	}
	rows := []LogRow{}
	for _, g := range parseLog(res.Stdout) {
		rows = append(rows, g.LogRow)
	}
	return map[string]any{"rows": rows}, nil
}

// ---- search ----

// SearchParams 是 search 的參數。
type SearchParams struct {
	Q     string `json:"q"`
	Type  string `json:"type"` // message | author | pickaxe | content
	Rev   string `json:"rev"`
	Limit int    `json:"limit"`
}

// SearchResult 是 search 的一筆結果。
type SearchResult struct {
	Sha     string `json:"sha"`
	Subject string `json:"subject"`
	Author  string `json:"author"`
	Time    string `json:"time"`
	Path    string `json:"path,omitempty"`
	Line    int    `json:"line,omitempty"`
	Text    string `json:"text,omitempty"`
}

func (r *repo) search(ctx context.Context, p SearchParams) (map[string]any, error) {
	if p.Q == "" || len(p.Q) > 512 || strings.ContainsAny(p.Q, "\x00\n\r") {
		return nil, badRequest("invalid query")
	}
	limit := p.Limit
	if limit <= 0 {
		limit = 100
	}
	limit = min(limit, 1000)
	results := []SearchResult{}
	switch p.Type {
	case "message", "author", "pickaxe", "":
		gp := GraphParams{Rev: p.Rev, Limit: limit}
		switch p.Type {
		case "author":
			gp.Author = p.Q
		case "pickaxe":
			gp.Pickaxe = p.Q
		default:
			gp.Grep = p.Q
		}
		if p.Rev == "" {
			gp.All = true
		}
		g, err := r.graph(ctx, gp)
		if err != nil {
			return nil, err
		}
		for _, row := range g.Rows {
			results = append(results, SearchResult{Sha: row.Sha, Subject: row.Subject, Author: row.Author.Name, Time: row.Time})
		}
	case "content":
		sha, err := r.resolveCommit(ctx, p.Rev)
		if err != nil {
			return nil, err
		}
		o := r.opts()
		o.MaxOutput = 4 << 20
		res, err := r.s.Runner.Run(ctx, o, "grep", "-z", "-n", "-I", "-F", "--no-color", "-e", p.Q, sha, "--")
		if ee, ok := asExit(err); ok && ee.ExitCode == 1 {
			err = nil
		}
		if err != nil && !errors.Is(err, safe.ErrOutputTooLarge) {
			return nil, r.fail(err)
		}
		var meta SearchResult
		if row, err := r.graph(ctx, GraphParams{Rev: sha, Limit: 1}); err == nil && len(row.Rows) > 0 {
			meta = SearchResult{Sha: sha, Subject: row.Rows[0].Subject, Author: row.Rows[0].Author.Name, Time: row.Rows[0].Time}
		}
		results = parseGrep(res.Stdout, sha, meta, limit)
	default:
		return nil, badRequest("type must be message, author, pickaxe or content")
	}
	return map[string]any{"results": results}, nil
}

// parseGrep 解析 `git grep -z -n`：<sha>:<path> NUL <line> NUL <text> NL。
func parseGrep(out []byte, sha string, meta SearchResult, limit int) []SearchResult {
	results := []SearchResult{}
	rest := out
	for len(rest) > 0 && len(results) < limit {
		i := bytes.IndexByte(rest, 0)
		if i < 0 {
			break
		}
		head := string(rest[:i])
		rest = rest[i+1:]
		j := bytes.IndexByte(rest, 0)
		if j < 0 {
			break
		}
		line, _ := strconv.Atoi(string(rest[:j]))
		rest = rest[j+1:]
		text := rest
		if k := bytes.IndexByte(rest, '\n'); k >= 0 {
			text, rest = rest[:k], rest[k+1:]
		} else {
			rest = nil
		}
		res := meta
		res.Sha = sha
		res.Path = strings.TrimPrefix(strings.TrimLeft(head, "\n"), sha+":")
		res.Line = line
		res.Text = truncate(strings.TrimRight(string(text), "\r"), 500)
		results = append(results, res)
	}
	return results
}

// ---- resolve ----

// Resolved 是 resolve 端點的回應。
type Resolved struct {
	Sha    string `json:"sha"`
	Type   string `json:"type"`
	Target string `json:"target,omitempty"`
	Ref    string `json:"ref,omitempty"`
}

func (r *repo) resolve(ctx context.Context, rev string) (*Resolved, error) {
	if err := checkRev(rev); err != nil {
		return nil, err
	}
	o := r.opts()
	o.Stdin = strings.NewReader(rev + "\n" + rev + "^{}\n")
	res, err := r.gitOpts(ctx, o, "cat-file", "--batch-check")
	if err != nil {
		return nil, err
	}
	lines := strings.Split(strings.TrimSpace(string(res.Stdout)), "\n")
	f := strings.Fields(lines[0])
	if len(f) == 2 && f[1] == "ambiguous" {
		return nil, badRequest("revision is ambiguous")
	}
	if len(f) != 3 {
		return nil, notFound("revision %q not found", rev)
	}
	out := &Resolved{Sha: f[0], Type: f[1]}
	if f[1] == "tag" && len(lines) > 1 {
		if g := strings.Fields(lines[1]); len(g) == 3 {
			out.Target = g[0]
		}
	}
	if sym, err := r.s.Runner.Run(ctx, r.opts(), "rev-parse", "--symbolic-full-name", rev); err == nil {
		out.Ref = strings.TrimSpace(strings.SplitN(string(sym.Stdout), "\n", 2)[0])
	}
	return out, nil
}

// ---- commit details ----

// CommitFile 是 commit 詳情中的一個檔案。
type CommitFile struct {
	Path      string `json:"path"`
	OldPath   string `json:"old_path,omitempty"`
	Status    string `json:"status"`
	Additions int    `json:"additions"`
	Deletions int    `json:"deletions"`
	Binary    bool   `json:"binary"`
}

// CommitStats 是 commit 的總計。
type CommitStats struct {
	Files     int `json:"files"`
	Additions int `json:"additions"`
	Deletions int `json:"deletions"`
}

// CommitDetail 是 commit 端點的回應。
type CommitDetail struct {
	Sha       string       `json:"sha"`
	Parents   []string     `json:"parents"`
	Author    PersonTime   `json:"author"`
	Committer PersonTime   `json:"committer"`
	Message   string       `json:"message"`
	Refs      []RefLabel   `json:"refs"`
	Files     []CommitFile `json:"files"`
	Stats     CommitStats  `json:"stats"`
}

// PersonTime 是帶時間的作者／提交者。
type PersonTime struct {
	Name  string `json:"name"`
	Email string `json:"email"`
	Time  string `json:"time"`
}

func (r *repo) commit(ctx context.Context, rev string) (*CommitDetail, error) {
	sha, err := r.resolveCommit(ctx, rev)
	if err != nil {
		return nil, err
	}
	res, err := r.git(ctx, "log", "-n", "1", "--decorate=full", "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%cn%x1f%ce%x1f%ct%x1f%D%x1f%B", sha)
	if err != nil {
		return nil, err
	}
	f := strings.SplitN(string(res.Stdout), "\x1f", 10)
	if len(f) < 10 {
		return nil, notFound("commit not found")
	}
	d := &CommitDetail{
		Sha: f[0], Parents: orEmpty(strings.Fields(f[1])),
		Author:    PersonTime{Name: f[2], Email: f[3], Time: rfc3339(atoi64(f[4]))},
		Committer: PersonTime{Name: f[5], Email: f[6], Time: rfc3339(atoi64(f[7]))},
		Refs:      parseDecorations(strings.TrimSpace(f[8])), Message: strings.TrimRight(f[9], "\n"), Files: []CommitFile{},
	}
	base := emptyTree
	if len(d.Parents) > 0 {
		base = d.Parents[0]
	}
	nameStatus, err := r.git(ctx, "diff", "--name-status", "-z", "-M", "--ignore-submodules=all", base, sha, "--")
	if err != nil {
		return nil, err
	}
	numstat, err := r.git(ctx, "diff", "--numstat", "-z", "-M", "--ignore-submodules=all", base, sha, "--")
	if err != nil {
		return nil, err
	}
	ns := strings.Split(string(nameStatus.Stdout), "\x00")
	for i := 0; i < len(ns); i++ {
		st := ns[i]
		if st == "" {
			continue
		}
		cf := CommitFile{Status: st[:1]}
		if st[0] == 'R' || st[0] == 'C' {
			if i+2 >= len(ns) {
				break
			}
			cf.OldPath, cf.Path = ns[i+1], ns[i+2]
			i += 2
		} else {
			if i+1 >= len(ns) {
				break
			}
			cf.Path = ns[i+1]
			i++
		}
		d.Files = append(d.Files, cf)
	}
	// numstat -z：「add TAB del TAB path NUL」；改名為「add TAB del TAB NUL old NUL new NUL」。
	nums := strings.Split(string(numstat.Stdout), "\x00")
	idx := 0
	for i := 0; i < len(nums) && idx < len(d.Files); i++ {
		rec := nums[i]
		if rec == "" {
			continue
		}
		parts := strings.SplitN(rec, "\t", 3)
		if len(parts) < 3 {
			continue
		}
		if parts[2] == "" { // 改名：後面還有 old、new 兩筆
			i += 2
		}
		cf := &d.Files[idx]
		idx++
		if parts[0] == "-" || parts[1] == "-" {
			cf.Binary = true
		} else {
			a, _ := strconv.Atoi(parts[0])
			b, _ := strconv.Atoi(parts[1])
			cf.Additions, cf.Deletions = a, b
			d.Stats.Additions += a
			d.Stats.Deletions += b
		}
	}
	d.Stats.Files = len(d.Files)
	return d, nil
}

// ---- remotes ----

// RemoteInfo 是 remote 的設定（網址已去除帳密）。
type RemoteInfo struct {
	Name    string `json:"name"`
	URL     string `json:"url"`
	PushURL string `json:"push_url,omitempty"`
}

func stripCreds(raw string) string {
	if strings.Contains(raw, "://") {
		if u, err := url.Parse(raw); err == nil {
			if u.Scheme != "ssh" {
				u.User = nil
			} else if u.User != nil {
				u.User = url.User(u.User.Username())
			}
			return u.String()
		}
	}
	return raw
}

func (r *repo) remotes(ctx context.Context) ([]RemoteInfo, error) {
	res, err := r.s.Runner.Run(ctx, r.opts(), "config", "-z", "--get-regexp", `^remote\..*\.(url|pushurl)$`)
	if ee, ok := asExit(err); ok && ee.ExitCode == 1 {
		return []RemoteInfo{}, nil
	}
	if err != nil {
		return nil, r.fail(err)
	}
	byName := map[string]*RemoteInfo{}
	var order []string
	for _, rec := range strings.Split(string(res.Stdout), "\x00") {
		key, val, ok := strings.Cut(rec, "\n")
		if !ok || !strings.HasPrefix(key, "remote.") {
			continue
		}
		k := strings.TrimPrefix(key, "remote.")
		i := strings.LastIndexByte(k, '.')
		if i < 0 {
			continue
		}
		name, field := k[:i], k[i+1:]
		ri := byName[name]
		if ri == nil {
			ri = &RemoteInfo{Name: name}
			byName[name] = ri
			order = append(order, name)
		}
		if field == "url" && ri.URL == "" {
			ri.URL = stripCreds(val)
		} else if field == "pushurl" {
			ri.PushURL = stripCreds(val)
		}
	}
	out := make([]RemoteInfo, 0, len(order))
	for _, n := range order {
		out = append(out, *byName[n])
	}
	return out, nil
}

// ---- submodules（唯讀） ----

// SubmoduleInfo 是 submodule 的狀態。
type SubmoduleInfo struct {
	Path  string `json:"path"`
	URL   string `json:"url"`
	Sha   string `json:"sha"`
	State string `json:"state"` // ok | uninitialized | modified | unsafe_url
}

func (r *repo) submodules(ctx context.Context) ([]SubmoduleInfo, error) {
	out := []SubmoduleInfo{}
	res, err := r.s.Runner.Run(ctx, r.opts(), "ls-files", "-s", "-z")
	if err != nil {
		return nil, r.fail(err)
	}
	shas := map[string]string{}
	for _, rec := range strings.Split(string(res.Stdout), "\x00") {
		meta, path, ok := strings.Cut(rec, "\t")
		if ok && strings.HasPrefix(meta, "160000 ") {
			if f := strings.Fields(meta); len(f) >= 3 {
				shas[path] = f[1]
			}
		}
	}
	if len(shas) == 0 {
		return out, nil
	}
	// .gitmodules 從 index 的 blob 讀取（不讀工作目錄檔案，避免符號連結）。
	cfg, err := r.s.Runner.Run(ctx, r.opts(), "config", "-z", "--blob", ":.gitmodules", "--get-regexp", `^submodule\..*\.(path|url)$`)
	urls := map[string]string{}
	paths := map[string]string{}
	if err == nil {
		for _, rec := range strings.Split(string(cfg.Stdout), "\x00") {
			key, val, ok := strings.Cut(rec, "\n")
			if !ok {
				continue
			}
			k := strings.TrimPrefix(key, "submodule.")
			i := strings.LastIndexByte(k, '.')
			if i < 0 {
				continue
			}
			switch k[i+1:] {
			case "path":
				paths[val] = k[:i]
			case "url":
				urls[k[:i]] = val
			}
		}
	}
	local := map[string]bool{}
	if lc, err := r.s.Runner.Run(ctx, r.opts(), "config", "-z", "--get-regexp", `^submodule\..*\.url$`); err == nil {
		for _, rec := range strings.Split(string(lc.Stdout), "\x00") {
			if key, _, ok := strings.Cut(rec, "\n"); ok {
				local[strings.TrimSuffix(strings.TrimPrefix(key, "submodule."), ".url")] = true
			}
		}
	}
	keys := make([]string, 0, len(shas))
	for p := range shas {
		keys = append(keys, p)
	}
	sort.Strings(keys)
	for _, p := range keys {
		name := paths[p]
		u := stripCreds(urls[name])
		st := "uninitialized"
		if local[name] {
			st = "ok"
		}
		if u != "" && !strings.HasPrefix(u, "./") && !strings.HasPrefix(u, "../") {
			if _, err := safe.ValidateRemote(u, safe.RemotePolicy{AllowHTTP: r.s.cfg.AllowHTTP, AllowPrivateHosts: true}); err != nil {
				st = "unsafe_url"
			}
		}
		out = append(out, SubmoduleInfo{Path: p, URL: u, Sha: shas[p], State: st})
	}
	return out, nil
}

// ---- gitignore ----

const maxIgnoreBytes = 1 << 20

func (r *repo) gitignorePath(dir string) (string, error) {
	dir = strings.TrimSuffix(strings.TrimPrefix(dir, "./"), "/")
	if dir == "" || dir == "." {
		return ".gitignore", nil
	}
	d, err := cleanPath(dir)
	if err != nil {
		return "", err
	}
	return filepath.ToSlash(filepath.Join(d, ".gitignore")), nil
}

func (r *repo) gitignoreGet(path string) (map[string]any, error) {
	rel, err := r.gitignorePath(path)
	if err != nil {
		return nil, err
	}
	data, err := r.readWorktree(rel, maxIgnoreBytes)
	if ge := new(Error); errors.As(err, &ge) && ge.Code == CodeNotFound {
		data, err = nil, nil
	}
	if err != nil {
		return nil, err
	}
	return map[string]any{"path": rel, "content": string(data)}, nil
}

func (r *repo) gitignorePut(path, content string) (map[string]any, error) {
	if len(content) > maxIgnoreBytes {
		return nil, &Error{Code: CodeTooLarge, Message: "content is too large"}
	}
	rel, err := r.gitignorePath(path)
	if err != nil {
		return nil, err
	}
	if err := r.writeWorktree(rel, []byte(content)); err != nil {
		return nil, err
	}
	return map[string]any{"path": rel}, nil
}

// ---- conflict ----

const maxConflictBytes = 2 << 20

func (r *repo) conflict(ctx context.Context, path string) (map[string]any, error) {
	path, err := cleanPath(path)
	if err != nil {
		return nil, err
	}
	stage := func(n int) (*string, error) {
		o := r.opts()
		o.MaxOutput = maxConflictBytes
		res, err := r.s.Runner.Run(ctx, o, "cat-file", "blob", ":"+strconv.Itoa(n)+":"+path)
		if _, ok := asExit(err); ok {
			return nil, nil // 該階段不存在（例如 add/add 沒有 base）
		}
		if err != nil {
			return nil, r.fail(err)
		}
		if bytes.IndexByte(res.Stdout, 0) >= 0 {
			return nil, badRequest("binary files cannot be merged as text")
		}
		s := string(res.Stdout)
		return &s, nil
	}
	base, err := stage(1)
	if err != nil {
		return nil, err
	}
	ours, err := stage(2)
	if err != nil {
		return nil, err
	}
	theirs, err := stage(3)
	if err != nil {
		return nil, err
	}
	if ours == nil && theirs == nil && base == nil {
		return nil, notFound("path is not in conflict")
	}
	merged := ""
	if data, err := r.readWorktree(path, maxConflictBytes); err == nil {
		merged = string(data)
	} else if ge := new(Error); !errors.As(err, &ge) || ge.Code != CodeNotFound {
		return nil, err
	}
	out := map[string]any{"ours": deref(ours), "theirs": deref(theirs), "merged": merged}
	if base != nil {
		out["base"] = *base
	}
	return out, nil
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}
