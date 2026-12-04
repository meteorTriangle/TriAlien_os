package svcmgr

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"
)

var testEnv = Env{BinDir: "/opt/webos/bin", SocketDir: "/run/webos", DataDir: "/srv/webos"}

const goodManifest = `
id: eda-service
display_name: EDA 服務
runtime: process
exec: ${BIN_DIR}/eda-service
socket: ${SOCKET_DIR}/eda.sock
start_mode: on_demand
idle_timeout: 10m
memory_mb: 120
memory_limit_mb: 256
depends_on: [fs-service]
used_by_apps: [kicad-viewer]
restart: { policy: on_failure, max_retries: 3, backoff: "100ms..2s" }
`

func TestParseManifestDefaultsAndExpansion(t *testing.T) {
	m, err := ParseManifest([]byte(goodManifest), "eda-service", testEnv)
	if err != nil {
		t.Fatal(err)
	}
	if m.Exec != "/opt/webos/bin/eda-service" || m.Socket != "/run/webos/eda.sock" {
		t.Fatalf("expansion: %q %q", m.Exec, m.Socket)
	}
	if m.StartTimeout.D() != DefaultStartTimeout || m.Health != HealthGRPC || m.MaxRetries != 3 {
		t.Fatalf("defaults: %+v", m)
	}
	if m.BackoffMin.String() != "100ms" || m.BackoffMax.String() != "2s" {
		t.Fatalf("backoff %v..%v", m.BackoffMin, m.BackoffMax)
	}
	m2, err := ParseManifest([]byte("id: x\nruntime: process\nexec: ${BIN_DIR}/x\nsocket: ${SOCKET_DIR}/x.sock\n"), "", testEnv)
	if err != nil {
		t.Fatal(err)
	}
	if m2.StartMode != StartOnDemand || m2.IdleTimeout.D() != DefaultIdleTimeout || m2.MemoryMB != DefaultMemoryMB || m2.DisplayName != "x" {
		t.Fatalf("defaults: %+v", m2)
	}
}

