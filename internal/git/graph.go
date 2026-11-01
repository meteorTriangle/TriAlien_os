package git

import (
	"context"
	"errors"
	"strconv"
	"strings"
)

const (
	defaultGraphLimit = 200
	maxGraphLimit     = 2000
	maxGraphWindow    = 200000
	logFormat         = "--format=%x1e%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s%x1f%D"
)

// Person 是作者或提交者。
type Person struct {
	Name  string `json:"name"`
	Email string `json:"email"`
}

// RefLabel 是 commit 上的標籤（分支、標籤、HEAD）。
type RefLabel struct {
	Name string `json:"name"`
	Type string `json:"type"` // head | branch | remote | tag
}

// Edge 是「這一列到下一列」之間的線段。
type Edge struct {
	From  int `json:"from"`
	To    int `json:"to"`
	Color int `json:"color"`
}

// LogRow 是 filelog／search 使用的列（沒有 lane）。
type LogRow struct {
	Sha     string     `json:"sha"`
	Parents []string   `json:"parents"`
	Author  Person     `json:"author"`
	Time    string     `json:"time"`
	Subject string     `json:"subject"`
	Refs    []RefLabel `json:"refs"`
}

// GraphRow 是 graph 的一列。
type GraphRow struct {
	LogRow
	Lane  int    `json:"lane"`
	Color int    `json:"color"`
	Edges []Edge `json:"edges"`
	unix  int64
}

// Unix 回傳 commit 時間（Unix 秒），供 gRPC 轉換使用。
func (g GraphRow) Unix() int64 { return g.unix }

// Graph 是 graph 端點的回應。
type Graph struct {
	Total *int       `json:"total,omitempty"`
	Rows  []GraphRow `json:"rows"`
}

// GraphParams 是 graph 的參數。
type GraphParams struct {
	All     bool   `json:"all"`
	Rev     string `json:"rev"`
	Skip    int    `json:"skip"`
	Limit   int    `json:"limit"`
	Author  string `json:"author"`
	Grep    string `json:"grep"`
	Pickaxe string `json:"pickaxe"`
	Path    string `json:"path"`
}

func (p GraphParams) filtered() bool {
	return p.Author != "" || p.Grep != "" || p.Pickaxe != "" || p.Path != ""
}

func parseLog(out []byte) []GraphRow {
	var rows []GraphRow
	for _, rec := range strings.Split(string(out), "\x1e") {
		rec = strings.TrimLeft(rec, "\r\n")
		if rec == "" {
			continue
		}
		f := strings.SplitN(rec, "\x1f", 7)
		if len(f) < 7 {
			continue
		}
		var parents []string
		if f[1] != "" {
			parents = strings.Fields(f[1])
		}
		t := atoi64(f[4])
		rows = append(rows, GraphRow{
			LogRow: LogRow{Sha: f[0], Parents: orEmpty(parents), Author: Person{Name: f[2], Email: f[3]}, Time: rfc3339(t),
				Subject: f[5], Refs: parseDecorations(strings.TrimSpace(f[6]))},
			unix: t,
		})
	}
	return rows
}

