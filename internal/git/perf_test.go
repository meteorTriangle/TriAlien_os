package git

import (
	"bufio"
	"bytes"
	"context"
	"fmt"
	"math/rand"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"webos/internal/common"
	gitv1 "webos/internal/pb/webos/git/v1"
	"webos/internal/rpc"
)

type sideBranch struct {
	ref string
	tip int
}

// genHistory 以 git fast-import 產生 n 個 commit 的歷史：主線＋最多 4 條同時存在的側枝，約每 10 個 commit 合併一條側枝（lane 會真的交錯）。
func genHistory(t *testing.T, dir string, n int) (merges int) {
	t.Helper()
	rng := rand.New(rand.NewSource(42))
	var b bytes.Buffer
	mark := 0
	var sides []sideBranch
	sideSeq := 0
	ts := int64(1700000000)
	emit := func(ref string, from int, merge int, msg string) int {
		mark++
		ts += 60
		fmt.Fprintf(&b, "commit %s\nmark :%d\ncommitter Pat <pat@example.com> %d +0000\ndata %d\n%s\n", ref, mark, ts, len(msg), msg)
		if from != 0 {
			fmt.Fprintf(&b, "from :%d\n", from)
		}
		if merge != 0 {
			fmt.Fprintf(&b, "merge :%d\n", merge)
		}
		content := fmt.Sprintf("content %d\n", mark)
		fmt.Fprintf(&b, "M 644 inline f%d.txt\ndata %d\n%s\n", mark%64, len(content), content)
		return mark
	}
	mainTip := emit("refs/heads/main", 0, 0, "root")
	for i := 1; i < n; i++ {
		r := rng.Intn(100)
		switch {
		case r < 50:
			mainTip = emit("refs/heads/main", mainTip, 0, fmt.Sprintf("main %d", i))
		case r < 62 && len(sides) < 4:
			sideSeq++
			s := sideBranch{ref: fmt.Sprintf("refs/heads/side%d", sideSeq)}
			s.tip = emit(s.ref, mainTip, 0, fmt.Sprintf("side %d start", sideSeq))
			sides = append(sides, s)
		case r < 90 && len(sides) > 0:
			k := rng.Intn(len(sides))
			sides[k].tip = emit(sides[k].ref, sides[k].tip, 0, fmt.Sprintf("side work %d", i))
		case len(sides) > 0:
			k := rng.Intn(len(sides))
			mainTip = emit("refs/heads/main", mainTip, sides[k].tip, fmt.Sprintf("merge %s %d", sides[k].ref, i))
			merges++
			sides = append(sides[:k], sides[k+1:]...)
		default:
			mainTip = emit("refs/heads/main", mainTip, 0, fmt.Sprintf("main %d", i))
		}
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	pg(t, dir, "init", "-q", "-b", "main")
	cmd := exec.Command("git", "fast-import", "--quiet", "--force")
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_CONFIG_GLOBAL=/dev/null", "GIT_CONFIG_NOSYSTEM=1")
	cmd.Stdin = &b
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("fast-import: %v\n%s", err, out)
	}
	pg(t, dir, "checkout", "-q", "-f", "main")
	return merges
}

func procMem(pid int) (rssKB, hwmKB int) {
	f, err := os.Open("/proc/" + strconv.Itoa(pid) + "/status")
	if err != nil {
		return 0, 0
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := sc.Text()
		var dst *int
		switch {
		case strings.HasPrefix(line, "VmRSS:"):
			dst = &rssKB
		case strings.HasPrefix(line, "VmHWM:"):
			dst = &hwmKB
		default:
			continue
		}
		*dst, _ = strconv.Atoi(strings.Fields(line)[1])
	}
	return
}

// 效能：10,000 個 commit（含合併）。首頁（limit 200）目標 < 2 s。
// 設定 GIT_SERVICE_BIN=<路徑> 時，另外啟動真正的 git-service 行程，量測它的記憶體（VmRSS／VmHWM）。
func TestPerfTenThousandCommits(t *testing.T) {
	if testing.Short() {
		t.Skip("perf test")
	}
	n := 10000
	if v := os.Getenv("WEBOS_GIT_PERF_N"); v != "" {
		n, _ = strconv.Atoi(v)
	}
	e := newEnv(t)
	dir := filepath.Join(e.phys(alice), "big")
	start := time.Now()
	merges := genHistory(t, dir, n)
	t.Logf("generated %d commits (%d merges) in %v", n, merges, time.Since(start).Round(time.Millisecond))
	if got := pg(t, dir, "rev-list", "--all", "--count"); got != strconv.Itoa(n) {
		t.Fatalf("rev-list count = %s", got)
	}

	cl := startServer(t, e)
	measure(t, asUser(alice), cl, "in-process", n)

	bin := os.Getenv("GIT_SERVICE_BIN")
	if bin == "" {
		t.Log("GIT_SERVICE_BIN not set: skipping the separate-process memory measurement")
		return
	}
	runBinary(t, bin, e.base, n)
}