func TestParseManifestRejectsMalicious(t *testing.T) {
	base := "id: evil\nruntime: process\nexec: ${BIN_DIR}/evil\nsocket: ${SOCKET_DIR}/evil.sock\n"
	dockerBase := "id: evil\nruntime: docker\nsocket: ${SOCKET_DIR}/evil/evil.sock\nimage: img@sha256:" + strings.Repeat("a", 64) + "\n"
	cases := map[string]string{
		"privileged":             base + "privileged: true\n",
		"cap_add":                base + "cap_add: [SYS_ADMIN]\n",
		"unknown field":          base + "volumes: [/:/host]\n",
		"exec outside bin":       "id: evil\nruntime: process\nexec: /bin/sh\nsocket: ${SOCKET_DIR}/evil.sock\n",
		"exec traversal":         "id: evil\nruntime: process\nexec: ${BIN_DIR}/../../bin/sh\nsocket: ${SOCKET_DIR}/evil.sock\n",
		"exec relative":          "id: evil\nruntime: process\nexec: bin/evil\nsocket: ${SOCKET_DIR}/evil.sock\n",
		"exec is bin dir":        "id: evil\nruntime: process\nexec: ${BIN_DIR}\nsocket: ${SOCKET_DIR}/evil.sock\n",
		"unknown variable":       "id: evil\nruntime: process\nexec: ${HOME}/evil\nsocket: ${SOCKET_DIR}/evil.sock\n",
		"socket outside":         "id: evil\nruntime: process\nexec: ${BIN_DIR}/evil\nsocket: /tmp/evil.sock\n",
		"socket traversal":       "id: evil\nruntime: process\nexec: ${BIN_DIR}/evil\nsocket: ${SOCKET_DIR}/../evil.sock\n",
		"socket wrong suffix":    "id: evil\nruntime: process\nexec: ${BIN_DIR}/evil\nsocket: ${SOCKET_DIR}/evil\n",
		"bad id":                 strings.Replace(base, "id: evil", "id: ../evil", 1),
		"uppercase id":           strings.Replace(base, "id: evil", "id: Evil", 1),
		"bad runtime":            strings.Replace(base, "runtime: process", "runtime: lxc", 1),
		"bad start_mode":         base + "start_mode: sometimes\n",
		"bad health":             base + "health: http\n",
		"self dependency":        base + "depends_on: [evil]\n",
		"env LD_PRELOAD":         base + "env: { LD_PRELOAD: /tmp/x.so }\n",
		"env PATH":               base + "env: { PATH: /tmp }\n",
		"limit below estimate":   base + "memory_mb: 100\nmemory_limit_mb: 50\n",
		"bad backoff":            base + "restart: { backoff: fast }\n",
		"process with image":     base + "image: x\n",
		"docker host network":    dockerBase + "network: host\n",
		"docker unpinned image":  "id: evil\nruntime: docker\nsocket: ${SOCKET_DIR}/evil.sock\nimage: alpine:latest\n",
		"docker mount escape":    dockerBase + "mounts: [{ host: /etc, container: /etc }]\n",
		"docker mount traversal": dockerBase + "mounts: [{ host: '${DATA_DIR}/../etc', container: /x }]\n",
		"docker mount relative":  dockerBase + "mounts: [{ host: data, container: /x }]\n",
		"docker with exec":       dockerBase + "exec: ${BIN_DIR}/evil\n",
		"remote bad url":         "id: evil\nruntime: remote\nurl: file:///etc/passwd\n",
		"remote loopback prefix": "id: evil\nruntime: remote\nurl: http://127.0.0.1.evil.com:80\n",
		"remote http elsewhere":  "id: evil\nruntime: remote\nurl: http://10.0.0.5:8080\n",
		"remote http no port":    "id: evil\nruntime: remote\nurl: http://127.0.0.1\n",
		"remote credentials":     "id: evil\nruntime: remote\nurl: https://user:pw@example.com\n",
		"remote unix relative":   "id: evil\nruntime: remote\nurl: unix://run/evil.sock\n",
		"remote with socket":     "id: evil\nruntime: remote\nurl: https://example.com\nsocket: ${SOCKET_DIR}/evil.sock\n",
		"remote with exec":       "id: evil\nruntime: remote\nurl: https://example.com\nexec: ${BIN_DIR}/evil\n",
		"remote tcp socket hc":   "id: evil\nruntime: remote\nurl: https://example.com\nhealth: socket\n",
		"docker shared sock dir": "id: evil\nruntime: docker\nsocket: ${SOCKET_DIR}/evil.sock\nimage: img@sha256:" + strings.Repeat("a", 64) + "\n",
		"docker other sock dir":  "id: evil\nruntime: docker\nsocket: ${SOCKET_DIR}/fs-service/evil.sock\nimage: img@sha256:" + strings.Repeat("a", 64) + "\n",
		"docker root user":       dockerBase + "user: root\n",
		"docker uid 0":           dockerBase + "user: '0:1000'\n",
		"docker gid 0":           dockerBase + "user: '1000:0'\n",
		"systemd unit option":    "id: evil\nruntime: systemd\nexec: '--global evil.service'\nsocket: ${SOCKET_DIR}/evil.sock\n",
		"systemd not a service":  "id: evil\nruntime: systemd\nexec: evil.socket\nsocket: ${SOCKET_DIR}/evil.sock\n",
		"systemd with path":      "id: evil\nruntime: systemd\nexec: /etc/systemd/evil.service\nsocket: ${SOCKET_DIR}/evil.sock\n",
		"empty manifest":         "",
		"unknown restart field":  base + "restart: { policy: on_failure, retries: 3 }\n",
	}
	for name, src := range cases {
		t.Run(name, func(t *testing.T) {
			if m, err := ParseManifest([]byte(src), "", testEnv); err == nil {
				t.Fatalf("accepted malicious manifest: %+v", m)
			}
		})
	}
	if _, err := ParseManifest([]byte(base), "other", testEnv); err == nil {
		t.Fatal("id must match directory name")
	}
}

func TestParseManifestAcceptsValidDocker(t *testing.T) {
	src := "id: freerouting\nruntime: docker\nsocket: ${SOCKET_DIR}/freerouting/fr.sock\nuser: '1000:1000'\nimage: freerouting@sha256:" + strings.Repeat("b", 64) +
		"\nmounts: [{ host: '${DATA_DIR}/jobs', container: /work, read_only: true }]\n"
	m, err := ParseManifest([]byte(src), "freerouting", testEnv)
	if err != nil {
		t.Fatal(err)
	}
	if m.Network != "none" || m.Mounts[0].Host != "/srv/webos/jobs" {
		t.Fatalf("%+v", m)
	}
}

