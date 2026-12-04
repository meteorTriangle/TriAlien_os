package svcmgr

import (
	"context"
	"debug/elf"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeEngine 是最小的 Docker Engine API：記錄請求，模擬「映像不存在 → pull → 建立 → 啟動 → 停止」。
type fakeEngine struct {
	mu       sync.Mutex
	calls    []string
	created  dockerCreate
	pulled   string
	stopped  chan struct{}
	stopOnce sync.Once
	hasImage bool
}

func (f *fakeEngine) log(s string) { f.mu.Lock(); f.calls = append(f.calls, s); f.mu.Unlock() }

func (f *fakeEngine) stop() { f.stopOnce.Do(func() { close(f.stopped) }) }

func (f *fakeEngine) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.log(r.Method + " " + r.URL.Path)
	const id = "c0ffee0123456789"
	switch {
	case r.Method == http.MethodDelete && strings.HasPrefix(r.URL.Path, "/containers/webos-svc-"):
		http.Error(w, `{"message":"No such container"}`, http.StatusNotFound)
	case r.Method == http.MethodPost && r.URL.Path == "/containers/create":
		if !f.hasImage {
			http.Error(w, `{"message":"No such image"}`, http.StatusNotFound)
			return
		}
		_ = json.NewDecoder(r.Body).Decode(&f.created)
		w.WriteHeader(http.StatusCreated)
		fmt.Fprintf(w, `{"Id":%q}`, id)
	case r.Method == http.MethodPost && r.URL.Path == "/images/create":
		f.pulled = r.URL.Query().Get("fromImage")
		f.hasImage = true
		fmt.Fprintln(w, `{"status":"Pulling"}`)
		fmt.Fprintln(w, `{"status":"Done"}`)
	case r.URL.Path == "/containers/"+id+"/wait":
		w.WriteHeader(http.StatusOK)
		w.(http.Flusher).Flush()
		<-f.stopped
		fmt.Fprint(w, `{"StatusCode":0}`)
	case r.URL.Path == "/containers/"+id+"/start":
		w.WriteHeader(http.StatusNoContent)
	case r.URL.Path == "/containers/"+id+"/json":
		fmt.Fprint(w, `{"State":{"Pid":4321}}`)
	case r.URL.Path == "/containers/"+id+"/logs":
		w.WriteHeader(http.StatusOK)
		frame := func(stream byte, s string) {
			hdr := make([]byte, 8)
			hdr[0] = stream
			binary.BigEndian.PutUint32(hdr[4:], uint32(len(s)))
			w.Write(hdr)
			w.Write([]byte(s))
		}
		frame(1, "hello from ")
		frame(1, "container\n")
		frame(2, "warning line\n")
		w.(http.Flusher).Flush()
		<-f.stopped
	case r.URL.Path == "/containers/"+id+"/stats":
		fmt.Fprint(w, `{"memory_stats":{"usage":104857600,"stats":{"inactive_file":20971520}},"cpu_stats":{"cpu_usage":{"total_usage":5000000000}}}`)
	case r.URL.Path == "/containers/"+id+"/stop":
		if r.URL.Query().Get("t") != "3" {
			http.Error(w, "bad t", http.StatusBadRequest)
			return
		}
		f.stop()
		w.WriteHeader(http.StatusNoContent)
	case r.Method == http.MethodDelete && r.URL.Path == "/containers/"+id:
		w.WriteHeader(http.StatusNoContent)
	default:
		http.Error(w, "unexpected "+r.URL.Path, http.StatusTeapot)
	}
}

