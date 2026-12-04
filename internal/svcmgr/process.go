package svcmgr

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/user"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const logRingLines = 500

// ProcessDriver 以原生行程執行服務（最輕量，原生 Go 服務預設使用）。
// 有 memory_limit_mb／cpu_limit 時，依 Limits 以 systemd transient scope（MemoryMax、CPUQuota）
// 限制資源；scope 不可用（例如在容器內、沒有使用者 systemd）時退回 manager 的 RSS 取樣強制上限。
// 零值只使用 RSS 取樣。
type ProcessDriver struct {
	Limits string // LimitsAuto、LimitsScope、LimitsRSS；空字串同 LimitsRSS
	probe  *scopeProbe
}

// NewProcessDriver 建立 process 驅動（limits 見 svcmgr.resource_limits）。
func NewProcessDriver(limits string) ProcessDriver {
	return ProcessDriver{Limits: limits, probe: &scopeProbe{}}
}

// 傳給服務行程的環境變數白名單（其餘一律不繼承；WEBOS_ 開頭者全數繼承）。
var inheritEnv = []string{"PATH", "HOME", "LANG", "TZ", "TMPDIR", "USER"}

// Start 實作 Driver。
func (d ProcessDriver) Start(_ context.Context, m *Manifest, env StartEnv) (Process, error) {
	if m.Runtime != RuntimeProcess {
		return nil, fmt.Errorf("%w: %s", ErrUnsupportedRuntime, m.Runtime)
	}
	args := append([]string(nil), m.Args...)
	if m.PassConfig && env.ConfigPath != "" {
		args = append(args, "-config", env.ConfigPath)
	}
	exe, cmdEnv := m.Exec, buildEnv(m)
	limitNote := ""
	if useScope, note, err := d.scopeFor(m, cmdEnv); err != nil {
		return nil, err
	} else if useScope {
		cmdEnv = withSessionEnv(cmdEnv)
		exe, args = scopeCommand(m, m.Exec, args)
		limitNote = note
	} else {
		limitNote = note
	}
	// 不使用 CommandContext：行程生命週期由 Manager 管理，不隨請求 ctx 結束。
	cmd := exec.Command(exe, args...)
	cmd.Env = cmdEnv
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := setCredential(cmd, m.User); err != nil {
		return nil, err
	}
	pr, pw := io.Pipe()
	cmd.Stdout, cmd.Stderr = pw, pw

	p := &osProcess{cmd: cmd, done: make(chan struct{}), ring: newRing(logRingLines)}
	if limitNote != "" {
		p.ring.add("[service-manager] " + limitNote)
	}
	if err := cmd.Start(); err != nil {
		pw.Close()
		return nil, fmt.Errorf("exec %s: %w", m.ID, err)
	}
	p.pid = cmd.Process.Pid
	var readers sync.WaitGroup
	readers.Add(1)
	go func() {
		defer readers.Done()
		sc := bufio.NewScanner(pr)
		sc.Buffer(make([]byte, 64<<10), 1<<20)
		for sc.Scan() {
			p.ring.add(sc.Text())
		}
	}()
	go func() {
		err := cmd.Wait()
		pw.Close()
		readers.Wait()
		p.exitErr = err
		close(p.done)
	}()
	return p, nil
}

// scopeFor 決定是否以 systemd scope 套用資源上限；回傳給日誌的說明。
func (d ProcessDriver) scopeFor(m *Manifest, env []string) (bool, string, error) {
	lp := limitProps(m)
	if len(lp) == 0 {
		return false, "", nil
	}
	switch d.Limits {
	case LimitsAuto, LimitsScope:
	default:
		return false, "resource limits: RSS sampling (memory_limit_mb only)", nil
	}
	if m.User != "" {
		if u, err := user.Lookup(m.User); err != nil || u.Uid != strconv.Itoa(os.Getuid()) {
			// 降權到其他使用者時，systemd-run 會以該使用者身分執行，連不到它的 systemd：退回 RSS 取樣。
			if d.Limits == LimitsScope {
				return false, "", fmt.Errorf("resource_limits scope is not supported together with user %q", m.User)
			}
			return false, "resource limits: RSS sampling (service runs as another user)", nil
		}
	}
	probe := d.probe
	if probe == nil {
		probe = &scopeProbe{}
	}
	ok, why := probe.available(withSessionEnv(env))
	if !ok {
		if d.Limits == LimitsScope {
			return false, "", fmt.Errorf("systemd scope unavailable: %s", why)
		}
		return false, "resource limits: RSS sampling (systemd scope unavailable: " + why + ")", nil
	}
	return true, "resource limits: systemd scope " + strings.Join(lp, " "), nil
}