func TestParseManifestRemoteAndSystemd(t *testing.T) {
	for url, want := range map[string]string{
		"unix:///run/ext/eda.sock": "/run/ext/eda.sock",
		"http://127.0.0.1:9000":    "http://127.0.0.1:9000",
		"http://[::1]:9000/":       "http://[::1]:9000",
		"https://eda.example.com":  "https://eda.example.com:443",
		"https://10.1.2.3:8443":    "https://10.1.2.3:8443",
	} {
		m, err := ParseManifest([]byte("id: ext\nruntime: remote\nurl: "+url+"\n"), "", testEnv)
		if err != nil {
			t.Fatalf("%s: %v", url, err)
		}
		if m.Socket != want {
			t.Fatalf("%s: socket %q, want %q", url, m.Socket, want)
		}
	}
	m, err := ParseManifest([]byte("id: eda\nruntime: systemd\nexec: webos-eda@main.service\nsocket: ${SOCKET_DIR}/eda.sock\nmemory_limit_mb: 256\ncpu_limit: 1.5\n"), "", testEnv)
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(limitProps(m), " "); got != "MemoryMax=256M MemorySwapMax=0 CPUQuota=150%" {
		t.Fatalf("limit props: %s", got)
	}
}

func mf(id string, deps ...string) *Manifest {
	return &Manifest{ID: id, DependsOn: deps, Socket: "/run/webos/" + id + ".sock"}
}

func TestValidateSetDependencies(t *testing.T) {
	if err := ValidateSet([]*Manifest{mf("a", "b"), mf("b", "c"), mf("c")}); err != nil {
		t.Fatal(err)
	}
	err := ValidateSet([]*Manifest{mf("a", "b"), mf("b", "c"), mf("c", "a")})
	if err == nil || !strings.Contains(err.Error(), "cycle") {
		t.Fatalf("want cycle error, got %v", err)
	}
	if err := ValidateSet([]*Manifest{mf("a", "ghost")}); err == nil || !strings.Contains(err.Error(), "unknown service") {
		t.Fatalf("want unknown dependency error, got %v", err)
	}
	dup := mf("b")
	dup.Socket = "/run/webos/a.sock"
	if err := ValidateSet([]*Manifest{mf("a"), dup}); err == nil || !strings.Contains(err.Error(), "share one socket") {
		t.Fatalf("want shared socket error, got %v", err)
	}
	if err := ValidateSet([]*Manifest{mf("a"), mf("a")}); err == nil {
		t.Fatal("duplicate ids must fail")
	}
}

func TestTopoOrder(t *testing.T) {
	order, err := TopoOrder([]*Manifest{mf("app", "eda", "fs"), mf("eda", "fs"), mf("fs")})
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, m := range order {
		ids = append(ids, m.ID)
	}
	if strings.Join(ids, ",") != "fs,eda,app" {
		t.Fatalf("order %v", ids)
	}
}

func writeManifest(t *testing.T, dir, id, body string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Join(dir, id), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, id, ManifestFile), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestLoadDir(t *testing.T) {
	dir := t.TempDir()
	writeManifest(t, dir, "eda-service", goodManifest)
	writeManifest(t, dir, "fs-service", "id: fs-service\nruntime: process\nexec: ${BIN_DIR}/fs-service\nsocket: ${SOCKET_DIR}/fs.sock\nstart_mode: always\n")
	if err := os.WriteFile(filepath.Join(dir, "service.schema.json"), []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	ms, err := LoadDir(dir, testEnv)
	if err != nil {
		t.Fatal(err)
	}
	if len(ms) != 2 || ms[0].ID != "eda-service" || ms[0].Dir != filepath.Join(dir, "eda-service") {
		t.Fatalf("%+v", ms)
	}

	// 符號連結資料夾一律拒絕。
	if err := os.Symlink(filepath.Join(dir, "fs-service"), filepath.Join(dir, "link-service")); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadDir(dir, testEnv); err == nil || !strings.Contains(err.Error(), "symbolic") {
		t.Fatalf("want symlink error, got %v", err)
	}
	os.Remove(filepath.Join(dir, "link-service"))

	// 資料夾名稱與 id 不符。
	writeManifest(t, dir, "wrong-name", goodManifest)
	if _, err := LoadDir(dir, testEnv); err == nil {
		t.Fatal("id/dir mismatch must fail")
	}
}

func TestLoadDirRejectsSymlinkedManifestFile(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "x"), 0o755); err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(t.TempDir(), "real.yaml")
	if err := os.WriteFile(target, []byte(goodManifest), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, filepath.Join(dir, "x", ManifestFile)); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadDir(dir, testEnv); err == nil {
		t.Fatal("symlinked service.yaml must be rejected")
	}
}

