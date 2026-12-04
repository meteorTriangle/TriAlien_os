package svcmgr

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Runner 執行外部命令並回傳 stdout（可替換以便測試）。
type Runner func(ctx context.Context, name string, args ...string) ([]byte, error)

// ExecRunner 以 os/exec 執行；失敗時錯誤包含 stderr。
func ExecRunner(ctx context.Context, name string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		if msg := strings.TrimSpace(stderr.String()); msg != "" {
			return out, fmt.Errorf("%s %s: %w: %s", name, strings.Join(args, " "), err, msg)
		}
		return out, fmt.Errorf("%s %s: %w", name, strings.Join(args, " "), err)
	}
	return out, nil
}

// userScope 回傳 systemctl／systemd-run／journalctl 的範圍參數：root 時用系統管理員，否則 --user。
func userScope() []string {
	if os.Getuid() == 0 {
		return nil
	}
	return []string{"--user"}
}

// SystemdDriver 啟停既有的 systemd unit（manifest.exec 為 unit 名稱，例如 webos-eda.service）。
// 非 root 時操作使用者的 systemd（--user）。啟動前以 `set-property --runtime` 套用 memory_limit_mb
// （MemoryMax、MemorySwapMax=0）與 cpu_limit（CPUQuota）；結束偵測以輪詢 ActiveState；日誌來自 journal。
type SystemdDriver struct {
	Run  Runner        // nil 時用 ExecRunner
	Poll time.Duration // 狀態輪詢間隔（預設 1s）
}

func (d SystemdDriver) run(ctx context.Context, name string, args ...string) ([]byte, error) {
	if d.Run == nil {
		return ExecRunner(ctx, name, args...)
	}
	return d.Run(ctx, name, args...)
}

func (d SystemdDriver) systemctl(ctx context.Context, args ...string) ([]byte, error) {
	return d.run(ctx, "systemctl", append(userScope(), args...)...)
}

// unitProps 讀取 unit 屬性（systemctl show 的 key=value）。
func (d SystemdDriver) unitProps(ctx context.Context, unit string, keys ...string) (map[string]string, error) {
	args := []string{"show", unit}
	for _, k := range keys {
		args = append(args, "-p", k)
	}
	out, err := d.systemctl(ctx, args...)
	if err != nil {
		return nil, err
	}
	props := map[string]string{}
	for _, line := range strings.Split(string(out), "\n") {
		if k, v, ok := strings.Cut(line, "="); ok {
			props[k] = v
		}
	}
	return props, nil
}

// limitProps 把 manifest 的資源上限轉成 systemd 屬性。
func limitProps(m *Manifest) []string {
	var out []string
	if m.MemoryLimitMB > 0 {
		out = append(out, fmt.Sprintf("MemoryMax=%dM", m.MemoryLimitMB), "MemorySwapMax=0")
	}
	if m.CPULimit > 0 {
		out = append(out, fmt.Sprintf("CPUQuota=%d%%", int(math.Round(m.CPULimit*100))))
	}
	return out
}

// Start 實作 Driver。
func (d SystemdDriver) Start(ctx context.Context, m *Manifest, _ StartEnv) (Process, error) {
	if m.Runtime != RuntimeSystemd {
		return nil, fmt.Errorf("%w: %s", ErrUnsupportedRuntime, m.Runtime)
	}
	unit := m.Exec
	props, err := d.unitProps(ctx, unit, "LoadState")
	if err != nil {
		return nil, err
	}
	if props["LoadState"] != "loaded" {
		return nil, fmt.Errorf("systemd unit %s is not installed (LoadState=%s)", unit, props["LoadState"])
	}
	if lp := limitProps(m); len(lp) > 0 {
		if _, err := d.systemctl(ctx, append([]string{"set-property", "--runtime", unit}, lp...)...); err != nil {
			return nil, err
		}
	}
	_ = os.Remove(m.Socket) // 殘留的 socket 會讓健康檢查誤判
	if _, err := d.systemctl(ctx, "start", unit); err != nil {
		return nil, err
	}
	p := &unitProc{d: d, unit: unit, done: make(chan struct{}), since: time.Now()}
	if pr, err := d.unitProps(ctx, unit, "MainPID"); err == nil {
		p.pid, _ = strconv.Atoi(pr["MainPID"])
	}
	go p.watch()
	return p, nil
}

type unitProc struct {
	d     SystemdDriver
	unit  string
	pid   int
	since time.Time
	done  chan struct{}

	once    sync.Once
	exitErr error

	statMu   sync.Mutex
	lastCPU  uint64
	lastWall time.Time
}

func (p *unitProc) PID() int              { return p.pid }
func (p *unitProc) Done() <-chan struct{} { return p.done }
func (p *unitProc) ExitErr() error        { return p.exitErr }

func (p *unitProc) finish(err error) {
	p.once.Do(func() {
		p.exitErr = err
		close(p.done)
	})
}