func measure(t *testing.T, ctx context.Context, cl gitv1.GitServiceClient, label string, n int) {
	t.Helper()
	var first time.Duration
	for i := 0; i < 3; i++ {
		s := time.Now()
		g, err := cl.Graph(ctx, &gitv1.GraphRequest{Repo: "user:/big", All: true, Limit: 200})
		d := time.Since(s)
		if err != nil || len(g.GetRows()) != 200 {
			t.Fatalf("first page: %v", err)
		}
		if i == 0 {
			first = d
		}
		t.Logf("[%s] graph first page (limit 200) run %d: %v", label, i+1, d.Round(time.Millisecond))
	}
	if first > 2*time.Second {
		t.Errorf("first page took %v (target < 2s)", first)
	}
	// 完整載入：5 頁 × 2000
	var all []*gitv1.GraphRow
	s := time.Now()
	for skip := 0; ; skip += 2000 {
		g, err := cl.Graph(ctx, &gitv1.GraphRequest{Repo: "user:/big", All: true, Skip: int32(skip), Limit: 2000})
		if err != nil {
			t.Fatal(err)
		}
		all = append(all, g.GetRows()...)
		if len(g.GetRows()) < 2000 {
			break
		}
	}
	t.Logf("[%s] graph full load (%d rows in pages of 2000): %v", label, len(all), time.Since(s).Round(time.Millisecond))
	if len(all) != n {
		t.Fatalf("rows = %d, want %d", len(all), n)
	}
	s = time.Now()
	if _, err := cl.Graph(ctx, &gitv1.GraphRequest{Repo: "user:/big", All: true, Skip: int32(n - 200), Limit: 200}); err != nil {
		t.Fatal(err)
	}
	t.Logf("[%s] graph last page (skip %d, limit 200): %v", label, n-200, time.Since(s).Round(time.Millisecond))

	rows := make([]GraphRow, len(all))
	maxLane := 0
	for i, r := range all {
		rows[i] = GraphRow{LogRow: LogRow{Sha: r.GetSha(), Parents: r.GetParents()}, Lane: int(r.GetLane())}
		for _, ed := range r.GetEdges() {
			rows[i].Edges = append(rows[i].Edges, Edge{From: int(ed.GetFrom()), To: int(ed.GetTo()), Color: int(ed.GetColor())})
		}
		maxLane = max(maxLane, int(r.GetLane()))
	}
	checkLanes(t, rows)
	t.Logf("[%s] lane invariants hold over %d rows; max lane = %d", label, len(rows), maxLane)
}

func runBinary(t *testing.T, bin, dataDir string, n int) {
	t.Helper()
	sockDir := filepath.Join(dataDir, "run")
	cmd := exec.Command(bin)
	cmd.Env = append(os.Environ(), "WEBOS_DATA_DIR="+dataDir, "WEBOS_SOCKET_DIR="+sockDir, "WEBOS_LOG_LEVEL=warn")
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL); cmd.Wait() })
	var cl gitv1.GitServiceClient
	for i := 0; i < 100 && cl == nil; i++ {
		if _, err := os.Stat(filepath.Join(sockDir, "git.sock")); err == nil {
			if c, err := rpc.Dial(filepath.Join(sockDir, "git.sock")); err == nil {
				cl = gitv1.NewGitServiceClient(c)
				t.Cleanup(func() { c.Close() })
			}
		}
		time.Sleep(50 * time.Millisecond)
	}
	if cl == nil {
		t.Fatal("git-service did not start")
	}
	ctx := rpc.OutgoingContext(context.Background(), common.Principal{UserID: "alice", Groups: []string{"users"}})
	rss0, hwm0 := procMem(cmd.Process.Pid)
	t.Logf("[binary] idle: VmRSS=%d KB VmHWM=%d KB", rss0, hwm0)
	measure(t, ctx, cl, "binary", n)
	rss1, hwm1 := procMem(cmd.Process.Pid)
	t.Logf("[binary] after the 10k load: VmRSS=%d KB VmHWM=%d KB", rss1, hwm1)
}