func TestDockerDriverWithFakeEngine(t *testing.T) {
	dir, err := os.MkdirTemp("", "dk")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	sock := filepath.Join(dir, "docker.sock")
	ln, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	eng := &fakeEngine{stopped: make(chan struct{})}
	srv := httptest.NewUnstartedServer(eng)
	srv.Listener = ln
	srv.Start()
	t.Cleanup(srv.Close)
	t.Cleanup(eng.stop)

	env := Env{BinDir: "/opt/bin", SocketDir: filepath.Join(dir, "run"), DataDir: dir}
	img := "ghcr.io/x/freerouting@sha256:" + strings.Repeat("c", 64)
	m, err := ParseManifest([]byte(fmt.Sprintf(`id: freerouting
runtime: docker
image: %s
socket: ${SOCKET_DIR}/freerouting/fr.sock
args: [--serve]
env: { JAVA_OPTS: -Xmx200m }
memory_mb: 200
memory_limit_mb: 300
cpu_limit: 1.5
mounts: [{ host: '${DATA_DIR}/jobs', container: /work, read_only: true }]
`, img)), "", env)
	if err != nil {
		t.Fatal(err)
	}
	d := &DockerDriver{Socket: sock, UID: 1234, GID: 5678}
	p, err := d.Start(context.Background(), m, StartEnv{})
	if err != nil {
		t.Fatal(err)
	}
	if eng.pulled != img {
		t.Fatalf("pulled %q", eng.pulled)
	}
	c := eng.created
	hc := c.HostConfig
	switch {
	case c.Image != img, c.User != "1234:5678", strings.Join(c.Cmd, " ") != "--serve", !c.NetworkDisabled:
		t.Fatalf("create: %+v", c)
	case hc.NetworkMode != "none", strings.Join(hc.CapDrop, ",") != "ALL", strings.Join(hc.SecurityOpt, ",") != "no-new-privileges:true":
		t.Fatalf("security: %+v", hc)
	case !hc.ReadonlyRootfs, hc.Privileged, hc.PidsLimit != dockerPidsLimit, !hc.Init:
		t.Fatalf("hardening: %+v", hc)
	case hc.Memory != 300<<20 || hc.MemorySwap != 300<<20 || hc.NanoCPUs != 1_500_000_000:
		t.Fatalf("limits: %+v", hc)
	}
	if len(hc.Mounts) != 2 || hc.Mounts[0].Source != filepath.Join(env.SocketDir, "freerouting") || hc.Mounts[0].Target != dockerSocketMount ||
		hc.Mounts[1].Source != filepath.Join(dir, "jobs") || !hc.Mounts[1].ReadOnly {
		t.Fatalf("mounts: %+v", hc.Mounts)
	}
	envs := strings.Join(c.Env, " ")
	if !strings.Contains(envs, "WEBOS_SERVICE_SOCKET=/run/webos/fr.sock") || !strings.Contains(envs, "JAVA_OPTS=-Xmx200m") {
		t.Fatalf("env: %v", c.Env)
	}
	if c.Labels["webos.service"] != "freerouting" {
		t.Fatalf("labels: %v", c.Labels)
	}
	if fi, err := os.Stat(filepath.Join(env.SocketDir, "freerouting")); err != nil || fi.Mode().Perm() != 0o700 {
		t.Fatalf("socket dir: %v %v", fi, err)
	}
	if p.PID() != 4321 {
		t.Fatalf("pid %d", p.PID())
	}
	eventually(t, "logs", func() bool { return len(p.Logs(10)) == 2 })
	if l := p.Logs(10); l[0] != "hello from container" || l[1] != "warning line" {
		t.Fatalf("logs: %q", l)
	}
	st, err := p.Stats()
	if err != nil || st.RSSMB != 80 {
		t.Fatalf("stats %+v %v", st, err)
	}
	p.Stop(3 * time.Second)
	select {
	case <-p.Done():
	default:
		t.Fatal("Stop must wait for the container to end")
	}
	if p.ExitErr() != nil {
		t.Fatal(p.ExitErr())
	}
	eng.mu.Lock()
	calls := strings.Join(eng.calls, "\n")
	eng.mu.Unlock()
	if !strings.Contains(calls, "DELETE /containers/c0ffee0123456789") {
		t.Fatalf("container must be removed after exit:\n%s", calls)
	}
}

func TestDockerSpecNeverRoot(t *testing.T) {
	m := &Manifest{ID: "x", Runtime: RuntimeDocker, Image: "i@sha256:" + strings.Repeat("d", 64), Socket: "/run/webos/x/x.sock"}
	d := &DockerDriver{}
	spec, err := d.containerSpec(m)
	if os.Getuid() == 0 {
		if err == nil {
			t.Fatal("running as root without a manifest user must be refused")
		}
		return
	}
	if err != nil || spec.User != fmt.Sprintf("%d:%d", os.Getuid(), os.Getgid()) {
		t.Fatalf("default user: %q %v", spec.User, err)
	}
}

func TestDockerEngineUnreachable(t *testing.T) {
	d := &DockerDriver{Socket: filepath.Join(t.TempDir(), "nope.sock")}
	m := &Manifest{ID: "x", Runtime: RuntimeDocker, Image: "i@sha256:" + strings.Repeat("d", 64), Socket: filepath.Join(t.TempDir(), "x", "x.sock"), User: "1000"}
	if _, err := d.Start(context.Background(), m, StartEnv{}); err == nil || !strings.Contains(err.Error(), "docker engine not reachable") {
		t.Fatalf("err = %v", err)
	}
}

// ---- 真正的 Docker（WEBOS_TEST_DOCKER=1；測試執行檔必須是靜態連結：CGO_ENABLED=0 go test）----

func isStatic(t *testing.T, exe string) bool {
	t.Helper()
	f, err := elf.Open(exe)
	if err != nil {
		return false
	}
	defer f.Close()
	for _, p := range f.Progs {
		if p.Type == elf.PT_INTERP {
			return false
		}
	}
	return true
}

