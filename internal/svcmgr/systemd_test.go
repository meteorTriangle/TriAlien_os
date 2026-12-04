package svcmgr

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

// fakeSystemctl 模擬 systemctl／journalctl：unit 在 start 後為 active，stop 後為 inactive。
type fakeSystemctl struct {
	mu     sync.Mutex
	cmds   []string
	active bool
}

func (f *fakeSystemctl) run(_ context.Context, name string, args ...string) ([]byte, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	line := name + " " + strings.Join(args, " ")
	if !strings.Contains(line, " show ") {
		f.cmds = append(f.cmds, line)
	}
	a := strings.Join(args, " ")
	switch {
	case name == "journalctl":
		return []byte("line one\nline two\n"), nil
	case strings.Contains(a, "show"):
		state := "inactive"
		if f.active {
			state = "active"
		}
		return []byte("LoadState=loaded\nActiveState=" + state + "\nResult=success\nMainPID=777\nMemoryCurrent=52428800\nCPUUsageNSec=1000000000\n"), nil
	case strings.Contains(a, " start "), strings.HasSuffix(a, "start x.service"):
		f.active = true
	case strings.Contains(a, "stop"):
		f.active = false
	}
	return nil, nil
}

func (f *fakeSystemctl) list() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.cmds...)
}

func TestSystemdDriverWithFakeSystemctl(t *testing.T) {
	f := &fakeSystemctl{}
	d := SystemdDriver{Run: f.run, Poll: 10 * time.Millisecond}
	m := &Manifest{ID: "x", Runtime: RuntimeSystemd, Exec: "x.service", Socket: filepath.Join(t.TempDir(), "x.sock"), MemoryLimitMB: 100, CPULimit: 0.5}
	p, err := d.Start(context.Background(), m, StartEnv{})
	if err != nil {
		t.Fatal(err)
	}
	if p.PID() != 777 {
		t.Fatalf("pid %d", p.PID())
	}
	scope := strings.Join(userScope(), " ")
	cmds := f.list()
	want := []string{
		strings.TrimSpace("systemctl " + scope + " set-property --runtime x.service MemoryMax=100M MemorySwapMax=0 CPUQuota=50%"),
		strings.TrimSpace("systemctl " + scope + " start x.service"),
	}
	if len(cmds) != 2 || strings.Join(strings.Fields(cmds[0]), " ") != want[0] || strings.Join(strings.Fields(cmds[1]), " ") != want[1] {
		t.Fatalf("commands:\n%s\nwant:\n%s", strings.Join(cmds, "\n"), strings.Join(want, "\n"))
	}
	st, err := p.Stats()
	if err != nil || st.RSSMB != 50 {
		t.Fatalf("stats %+v %v", st, err)
	}
	if l := p.Logs(10); len(l) != 2 || l[0] != "line one" {
		t.Fatalf("logs %v", l)
	}
	p.Stop(time.Second)
	select {
	case <-p.Done():
	case <-time.After(2 * time.Second):
		t.Fatal("stop did not finish")
	}
	if p.ExitErr() != nil {
		t.Fatal(p.ExitErr())
	}
}

func TestSystemdDriverRefusesMissingUnit(t *testing.T) {
	d := SystemdDriver{Run: func(context.Context, string, ...string) ([]byte, error) {
		return []byte("LoadState=not-found\n"), nil
	}}
	m := &Manifest{ID: "x", Runtime: RuntimeSystemd, Exec: "ghost.service", Socket: "/tmp/x.sock"}
	if _, err := d.Start(context.Background(), m, StartEnv{}); err == nil || !strings.Contains(err.Error(), "not installed") {
		t.Fatalf("err = %v", err)
	}
}

func scopeAvailable(t *testing.T) {
	t.Helper()
	if ok, why := (&scopeProbe{}).available(withSessionEnv(os.Environ())); !ok {
		t.Skip("systemd scope not available: " + why)
	}
}

func cgroupOf(pid int) string {
	b, _ := os.ReadFile(fmt.Sprintf("/proc/%d/cgroup", pid))
	for _, line := range strings.Split(string(b), "\n") {
		if p, ok := strings.CutPrefix(line, "0::"); ok {
			return p
		}
	}
	return ""
}

