package svcmgr

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// DefaultDockerSocket 是 Docker Engine API 的預設位置。
const DefaultDockerSocket = "/var/run/docker.sock"

// 容器內服務 socket 所在目錄（主機上的 ${SOCKET_DIR}/<id>/ 掛載到這裡），以環境變數告知服務。
const (
	dockerSocketMount = "/run/webos"
	dockerSocketEnv   = "WEBOS_SERVICE_SOCKET"
	dockerPidsLimit   = 512
)

// DockerDriver 以容器執行服務（Engine API over Unix socket）。只有 service-manager 會使用 docker.sock，
// Gateway 絕不接觸（PLAN §5.4）。容器一律：無網路（network none）、cap-drop ALL、no-new-privileges、
// 唯讀 rootfs（/tmp 為 tmpfs）、pids 上限、以非 root 使用者執行（預設為 service-manager 自己的 uid:gid，
// 才能在共用的 socket 目錄建立 Gateway 可連線的 socket），並套用 memory_limit_mb／cpu_limit。
// 映像必須以 digest 固定（manifest 驗證），本機沒有時會先拉取。
//
// 掛載的 host 路徑是 service-manager 看到的路徑：manager 本身在容器中執行時，這些路徑必須與主機相同
// （見 docs/DEPLOY.md §7）。
type DockerDriver struct {
	Socket string // 預設 DefaultDockerSocket
	// UID／GID 是容器預設使用者；0 表示使用 service-manager 自己的（不可為 root，見 Start）。
	UID, GID int

	once sync.Once
	cl   *http.Client
}

func (d *DockerDriver) client() *http.Client {
	d.once.Do(func() {
		sock := d.Socket
		if sock == "" {
			sock = DefaultDockerSocket
		}
		d.cl = &http.Client{Transport: &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				var dl net.Dialer
				return dl.DialContext(ctx, "unix", sock)
			},
			MaxIdleConns: 4, IdleConnTimeout: 30 * time.Second,
		}}
	})
	return d.cl
}

type dockerError struct {
	Status  int
	Message string
}

func (e *dockerError) Error() string { return fmt.Sprintf("docker: %s (HTTP %d)", e.Message, e.Status) }

func isDockerStatus(err error, code int) bool {
	var de *dockerError
	return errors.As(err, &de) && de.Status == code
}