func TestCheckTrustedDir(t *testing.T) {
	root := t.TempDir()
	services := filepath.Join(root, "services")
	volume := filepath.Join(root, "volume")
	for _, d := range []string{services, volume} {
		if err := os.Mkdir(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := CheckTrustedDir(services, []string{volume}); err != nil {
		t.Fatalf("trusted dir rejected: %v", err)
	}
	// 在 volume 之內（使用者可寫）必須拒絕。
	inside := filepath.Join(volume, "services")
	if err := os.Mkdir(inside, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := CheckTrustedDir(inside, []string{volume}); err == nil {
		t.Fatal("manifest dir inside a VFS volume must be rejected")
	}
	// 包含 volume 也不行。
	if err := CheckTrustedDir(root, []string{volume}); err == nil {
		t.Fatal("manifest dir containing a VFS volume must be rejected")
	}
	// 經符號連結繞進 volume。
	link := filepath.Join(root, "link")
	if err := os.Symlink(inside, link); err != nil {
		t.Fatal(err)
	}
	if err := CheckTrustedDir(link, []string{volume}); err == nil {
		t.Fatal("symlink into a VFS volume must be rejected")
	}
	// 其他人可寫。
	open := filepath.Join(root, "open")
	if err := os.Mkdir(open, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(open, 0o777); err != nil {
		t.Fatal(err)
	}
	if err := CheckTrustedDir(open, nil); err == nil {
		t.Fatal("world-writable manifest dir must be rejected")
	}
}

// TestSchemaMatchesManifest 確保 JSON Schema 與 Go 結構的 YAML 欄位同步。
func TestSchemaMatchesManifest(t *testing.T) {
	data, err := os.ReadFile("../../services/service.schema.json")
	if err != nil {
		t.Fatal(err)
	}
	var schema struct {
		Properties map[string]struct {
			Properties map[string]json.RawMessage `json:"properties"`
		} `json:"properties"`
	}
	if err := json.Unmarshal(data, &schema); err != nil {
		t.Fatal(err)
	}
	var got []string
	for k := range schema.Properties {
		got = append(got, k)
	}
	want := yamlTags(reflect.TypeOf(Manifest{}))
	sort.Strings(got)
	sort.Strings(want)
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("schema properties %v\nmanifest fields %v", got, want)
	}
	var gotRestart []string
	for k := range schema.Properties["restart"].Properties {
		gotRestart = append(gotRestart, k)
	}
	wantRestart := yamlTags(reflect.TypeOf(RestartPolicy{}))
	sort.Strings(gotRestart)
	sort.Strings(wantRestart)
	if !reflect.DeepEqual(gotRestart, wantRestart) {
		t.Fatalf("restart schema %v vs %v", gotRestart, wantRestart)
	}
}

func yamlTags(t reflect.Type) []string {
	var out []string
	for i := 0; i < t.NumField(); i++ {
		tag := t.Field(i).Tag.Get("yaml")
		if tag == "" || tag == "-" {
			continue
		}
		out = append(out, strings.Split(tag, ",")[0])
	}
	return out
}

// TestRepoManifests 驗證專案內附的所有 services/*/service.yaml。
func TestRepoManifests(t *testing.T) {
	ms, err := LoadDir("../../services", testEnv)
	if err != nil {
		t.Fatal(err)
	}
	byID := map[string]*Manifest{}
	for _, m := range ms {
		byID[m.ID] = m
	}
	for _, id := range []string{"fs-service", "job-service", "sys-service", "term-service", "eda-service"} {
		if byID[id] == nil {
			t.Fatalf("missing manifest for %s", id)
		}
	}
	if byID["fs-service"].StartMode != StartAlways || byID["eda-service"].StartMode != StartOnDemand {
		t.Error("unexpected start modes")
	}
	if byID["eda-service"].Health != HealthGRPC || len(byID["eda-service"].UsedByApps) == 0 {
		t.Error("eda-service must use grpc health and declare used_by_apps")
	}
}