// process 驅動以 systemd transient scope 套用 memory_limit_mb：cgroup 的 memory.max 生效，
// 超用記憶體時被核心 OOM 終止（這裡把 RSS 取樣關掉，確認是 cgroup 而不是 manager 結束它）。
func TestRealProcessScopeLimits(t *testing.T) {
	scopeAvailable(t)
	r := newRealEnv(t)
	quiet := r.manifest(t, "scoped", "health: grpc\nmemory_limit_mb: 64\ncpu_limit: 0.5\n", nil)
	hungry := r.manifest(t, "hungry", "health: grpc\nmemory_limit_mb: 64\n", map[string]string{"SVCMGR_FAKE_ALLOC_MB": "300"})
	quiet.Restart.Policy, hungry.Restart.Policy = RestartNever, RestartNever
	hungry.IdleTimeout = Duration(time.Hour) // 配置 300MB 需要約 1s，不能先被 idle 回收
	m, err := New([]*Manifest{quiet, hungry}, Options{
		Drivers: map[string]Driver{RuntimeProcess: NewProcessDriver(LimitsAuto)}, StopGrace: time.Second,
		PollInterval: 20 * time.Millisecond, SampleInterval: time.Hour, ReapInterval: 20 * time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(m.Close)
	startRun(t, m)

	in, err := m.Ensure(ctxT(t), "scoped")
	if err != nil {
		t.Fatal(err)
	}
	cg := cgroupOf(in.PID)
	if !strings.Contains(cg, "/webos-scoped-") || !strings.HasSuffix(cg, ".scope") {
		t.Fatalf("service is not in its own scope: %q", cg)
	}
	read := func(f string) string {
		b, _ := os.ReadFile(filepath.Join("/sys/fs/cgroup", cg, f))
		return strings.TrimSpace(string(b))
	}
	if read("memory.max") != strconv.Itoa(64<<20) || read("memory.swap.max") != "0" || read("cpu.max") != "50000 100000" {
		t.Fatalf("cgroup limits: memory.max=%s swap=%s cpu.max=%s", read("memory.max"), read("memory.swap.max"), read("cpu.max"))
	}
	lines, _ := m.Logs("scoped", 5)
	if !strings.Contains(strings.Join(lines, "\n"), "systemd scope MemoryMax=64M") {
		t.Fatalf("logs: %v", lines)
	}
	scopeDir := filepath.Join("/sys/fs/cgroup", cg)
	if _, err := m.Stop(ctxT(t), "scoped"); err != nil {
		t.Fatal(err)
	}
	waitGone(t, in.PID)
	eventually(t, "scope removed", func() bool { _, err := os.Stat(scopeDir); return os.IsNotExist(err) })

	h, err := m.Ensure(ctxT(t), "hungry")
	if err != nil {
		t.Fatal(err)
	}
	waitGone(t, h.PID)
	waitState(t, m, "hungry", StateFailed)
	got, _ := m.Get("hungry")
	if !strings.Contains(got.LastError, "killed") {
		t.Fatalf("expected an OOM kill, got %q", got.LastError)
	}
	t.Logf("over-limit service ended: %s", got.LastError)
}

// LimitsRSS 時不使用 scope（相容於沒有 systemd 的環境）。
func TestProcessDriverRSSModeDoesNotUseScope(t *testing.T) {
	r := newRealEnv(t)
	mf := r.manifest(t, "plain", "health: grpc\nmemory_limit_mb: 64\n", nil)
	m, err := New([]*Manifest{mf}, Options{Drivers: map[string]Driver{RuntimeProcess: NewProcessDriver(LimitsRSS)}, PollInterval: 20 * time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(m.Close)
	startRun(t, m)
	in, err := m.Ensure(ctxT(t), "plain")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(cgroupOf(in.PID), "webos-plain-") {
		t.Fatal("rss mode must not create a scope")
	}
	lines, _ := m.Logs("plain", 5)
	if !strings.Contains(strings.Join(lines, "\n"), "RSS sampling") {
		t.Fatalf("logs: %v", lines)
	}
}

// 真正的 systemd user unit（WEBOS_TEST_SYSTEMD=1）：unit 放在 $XDG_RUNTIME_DIR/systemd/user（暫時性）。
func TestRealSystemdUnit(t *testing.T) {
	if os.Getenv("WEBOS_TEST_SYSTEMD") == "" {
		t.Skip("set WEBOS_TEST_SYSTEMD=1 to run against the user systemd")
	}
	rt := os.Getenv("XDG_RUNTIME_DIR")
	if rt == "" || os.Getuid() == 0 {
		t.Skip("needs a non-root user session")
	}
	r := newRealEnv(t)
	unit := fmt.Sprintf("webos-test-%d.service", time.Now().UnixNano())
	unitDir := filepath.Join(rt, "systemd", "user")
	if err := os.MkdirAll(unitDir, 0o755); err != nil {
		t.Fatal(err)
	}
	sock := filepath.Join(r.dir, "unit.sock")
	body := fmt.Sprintf("[Service]\nExecStart=%s\nEnvironment=SVCMGR_FAKE_SOCKET=%s\n", r.exe, sock)
	if err := os.WriteFile(filepath.Join(unitDir, unit), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	sc := func(args ...string) { _ = exec.Command("systemctl", append([]string{"--user"}, args...)...).Run() }
	sc("daemon-reload")
	t.Cleanup(func() {
		sc("stop", unit)
		sc("reset-failed", unit)
		os.Remove(filepath.Join(unitDir, unit))
		sc("daemon-reload")
	})

	src := fmt.Sprintf("id: unit\nruntime: systemd\nexec: %s\nsocket: ${SOCKET_DIR}/unit.sock\nhealth: grpc\nidle_timeout: 500ms\nstart_timeout: 10s\nmemory_limit_mb: 128\nrestart: { policy: on_failure, max_retries: 2, backoff: \"50ms..100ms\" }\n", unit)
	mf, err := ParseManifest([]byte(src), "", r.envr)
	if err != nil {
		t.Fatal(err)
	}
	m, err := New([]*Manifest{mf}, Options{Drivers: map[string]Driver{RuntimeSystemd: SystemdDriver{Poll: 100 * time.Millisecond}},
		StopGrace: 2 * time.Second, PollInterval: 50 * time.Millisecond, SampleInterval: 100 * time.Millisecond, ReapInterval: 50 * time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(m.Close)
	startRun(t, m)

	in, err := m.Acquire(ctxT(t), "unit", "t1", "test", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if in.PID <= 0 || !alive(in.PID) {
		t.Fatalf("main pid %d", in.PID)
	}
	out, _ := exec.Command("systemctl", "--user", "show", unit, "-p", "MemoryMax", "--value").Output()
	if strings.TrimSpace(string(out)) != strconv.Itoa(128<<20) {
		t.Fatalf("MemoryMax = %q", out)
	}
	eventually(t, "stats", func() bool { i, _ := m.Get("unit"); return i.MemoryMBUsed > 0 })
	eventually(t, "journal", func() bool {
		l, _ := m.Logs("unit", 20)
		return strings.Contains(strings.Join(l, "\n"), "fake service ready")
	})

	// 主行程被殺 → unit failed → manager 重新啟動。
	_ = syscall.Kill(in.PID, syscall.SIGKILL)
	eventually(t, "restart after kill", func() bool { i, _ := m.Get("unit"); return i.Restarts >= 1 && i.State == StateReady })

	m.Release("t1")
	waitState(t, m, "unit", StateStopped)
	out, _ = exec.Command("systemctl", "--user", "is-active", unit).Output()
	if s := strings.TrimSpace(string(out)); s != "inactive" && s != "failed" {
		t.Fatalf("unit still %s after idle stop", s)
	}
}

// remote 服務：不啟動、不停止外部行程；健康檢查失敗時回報並在恢復後重新追蹤；不佔記憶體預算。
func TestRealRemoteService(t *testing.T) {
	r := newRealEnv(t)
	sock := filepath.Join(r.dir, "ext.sock")
	startExt := func() *exec.Cmd {
		cmd := exec.Command(r.exe)
		cmd.Env = append(os.Environ(), "SVCMGR_FAKE_SOCKET="+sock)
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = cmd.Process.Kill(); _ = cmd.Wait() })
		return cmd
	}
	ext := startExt()

	mf, err := ParseManifest([]byte("id: ext\nruntime: remote\nurl: unix://"+sock+"\nhealth: grpc\nmemory_mb: 500\nstart_timeout: 1s\nrestart: { policy: on_failure, max_retries: 50, backoff: \"50ms..100ms\" }\n"), "", r.envr)
	if err != nil {
		t.Fatal(err)
	}
	m, err := New([]*Manifest{mf}, Options{MemoryBudgetMB: 100, // 比 memory_mb 小：remote 不計入
		Drivers:      map[string]Driver{RuntimeRemote: RemoteDriver{Every: 50 * time.Millisecond, FailAfter: 2}},
		PollInterval: 20 * time.Millisecond, ReapInterval: 20 * time.Millisecond, SampleInterval: time.Hour})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(m.Close)
	startRun(t, m)

	in, err := m.Acquire(ctxT(t), "ext", "t1", "test", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if in.PID != 0 || in.Socket != sock {
		t.Fatalf("info %+v", in)
	}
	if _, _, used := m.List(); used != 0 {
		t.Fatalf("remote service must not use the local budget (used %v)", used)
	}
	sc := NewServiceClient(nil)
	t.Cleanup(sc.Close)
	if _, err := sc.Dial(in.Socket); err != nil {
		t.Fatal(err)
	}

	// 外部服務中斷 → 回報失敗；恢復後重新追蹤 → ready。
	_ = ext.Process.Kill()
	_ = ext.Wait()
	eventually(t, "failure detected", func() bool { i, _ := m.Get("ext"); return i.State != StateReady && i.State != StateIdle })
	ext = startExt()
	eventually(t, "recovered", func() bool { i, _ := m.Get("ext"); return i.State == StateReady && i.Restarts >= 1 })

	// 停止只是停止追蹤，外部行程不受影響。
	if _, err := m.Stop(ctxT(t), "ext"); err != nil {
		t.Fatal(err)
	}
	waitState(t, m, "ext", StateStopped)
	if !alive(ext.Process.Pid) {
		t.Fatal("stopping a remote service must not stop the remote process")
	}
}