// do 送出一個 Engine API 請求；out 非 nil 時解碼 JSON 回應。回應本文由呼叫端讀完（stream 為 true 時回傳 body）。
func (d *DockerDriver) do(ctx context.Context, method, path string, q url.Values, in, out any) error {
	resp, err := d.raw(ctx, method, path, q, in)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if out == nil {
		_, _ = io.Copy(io.Discard, resp.Body)
		return nil
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

func (d *DockerDriver) raw(ctx context.Context, method, path string, q url.Values, in any) (*http.Response, error) {
	var body io.Reader
	if in != nil {
		b, err := json.Marshal(in)
		if err != nil {
			return nil, err
		}
		body = bytes.NewReader(b)
	}
	u := "http://docker" + path
	if len(q) > 0 {
		u += "?" + q.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, method, u, body)
	if err != nil {
		return nil, err
	}
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := d.client().Do(req)
	if err != nil {
		return nil, fmt.Errorf("docker engine not reachable: %w", err)
	}
	if resp.StatusCode >= 300 {
		defer resp.Body.Close()
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		var m struct {
			Message string `json:"message"`
		}
		msg := strings.TrimSpace(string(b))
		if json.Unmarshal(b, &m) == nil && m.Message != "" {
			msg = m.Message
		}
		return nil, &dockerError{Status: resp.StatusCode, Message: msg}
	}
	return resp, nil
}

// ContainerName 是服務對應的容器名稱（固定，重新啟動前會先移除殘留的同名容器）。
func ContainerName(id string) string { return "webos-svc-" + id }

type dockerMount struct {
	Type     string `json:"Type"`
	Source   string `json:"Source"`
	Target   string `json:"Target"`
	ReadOnly bool   `json:"ReadOnly"`
}

type dockerHostConfig struct {
	NetworkMode    string            `json:"NetworkMode"`
	CapDrop        []string          `json:"CapDrop"`
	SecurityOpt    []string          `json:"SecurityOpt"`
	ReadonlyRootfs bool              `json:"ReadonlyRootfs"`
	Tmpfs          map[string]string `json:"Tmpfs"`
	Mounts         []dockerMount     `json:"Mounts"`
	Memory         int64             `json:"Memory,omitempty"`
	MemorySwap     int64             `json:"MemorySwap,omitempty"`
	NanoCPUs       int64             `json:"NanoCpus,omitempty"`
	PidsLimit      int64             `json:"PidsLimit"`
	Init           bool              `json:"Init"`
	Privileged     bool              `json:"Privileged"`
}

type dockerCreate struct {
	Image           string            `json:"Image"`
	Cmd             []string          `json:"Cmd,omitempty"`
	Env             []string          `json:"Env"`
	User            string            `json:"User"`
	Labels          map[string]string `json:"Labels"`
	NetworkDisabled bool              `json:"NetworkDisabled"`
	HostConfig      dockerHostConfig  `json:"HostConfig"`
}

// containerSpec 由 manifest 產生容器設定（純函式，方便測試安全選項）。
func (d *DockerDriver) containerSpec(m *Manifest) (dockerCreate, error) {
	user := m.User
	if user == "" {
		uid, gid := d.UID, d.GID
		if uid == 0 {
			uid, gid = os.Getuid(), os.Getgid()
		}
		if uid == 0 {
			return dockerCreate{}, errors.New("docker: set manifest user (containers never run as root)")
		}
		user = fmt.Sprintf("%d:%d", uid, gid)
	}
	env := []string{dockerSocketEnv + "=" + filepath.Join(dockerSocketMount, filepath.Base(m.Socket))}
	for k, v := range m.Env {
		env = append(env, k+"="+v)
	}
	mounts := []dockerMount{{Type: "bind", Source: filepath.Dir(m.Socket), Target: dockerSocketMount}}
	for _, mt := range m.Mounts {
		mounts = append(mounts, dockerMount{Type: "bind", Source: mt.Host, Target: mt.Container, ReadOnly: mt.ReadOnly})
	}
	hc := dockerHostConfig{
		NetworkMode: "none", CapDrop: []string{"ALL"}, SecurityOpt: []string{"no-new-privileges:true"},
		ReadonlyRootfs: true, Tmpfs: map[string]string{"/tmp": "rw,noexec,nosuid,nodev,size=64m"},
		Mounts: mounts, PidsLimit: dockerPidsLimit, Init: true,
	}
	if m.MemoryLimitMB > 0 {
		hc.Memory = int64(m.MemoryLimitMB) << 20
		hc.MemorySwap = hc.Memory // 不使用 swap
	}
	if m.CPULimit > 0 {
		hc.NanoCPUs = int64(math.Round(m.CPULimit * 1e9))
	}
	return dockerCreate{
		Image: m.Image, Cmd: m.Args, Env: env, User: user, NetworkDisabled: true, HostConfig: hc,
		Labels: map[string]string{"webos.managed": "true", "webos.service": m.ID},
	}, nil
}

// Start 實作 Driver。
func (d *DockerDriver) Start(ctx context.Context, m *Manifest, _ StartEnv) (Process, error) {
	if m.Runtime != RuntimeDocker {
		return nil, fmt.Errorf("%w: %s", ErrUnsupportedRuntime, m.Runtime)
	}
	spec, err := d.containerSpec(m)
	if err != nil {
		return nil, err
	}
	// 服務專屬的 socket 目錄：與 rpc.Listen 相同的權限（0700），殘留的 socket 先移除。
	sockDir := filepath.Dir(m.Socket)
	if err := os.MkdirAll(sockDir, 0o700); err != nil {
		return nil, fmt.Errorf("socket dir: %w", err)
	}
	_ = os.Remove(m.Socket)

	name := ContainerName(m.ID)
	if err := d.do(ctx, http.MethodDelete, "/containers/"+name, url.Values{"force": {"1"}}, nil, nil); err != nil && !isDockerStatus(err, http.StatusNotFound) {
		return nil, err
	}
	var created struct {
		ID string `json:"Id"`
	}
	create := func() error {
		return d.do(ctx, http.MethodPost, "/containers/create", url.Values{"name": {name}}, spec, &created)
	}
	if err := create(); isDockerStatus(err, http.StatusNotFound) {
		if err := d.pull(ctx, m.Image); err != nil {
			return nil, err
		}
		err = create()
		if err != nil {
			return nil, err
		}
	} else if err != nil {
		return nil, err
	}
	p := &dockerProc{d: d, id: created.ID, done: make(chan struct{}), ring: newRing(logRingLines)}
	// 先開始等待（避免錯過非常快速的結束），再啟動。
	waitCtx, cancelWait := context.WithCancel(context.Background())
	p.cancel = cancelWait
	waitResp, err := d.raw(waitCtx, http.MethodPost, "/containers/"+created.ID+"/wait", url.Values{"condition": {"next-exit"}}, nil)
	if err != nil {
		cancelWait()
		d.remove(created.ID)
		return nil, err
	}
	if err := d.do(ctx, http.MethodPost, "/containers/"+created.ID+"/start", nil, nil, nil); err != nil {
		waitResp.Body.Close()
		cancelWait()
		d.remove(created.ID)
		return nil, err
	}
	var info struct {
		State struct {
			Pid int `json:"Pid"`
		} `json:"State"`
	}
	if err := d.do(ctx, http.MethodGet, "/containers/"+created.ID+"/json", nil, nil, &info); err == nil {
		p.pid = info.State.Pid
	}
	go p.followLogs(waitCtx)
	go p.wait(waitResp)
	return p, nil
}

func (d *DockerDriver) pull(ctx context.Context, image string) error {
	resp, err := d.raw(ctx, http.MethodPost, "/images/create", url.Values{"fromImage": {image}}, nil)
	if err != nil {
		return fmt.Errorf("pull %s: %w", image, err)
	}
	defer resp.Body.Close()
	dec := json.NewDecoder(resp.Body)
	for {
		var msg struct {
			Error string `json:"error"`
		}
		if err := dec.Decode(&msg); errors.Is(err, io.EOF) {
			return nil
		} else if err != nil {
			return fmt.Errorf("pull %s: %w", image, err)
		}
		if msg.Error != "" {
			return fmt.Errorf("pull %s: %s", image, msg.Error)
		}
	}
}

func (d *DockerDriver) remove(id string) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	_ = d.do(ctx, http.MethodDelete, "/containers/"+id, url.Values{"force": {"1"}}, nil, nil)
}

type dockerProc struct {
	d      *DockerDriver
	id     string
	pid    int
	done   chan struct{}
	ring   *ring
	cancel context.CancelFunc

	exitErr error

	statMu   sync.Mutex
	lastCPU  uint64
	lastWall time.Time
}

func (p *dockerProc) PID() int              { return p.pid }
func (p *dockerProc) Done() <-chan struct{} { return p.done }
func (p *dockerProc) ExitErr() error        { return p.exitErr }
func (p *dockerProc) Logs(n int) []string   { return p.ring.last(n) }

func (p *dockerProc) wait(resp *http.Response) {
	var r struct {
		StatusCode int `json:"StatusCode"`
		Error      *struct {
			Message string `json:"Message"`
		} `json:"Error"`
	}
	err := json.NewDecoder(resp.Body).Decode(&r)
	resp.Body.Close()
	switch {
	case err != nil:
		p.exitErr = fmt.Errorf("lost container %s: %w", p.id[:min(12, len(p.id))], err)
	case r.Error != nil && r.Error.Message != "":
		p.exitErr = errors.New(r.Error.Message)
	case r.StatusCode != 0:
		p.exitErr = fmt.Errorf("container exited with status %d", r.StatusCode)
	}
	p.cancel()
	p.d.remove(p.id)
	close(p.done)
}

// followLogs 讀取多工的 stdout／stderr 串流（8 位元組標頭：類型、3 個保留位元組、大端長度）。
func (p *dockerProc) followLogs(ctx context.Context) {
	resp, err := p.d.raw(ctx, http.MethodGet, "/containers/"+p.id+"/logs", url.Values{"follow": {"1"}, "stdout": {"1"}, "stderr": {"1"}}, nil)
	if err != nil {
		return
	}
	defer resp.Body.Close()
	pr, pw := io.Pipe()
	go func() {
		sc := bufio.NewScanner(pr)
		sc.Buffer(make([]byte, 64<<10), 1<<20)
		for sc.Scan() {
			p.ring.add(sc.Text())
		}
		_, _ = io.Copy(io.Discard, pr)
	}()
	defer pw.Close()
	br := bufio.NewReader(resp.Body)
	hdr := make([]byte, 8)
	for {
		if _, err := io.ReadFull(br, hdr); err != nil {
			return
		}
		n := binary.BigEndian.Uint32(hdr[4:])
		if _, err := io.CopyN(pw, br, int64(n)); err != nil {
			return
		}
	}
}

// Stop 請 Docker 在 grace 內優雅停止（SIGTERM，逾時 SIGKILL），並等待結束。
func (p *dockerProc) Stop(grace time.Duration) {
	select {
	case <-p.done:
		return
	default:
	}
	secs := int(math.Ceil(grace.Seconds()))
	ctx, cancel := context.WithTimeout(context.Background(), grace+30*time.Second)
	defer cancel()
	err := p.d.do(ctx, http.MethodPost, "/containers/"+p.id+"/stop", url.Values{"t": {strconv.Itoa(secs)}}, nil, nil)
	if err != nil && !isDockerStatus(err, http.StatusNotModified) && !isDockerStatus(err, http.StatusNotFound) {
		p.d.remove(p.id)
	}
	select {
	case <-p.done:
	case <-ctx.Done():
		p.d.remove(p.id)
		<-p.done
	}
}

// Stats 以 Engine 的單次統計：記憶體為 usage 扣掉可回收的檔案快取（與 docker stats 相同），
// CPU 為兩次取樣間累積 CPU 時間的差（單核為 100）。
func (p *dockerProc) Stats() (Stats, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var s struct {
		MemoryStats struct {
			Usage uint64            `json:"usage"`
			Stats map[string]uint64 `json:"stats"`
		} `json:"memory_stats"`
		CPUStats struct {
			CPUUsage struct {
				TotalUsage uint64 `json:"total_usage"`
			} `json:"cpu_usage"`
		} `json:"cpu_stats"`
	}
	if err := p.d.do(ctx, http.MethodGet, "/containers/"+p.id+"/stats", url.Values{"stream": {"0"}, "one-shot": {"1"}}, nil, &s); err != nil {
		return Stats{}, err
	}
	mem := s.MemoryStats.Usage
	if c, ok := s.MemoryStats.Stats["inactive_file"]; ok && c < mem {
		mem -= c
	} else if c, ok := s.MemoryStats.Stats["total_inactive_file"]; ok && c < mem {
		mem -= c
	}
	st := Stats{RSSMB: float64(mem) / (1 << 20)}
	now, cpu := time.Now(), s.CPUStats.CPUUsage.TotalUsage
	p.statMu.Lock()
	if !p.lastWall.IsZero() && cpu >= p.lastCPU {
		if dt := now.Sub(p.lastWall).Seconds(); dt > 0 {
			st.CPUPercent = float64(cpu-p.lastCPU) / 1e9 / dt * 100
		}
	}
	p.lastCPU, p.lastWall = cpu, now
	p.statMu.Unlock()
	return st, nil
}