func orEmpty(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

// parseDecorations 解析 `%D`（--decorate=full）。
func parseDecorations(d string) []RefLabel {
	out := []RefLabel{}
	if d == "" {
		return out
	}
	for _, part := range strings.Split(d, ", ") {
		part = strings.TrimSpace(part)
		switch {
		case part == "HEAD":
			out = append(out, RefLabel{Name: "HEAD", Type: "head"})
		case strings.HasPrefix(part, "HEAD -> "):
			out = append(out, RefLabel{Name: "HEAD", Type: "head"})
			if n, ok := strings.CutPrefix(strings.TrimPrefix(part, "HEAD -> "), "refs/heads/"); ok {
				out = append(out, RefLabel{Name: n, Type: "branch"})
			}
		case strings.HasPrefix(part, "tag: refs/tags/"):
			out = append(out, RefLabel{Name: strings.TrimPrefix(part, "tag: refs/tags/"), Type: "tag"})
		case strings.HasPrefix(part, "refs/heads/"):
			out = append(out, RefLabel{Name: strings.TrimPrefix(part, "refs/heads/"), Type: "branch"})
		case strings.HasPrefix(part, "refs/remotes/"):
			if n := strings.TrimPrefix(part, "refs/remotes/"); !strings.HasSuffix(n, "/HEAD") {
				out = append(out, RefLabel{Name: n, Type: "remote"})
			}
		}
	}
	return out
}

// isEmptyHistory 判斷 git log 是否因為沒有任何 commit 而失敗。
func isEmptyHistory(err error) bool {
	var ge *Error
	if !errors.As(err, &ge) || ge.Code != CodeGitFailed {
		return false
	}
	st, _ := ge.Detail["stderr"].(string)
	return strings.Contains(st, "does not have any commits yet") || strings.Contains(st, "bad default revision") ||
		strings.Contains(st, "ambiguous argument 'HEAD'") || strings.Contains(st, "bad revision 'HEAD'")
}

func clampLimit(n int) int {
	if n <= 0 {
		return defaultGraphLimit
	}
	return min(n, maxGraphLimit)
}

// logArgs 組出 `git log` 的選取與過濾參數（不含格式與 skip／max-count）。
func (r *repo) logSelection(ctx context.Context, p GraphParams) ([]string, []string, error) {
	var args []string
	switch {
	case p.All:
		args = append(args, "--branches", "--tags", "--remotes", "HEAD")
	case p.Rev != "":
		if err := checkRange(p.Rev); err != nil {
			return nil, nil, err
		}
		sel, err := r.resolveRange(ctx, p.Rev)
		if err != nil {
			return nil, nil, err
		}
		args = append(args, sel)
	default:
		args = append(args, "HEAD")
	}
	var pre []string
	if p.Author != "" {
		pre = append(pre, "--author="+p.Author)
	}
	if p.Grep != "" {
		pre = append(pre, "--grep="+p.Grep)
	}
	if p.Author != "" || p.Grep != "" {
		pre = append(pre, "-i", "-F")
	}
	if p.Pickaxe != "" {
		pre = append(pre, "-S"+p.Pickaxe)
	}
	var tail []string
	if p.Path != "" {
		path, err := cleanPath(p.Path)
		if err != nil {
			return nil, nil, err
		}
		tail = []string{"--", lit(path)}
	}
	return append(pre, args...), tail, nil
}

// Graph 回傳提交圖。未過濾時由伺服器計算 lane 與 edges。
func (s *Service) Graph(ctx context.Context, p Principal, repoPath string, gp GraphParams) (*Graph, error) {
	r, err := s.open(ctx, p, repoPath, false)
	if err != nil {
		return nil, err
	}
	return r.graph(ctx, gp)
}

func (r *repo) graph(ctx context.Context, p GraphParams) (*Graph, error) {
	limit := clampLimit(p.Limit)
	skip := max(p.Skip, 0)
	if skip+limit > maxGraphWindow {
		return nil, badRequest("skip + limit is too large")
	}
	sel, tail, err := r.logSelection(ctx, p)
	if err != nil {
		return nil, err
	}
	args := []string{"log", "--topo-order", "--decorate=full", logFormat}
	filtered := p.filtered()
	if filtered {
		args = append(args, "--skip="+strconv.Itoa(skip), "--max-count="+strconv.Itoa(limit))
	} else {
		args = append(args, "--max-count="+strconv.Itoa(skip+limit+1)) // 多取一列讓最後一列知道線段去向
	}
	args = append(args, sel...)
	args = append(args, tail...)
	res, err := r.git(ctx, args...)
	if err != nil {
		if isEmptyHistory(err) {
			zero := 0
			return &Graph{Rows: []GraphRow{}, Total: &zero}, nil
		}
		return nil, err
	}
	rows := parseLog(res.Stdout)
	out := &Graph{Rows: []GraphRow{}}
	if filtered {
		out.Rows = rows
		if len(rows) < limit {
			t := skip + len(rows)
			out.Total = &t
		}
		return out, nil
	}
	AssignLanes(rows)
	if skip >= len(rows) {
		t := len(rows)
		out.Total = &t
		return out, nil
	}
	end := min(skip+limit, len(rows))
	out.Rows = rows[skip:end]
	if len(rows) < skip+limit+1 { // 已走到歷史盡頭
		t := len(rows)
		out.Total = &t
	}
	return out, nil
}

// lane 狀態：每個欄位等待某個 commit（sha）出現，並有固定顏色。
type slot struct {
	sha   string
	color int
}

type gapEdge struct{ from, slot, color int }

const colorCount = 8

// AssignLanes 依 topo 順序（子在前）為每列指定 lane、顏色與往下一列的線段。
// 線段 {from,to}：from 是這一列的欄位，to 是下一列的欄位；匯入同一個 commit 的多條線都指向該 commit 的欄位。
// 最後一列沒有下一列可參照，其線段 to 維持在原欄位。
func AssignLanes(rows []GraphRow) {
	var slots []slot
	var gap []gapEdge
	var gapSlots []string
	nextColor := 0
	newColor := func() int { c := nextColor % colorCount; nextColor++; return c }

	finalize := func(i int, nextSha string, nextLane int) {
		edges := make([]Edge, 0, len(gap))
		for _, g := range gap {
			to := g.slot
			if nextSha != "" && gapSlots[g.slot] == nextSha {
				to = nextLane
			}
			edges = append(edges, Edge{From: g.from, To: to, Color: g.color})
		}
		rows[i].Edges = edges
	}

	for i := range rows {
		c := &rows[i]
		lane := -1
		for j, s := range slots {
			if s.sha == c.Sha {
				lane = j
				break
			}
		}
		if lane < 0 {
			lane = freeSlot(&slots)
			slots[lane] = slot{sha: c.Sha, color: newColor()}
		}
		c.Lane, c.Color = lane, slots[lane].color
		if i > 0 {
			finalize(i-1, c.Sha, lane)
		}

		// 這一列結束後的欄位狀態與要畫的線段。
		gap = gap[:0]
		next := make([]slot, len(slots))
		copy(next, slots)
		for j := range next {
			if next[j].sha == c.Sha {
				next[j].sha = ""
			}
		}
		for j, s := range next {
			if s.sha != "" {
				gap = append(gap, gapEdge{from: j, slot: j, color: s.color})
			}
		}
		laneColor := slots[lane].color
		for k, par := range c.Parents {
			t := -1
			for j, s := range next {
				if s.sha == par {
					t = j
					break
				}
			}
			switch {
			case t > lane && k == 0:
				// 第一個 parent 已在右邊的欄位等著：把那條線向左併到這個圓點的欄位，讓主線維持在左側。
				for gi := range gap {
					if gap[gi].from == t && gap[gi].slot == t {
						gap[gi].slot = lane
					}
				}
				next[lane] = slot{sha: par, color: laneColor}
				next[t].sha = ""
				gap = append(gap, gapEdge{from: lane, slot: lane, color: laneColor})
			case t >= 0:
				gap = append(gap, gapEdge{from: lane, slot: t, color: next[t].color})
			case k == 0:
				next[lane] = slot{sha: par, color: laneColor}
				gap = append(gap, gapEdge{from: lane, slot: lane, color: laneColor})
			default:
				t = freeSlot(&next)
				next[t] = slot{sha: par, color: newColor()}
				gap = append(gap, gapEdge{from: lane, slot: t, color: next[t].color})
			}
		}
		for len(next) > 0 && next[len(next)-1].sha == "" {
			next = next[:len(next)-1]
		}
		slots = next
		gapSlots = make([]string, len(next))
		for j, s := range next {
			gapSlots[j] = s.sha
		}
		// gap 的 slot 可能指向已被裁掉的欄位（被 commit 自己清空的欄位）：補回長度，避免越界。
		maxSlot := 0
		for _, g := range gap {
			maxSlot = max(maxSlot, g.slot)
		}
		for len(gapSlots) <= maxSlot {
			gapSlots = append(gapSlots, "")
		}
	}
	if len(rows) > 0 {
		finalize(len(rows)-1, "", 0)
	}
}

func freeSlot(s *[]slot) int {
	for j, x := range *s {
		if x.sha == "" {
			return j
		}
	}
	*s = append(*s, slot{})
	return len(*s) - 1
}

// resolveRange 把 `a..b`、`a...b` 或單一 rev 的每一端解析成 commit SHA（找不到時回 not_found，而不是把原始字串交給 git）。
func (r *repo) resolveRange(ctx context.Context, rng string) (string, error) {
	op := ""
	switch {
	case strings.Contains(rng, "..."):
		op = "..."
	case strings.Contains(rng, ".."):
		op = ".."
	default:
		return r.resolveCommit(ctx, rng)
	}
	a, b, _ := strings.Cut(rng, op)
	if a == "" || b == "" {
		return "", badRequest("invalid revision range")
	}
	sa, err := r.resolveCommit(ctx, a)
	if err != nil {
		return "", err
	}
	sb, err := r.resolveCommit(ctx, b)
	if err != nil {
		return "", err
	}
	return sa + op + sb, nil
}