func withSessionEnv(env []string) []string {
	out := append([]string(nil), env...)
	for _, k := range systemdSessionEnv {
		if v, ok := os.LookupEnv(k); ok {
			out = append(out, k+"="+v)
		}
	}
	return out
}

func buildEnv(m *Manifest) []string {
	var out []string
	for _, k := range inheritEnv {
		if v, ok := os.LookupEnv(k); ok {
			out = append(out, k+"="+v)
		}
	}
	for _, kv := range os.Environ() {
		if strings.HasPrefix(kv, "WEBOS_") {
			out = append(out, kv)
		}
	}
	for k, v := range m.Env {
		out = append(out, k+"="+v)
	}
	return out
}

// setCredential 在 manager 以 root 執行時，把服務降權為 manifest.user。
func setCredential(cmd *exec.Cmd, name string) error {
	if name == "" {
		return nil
	}
	u, err := user.Lookup(name)
	if err != nil {
		return fmt.Errorf("user %q: %w", name, err)
	}
	uid, err1 := strconv.ParseUint(u.Uid, 10, 32)
	gid, err2 := strconv.ParseUint(u.Gid, 10, 32)
	if err1 != nil || err2 != nil {
		return fmt.Errorf("user %q: invalid ids", name)
	}
	if os.Getuid() != 0 {
		if int(uid) == os.Getuid() {
			return nil
		}
		return fmt.Errorf("user %q: service-manager is not root, cannot switch users", name)
	}
	if uid == 0 {
		return errors.New("running services as root is not allowed")
	}
	cmd.SysProcAttr.Credential = &syscall.Credential{Uid: uint32(uid), Gid: uint32(gid)}
	return nil
}

type osProcess struct {
	cmd     *exec.Cmd
	pid     int
	done    chan struct{}
	exitErr error
	ring    *ring

	statMu   sync.Mutex
	lastCPU  float64
	lastWall time.Time
}

func (p *osProcess) PID() int              { return p.pid }
func (p *osProcess) Done() <-chan struct{} { return p.done }
func (p *osProcess) ExitErr() error        { return p.exitErr }
func (p *osProcess) Logs(n int) []string   { return p.ring.last(n) }

// Stop 對整個行程群組送 SIGTERM，超過 grace 後送 SIGKILL。
func (p *osProcess) Stop(grace time.Duration) {
	select {
	case <-p.done:
		return
	default:
	}
	_ = syscall.Kill(-p.pid, syscall.SIGTERM)
	t := time.NewTimer(grace)
	defer t.Stop()
	select {
	case <-p.done:
	case <-t.C:
		_ = syscall.Kill(-p.pid, syscall.SIGKILL)
		<-p.done
	}
}

// Stats 讀取 /proc/<pid>：常駐記憶體（VmRSS）與兩次取樣間的 CPU 使用率（單核為 100）。
func (p *osProcess) Stats() (Stats, error) {
	rss, err := readRSSMB(p.pid)
	if err != nil {
		return Stats{}, err
	}
	st := Stats{RSSMB: rss}
	if cpu, err := readCPUSeconds(p.pid); err == nil {
		now := time.Now()
		p.statMu.Lock()
		if !p.lastWall.IsZero() {
			if dt := now.Sub(p.lastWall).Seconds(); dt > 0 {
				st.CPUPercent = max(0, (cpu-p.lastCPU)/dt*100)
			}
		}
		p.lastCPU, p.lastWall = cpu, now
		p.statMu.Unlock()
	}
	return st, nil
}

// ring 是固定行數的日誌環狀緩衝。
type ring struct {
	mu    sync.Mutex
	lines []string
	start int
	max   int
}

func newRing(max int) *ring { return &ring{max: max} }

func (r *ring) add(s string) {
	if len(s) > 4096 {
		s = s[:4096]
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.lines) < r.max {
		r.lines = append(r.lines, s)
		return
	}
	r.lines[r.start] = s
	r.start = (r.start + 1) % r.max
}

func (r *ring) last(n int) []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	total := len(r.lines)
	if n <= 0 || n > total {
		n = total
	}
	out := make([]string, 0, n)
	for i := total - n; i < total; i++ {
		out = append(out, r.lines[(r.start+i)%max(total, 1)])
	}
	return out
}