func dockerImageWithDigest(t *testing.T, repo string) string {
	t.Helper()
	out, err := exec.Command("docker", "image", "inspect", "--format", "{{index .RepoDigests 0}}", repo).Output()
	if err != nil {
		t.Skipf("image %s not available: %v", repo, err)
	}
	return strings.TrimSpace(string(out))
}

func TestRealDockerServiceLifecycle(t *testing.T) {
	if os.Getenv("WEBOS_TEST_DOCKER") == "" {
		t.Skip("set WEBOS_TEST_DOCKER=1 to run against the local Docker Engine")
	}
	r := newRealEnv(t)
	if !isStatic(t, r.exe) {
		t.Skip("test binary must be static (CGO_ENABLED=0) to run inside the container")
	}
	img := dockerImageWithDigest(t, "debian:bookworm-slim")
	// 測試執行檔放在資料目錄中，唯讀掛載進容器，在容器內扮演假服務。
	binDir := filepath.Join(r.dir, "svcbin")
	if err := os.MkdirAll(binDir, 0o755); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(r.exe)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(binDir, "fake"), b, 0o755); err != nil {
		t.Fatal(err)
	}
	src := fmt.Sprintf(`id: dk
runtime: docker
image: %s
socket: ${SOCKET_DIR}/dk/dk.sock
args: [/svc/fake]
env: { SVCMGR_FAKE_SOCKET: /run/webos/dk.sock }
health: grpc
start_mode: on_demand
idle_timeout: 1s
start_timeout: 60s
memory_mb: 20
memory_limit_mb: 128
cpu_limit: 0.5
mounts: [{ host: '${DATA_DIR}/svcbin', container: /svc, read_only: true }]
restart: { policy: on_failure, max_retries: 2, backoff: "50ms..100ms" }
`, img)
	m, err := ParseManifest([]byte(src), "", r.envr)
	if err != nil {
		t.Fatal(err)
	}
	mgr, err := New([]*Manifest{m}, Options{Drivers: map[string]Driver{RuntimeDocker: &DockerDriver{}},
		StopGrace: 2 * time.Second, PollInterval: 50 * time.Millisecond, SampleInterval: 200 * time.Millisecond, ReapInterval: 50 * time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(mgr.Close)
	t.Cleanup(func() { _ = exec.Command("docker", "rm", "-f", ContainerName("dk")).Run() })
	startRun(t, mgr)

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	if _, err := mgr.Acquire(ctx, "dk", "t1", "test", time.Minute); err != nil {
		lines, _ := mgr.Logs("dk", 20)
		t.Fatalf("acquire: %v\n%s", err, strings.Join(lines, "\n"))
	}
	in, _ := mgr.Get("dk")
	t.Logf("docker service ready in %d ms, pid %d", in.LastStartMS, in.PID)
	out, err := exec.Command("docker", "inspect", "--format",
		"{{.HostConfig.NetworkMode}} {{.HostConfig.CapDrop}} {{.HostConfig.SecurityOpt}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.Memory}} {{.HostConfig.NanoCpus}} {{.Config.User}}",
		ContainerName("dk")).Output()
	if err != nil {
		t.Fatal(err)
	}
	want := fmt.Sprintf("none [ALL] [no-new-privileges:true] true %d 500000000 %d:%d", 128<<20, os.Getuid(), os.Getgid())
	if strings.TrimSpace(string(out)) != want {
		t.Fatalf("inspect: %q, want %q", out, want)
	}
	eventually(t, "container stats", func() bool { i, _ := mgr.Get("dk"); return i.MemoryMBUsed > 0 })
	lines, _ := mgr.Logs("dk", 10)
	if !strings.Contains(strings.Join(lines, "\n"), "fake service ready") {
		t.Fatalf("logs: %v", lines)
	}

	// 容器被外部殺掉 → 偵測並重新啟動。
	if err := exec.Command("docker", "kill", ContainerName("dk")).Run(); err != nil {
		t.Fatal(err)
	}
	eventually(t, "restart after kill", func() bool { i, _ := mgr.Get("dk"); return i.Restarts >= 1 && i.State == StateReady })

	// 釋放 lease → 閒置逾時 → 容器被移除。
	mgr.Release("t1")
	deadline := time.Now().Add(30 * time.Second)
	for time.Now().Before(deadline) {
		if exec.Command("docker", "inspect", ContainerName("dk")).Run() != nil {
			waitState(t, mgr, "dk", StateStopped)
			return
		}
		time.Sleep(200 * time.Millisecond)
	}
	t.Fatal("container still exists after idle stop")
}