// watch 輪詢 ActiveState；inactive／failed 即結束（failed 帶上 Result）。
func (p *unitProc) watch() {
	every := p.d.Poll
	if every <= 0 {
		every = time.Second
	}
	misses := 0
	for {
		time.Sleep(every)
		select {
		case <-p.done:
			return
		default:
		}
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		pr, err := p.d.unitProps(ctx, p.unit, "ActiveState", "Result", "MainPID")
		cancel()
		if err != nil {
			if misses++; misses >= 5 {
				p.finish(fmt.Errorf("lost track of %s: %w", p.unit, err))
				return
			}
			continue
		}
		misses = 0
		if pid, err := strconv.Atoi(pr["MainPID"]); err == nil && pid > 0 {
			p.pid = pid
		}
		switch pr["ActiveState"] {
		case "inactive":
			p.finish(nil)
			return
		case "failed":
			p.finish(fmt.Errorf("unit %s failed (result %s)", p.unit, pr["Result"]))
			return
		}
	}
}

// Stop 以 systemctl stop 停止（停止逾時由 unit 的 TimeoutStopSec 決定），等待監看結束。
func (p *unitProc) Stop(grace time.Duration) {
	select {
	case <-p.done:
		return
	default:
	}
	ctx, cancel := context.WithTimeout(context.Background(), grace+30*time.Second)
	defer cancel()
	if _, err := p.d.systemctl(ctx, "stop", p.unit); err != nil {
		_, _ = p.d.systemctl(ctx, "kill", "--signal=SIGKILL", p.unit)
	}
	select {
	case <-p.done:
	case <-ctx.Done():
		p.finish(errors.New("timed out stopping " + p.unit))
	}
}

// Logs 讀取本次啟動以來的 journal（最近 n 行）。
func (p *unitProc) Logs(n int) []string {
	if n <= 0 {
		n = logRingLines
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	args := append(userScope(), "-u", p.unit, "-n", strconv.Itoa(n), "-o", "cat", "--no-pager",
		"--since", "@"+strconv.FormatInt(p.since.Unix(), 10))
	out, err := p.d.run(ctx, "journalctl", args...)
	if err != nil {
		return []string{"(journal unavailable: " + err.Error() + ")"}
	}
	s := strings.TrimRight(string(out), "\n")
	if s == "" {
		return nil
	}
	return strings.Split(s, "\n")
}

// Stats 使用 systemd 的 cgroup 統計（MemoryCurrent、CPUUsageNSec）。
func (p *unitProc) Stats() (Stats, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	pr, err := p.d.unitProps(ctx, p.unit, "MemoryCurrent", "CPUUsageNSec")
	if err != nil {
		return Stats{}, err
	}
	var st Stats
	if mem, err := strconv.ParseUint(pr["MemoryCurrent"], 10, 64); err == nil {
		st.RSSMB = float64(mem) / (1 << 20)
	} else if p.pid > 0 {
		st.RSSMB, _ = readRSSMB(p.pid)
	}
	if cpu, err := strconv.ParseUint(pr["CPUUsageNSec"], 10, 64); err == nil {
		now := time.Now()
		p.statMu.Lock()
		if !p.lastWall.IsZero() && cpu >= p.lastCPU {
			if dt := now.Sub(p.lastWall).Seconds(); dt > 0 {
				st.CPUPercent = float64(cpu-p.lastCPU) / 1e9 / dt * 100
			}
		}
		p.lastCPU, p.lastWall = cpu, now
		p.statMu.Unlock()
	}
	return st, nil
}

// ---- process 驅動的資源上限：systemd transient scope ----

// 資源上限的執行方式（svcmgr.resource_limits）。
const (
	LimitsAuto  = "auto"  // 有 systemd（--user）時用 scope，否則退回 RSS 取樣
	LimitsScope = "scope" // 必須用 scope；不可用時啟動失敗
	LimitsRSS   = "rss"   // 只用 RSS 取樣（超過 memory_limit_mb 即終止）
)

// scopeProbe 記錄 systemd-run --scope 是否可用（每個 ProcessDriver 只偵測一次）。
type scopeProbe struct {
	once sync.Once
	ok   bool
	why  string
}

func (s *scopeProbe) available(env []string) (bool, string) {
	s.once.Do(func() {
		if _, err := exec.LookPath("systemd-run"); err != nil {
			s.why = "systemd-run not found"
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		args := append(userScope(), "--scope", "--quiet", "--collect", "-p", "MemoryMax=64M", "--", "true")
		cmd := exec.CommandContext(ctx, "systemd-run", args...)
		cmd.Env = env
		if out, err := cmd.CombinedOutput(); err != nil {
			s.why = strings.TrimSpace(string(out))
			if s.why == "" {
				s.why = err.Error()
			}
			return
		}
		s.ok = true
	})
	return s.ok, s.why
}

// systemdSessionEnv 是 systemd-run --user 連到使用者 systemd 所需的環境變數。
var systemdSessionEnv = []string{"XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"}

// scopeCommand 回傳以 transient scope 執行的命令列（systemd-run 註冊 scope 後直接 exec 服務，PID 不變）。
func scopeCommand(m *Manifest, exe string, args []string) (string, []string) {
	unit := fmt.Sprintf("webos-%s-%d", m.ID, time.Now().UnixNano())
	sargs := append(userScope(), "--scope", "--quiet", "--collect", "--unit", unit)
	for _, p := range limitProps(m) {
		sargs = append(sargs, "-p", p)
	}
	sargs = append(sargs, "--", exe)
	return "systemd-run", append(sargs, args...)
}
