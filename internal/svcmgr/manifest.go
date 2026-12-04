// Package svcmgr 實作 service-manager 的核心：service.yaml manifest、驅動介面、
// 服務狀態機、lease（租約）、閒置停止、依賴、重啟退避與記憶體預算（見 PLAN.md §5、Phase 3A）。
package svcmgr

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

// 執行階段（驅動）種類。目前只實作 process；其餘通過驗證但啟動時回報「尚未支援」。
const (
	RuntimeProcess = "process"
	RuntimeDocker  = "docker"
	RuntimeRemote  = "remote"
	RuntimeSystemd = "systemd"
)

// 啟動模式。
const (
	StartAlways   = "always"
	StartOnDemand = "on_demand"
	StartManual   = "manual"
)

// 健康檢查方式：grpc 為 grpc.health.v1；socket 只確認 Unix socket 可連線。
const (
	HealthGRPC   = "grpc"
	HealthSocket = "socket"
)

// 重啟策略。
const (
	RestartOnFailure = "on_failure"
	RestartAlways    = "always"
	RestartNever     = "never"
)

// ManifestFile 是每個服務資料夾內的 manifest 檔名。
const ManifestFile = "service.yaml"

const (
	DefaultIdleTimeout  = 10 * time.Minute
	DefaultStartTimeout = 20 * time.Second
	DefaultMemoryMB     = 64
	DefaultMaxRetries   = 5
	DefaultBackoffMin   = time.Second
	DefaultBackoffMax   = 60 * time.Second
	maxManifestBytes    = 64 << 10
)

var (
	idRe    = regexp.MustCompile(`^[a-z][a-z0-9-]{0,62}$`)
	appIDRe = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,62}$`)
	envRe   = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,127}$`)
	digest  = regexp.MustCompile(`@sha256:[0-9a-f]{64}$`)
	unitRe  = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9:_.@-]{0,200}\.service$`)
	// docker 的 user：數字 uid[:gid] 或名稱；root 一律拒絕（另行檢查）。
	dockerUserRe = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_.-]{0,31}(:[A-Za-z0-9_][A-Za-z0-9_.-]{0,31})?$`)
)

// RestartPolicy 是 restart 區塊。
type RestartPolicy struct {
	Policy     string `yaml:"policy"`
	MaxRetries *int   `yaml:"max_retries"`
	Backoff    string `yaml:"backoff"` // "<最小>..<最大>"，例如 "1s..60s"
}

// Mount 是 docker 驅動的掛載；Host 必須位於 ${DATA_DIR} 之下。
type Mount struct {
	Host      string `yaml:"host"`
	Container string `yaml:"container"`
	ReadOnly  bool   `yaml:"read_only"`
}

// Manifest 對應 service.yaml。欄位以 JSON Schema（services/service.schema.json）同步描述。
type Manifest struct {
	ID            string            `yaml:"id"`
	DisplayName   string            `yaml:"display_name"`
	Runtime       string            `yaml:"runtime"`
	Exec          string            `yaml:"exec"`
	Args          []string          `yaml:"args"`
	PassConfig    bool              `yaml:"pass_config"` // 為 true 時，以 manager 自己的 -config 路徑啟動服務
	Env           map[string]string `yaml:"env"`
	User          string            `yaml:"user"`
	Socket        string            `yaml:"socket"`
	StartMode     string            `yaml:"start_mode"`
	IdleTimeout   Duration          `yaml:"idle_timeout"`
	StartTimeout  Duration          `yaml:"start_timeout"`
	Health        string            `yaml:"health"`
	MemoryMB      int               `yaml:"memory_mb"`
	MemoryLimitMB int               `yaml:"memory_limit_mb"`
	CPULimit      float64           `yaml:"cpu_limit"`
	DependsOn     []string          `yaml:"depends_on"`
	UsedByApps    []string          `yaml:"used_by_apps"`
	Restart       RestartPolicy     `yaml:"restart"`

	// docker／remote 驅動欄位。
	Image   string  `yaml:"image"`
	Network string  `yaml:"network"`
	Mounts  []Mount `yaml:"mounts"`
	URL     string  `yaml:"url"`

	// 以下欄位存在只是為了「明確拒絕」：設定即為驗證錯誤。
	Privileged *bool    `yaml:"privileged"`
	CapAdd     []string `yaml:"cap_add"`

	// Dir 是 manifest 所在資料夾（載入時填入，非 YAML 欄位）。
	Dir string `yaml:"-"`
	// 解析後的重啟設定（Validate 填入）。
	BackoffMin time.Duration `yaml:"-"`
	BackoffMax time.Duration `yaml:"-"`
	MaxRetries int           `yaml:"-"`
}

// Duration 是可從 YAML 字串（"10m"）解析的 time.Duration。
type Duration time.Duration

// UnmarshalYAML 實作 yaml.Unmarshaler。
func (d *Duration) UnmarshalYAML(n *yaml.Node) error {
	var s string
	if err := n.Decode(&s); err != nil {
		return err
	}
	v, err := time.ParseDuration(s)
	if err != nil {
		return fmt.Errorf("invalid duration %q", s)
	}
	*d = Duration(v)
	return nil
}

// D 轉回 time.Duration。
func (d Duration) D() time.Duration { return time.Duration(d) }

// Env 是展開 manifest 變數與做路徑檢查所需的環境。
type Env struct {
	BinDir    string // 受信的可執行檔目錄；process 的 exec 必須在其下
	SocketDir string // 所有服務 socket 必須在其下
	DataDir   string // docker 掛載的 host 路徑必須在其下
}

func (e Env) expand(s string) (string, error) {
	vars := map[string]string{"BIN_DIR": e.BinDir, "SOCKET_DIR": e.SocketDir, "DATA_DIR": e.DataDir}
	var bad []string
	out := os.Expand(s, func(k string) string {
		v, ok := vars[k]
		if !ok || v == "" {
			bad = append(bad, k)
		}
		return v
	})
	if len(bad) > 0 {
		return "", fmt.Errorf("unknown or empty variable ${%s}", strings.Join(bad, "}, ${"))
	}
	return out, nil
}

// ParseManifest 解析並驗證單一 manifest。dirName 非空時，id 必須與資料夾名稱相同。
func ParseManifest(data []byte, dirName string, env Env) (*Manifest, error) {
	if len(data) > maxManifestBytes {
		return nil, errors.New("manifest too large")
	}
	var m Manifest
	dec := yaml.NewDecoder(bytes.NewReader(data))
	dec.KnownFields(true)
	if err := dec.Decode(&m); err != nil {
		if errors.Is(err, io.EOF) {
			return nil, errors.New("manifest is empty")
		}
		return nil, fmt.Errorf("parse: %w", err)
	}
	if dirName != "" && m.ID != dirName {
		return nil, fmt.Errorf("id %q must match its directory name %q", m.ID, dirName)
	}
	if err := m.Validate(env); err != nil {
		return nil, err
	}
	return &m, nil
}

// Validate 套用預設值、展開變數並檢查所有規則；不合格的 manifest 一律拒絕。
func (m *Manifest) Validate(env Env) error {
	var errs []error
	add := func(format string, a ...any) { errs = append(errs, fmt.Errorf(format, a...)) }

	if !idRe.MatchString(m.ID) {
		add("id must match %s", idRe)
	}
	if m.DisplayName == "" {
		m.DisplayName = m.ID
	}
	if len(m.DisplayName) > 128 {
		add("display_name too long")
	}
	if m.Privileged != nil && *m.Privileged {
		add("privileged services are not allowed")
	}
	if len(m.CapAdd) > 0 {
		add("cap_add is not allowed")
	}
	if m.StartMode == "" {
		m.StartMode = StartOnDemand
	}
	switch m.StartMode {
	case StartAlways, StartOnDemand, StartManual:
	default:
		add("start_mode must be always, on_demand or manual")
	}
	if m.IdleTimeout == 0 {
		m.IdleTimeout = Duration(DefaultIdleTimeout)
	}
	if m.StartTimeout == 0 {
		m.StartTimeout = Duration(DefaultStartTimeout)
	}
	if m.IdleTimeout < 0 || m.StartTimeout < 0 {
		add("idle_timeout and start_timeout must be positive")
	}
	if m.Health == "" {
		m.Health = HealthGRPC
	}
	if m.Health != HealthGRPC && m.Health != HealthSocket {
		add("health must be grpc or socket")
	}
	if m.MemoryMB == 0 {
		m.MemoryMB = DefaultMemoryMB
	}
	if m.MemoryMB < 0 || m.MemoryLimitMB < 0 || m.CPULimit < 0 {
		add("memory_mb, memory_limit_mb and cpu_limit must not be negative")
	}
	if m.MemoryLimitMB != 0 && m.MemoryLimitMB < m.MemoryMB {
		add("memory_limit_mb must not be smaller than memory_mb")
	}

	seen := map[string]bool{}
	for _, d := range m.DependsOn {
		switch {
		case !idRe.MatchString(d):
			add("depends_on: invalid service id %q", d)
		case d == m.ID:
			add("depends_on: a service cannot depend on itself")
		case seen[d]:
			add("depends_on: duplicate %q", d)
		}
		seen[d] = true
	}
	for _, a := range m.UsedByApps {
		if !appIDRe.MatchString(a) {
			add("used_by_apps: invalid app id %q", a)
		}
	}
	for k := range m.Env {
		if !envRe.MatchString(k) || strings.HasPrefix(k, "LD_") || k == "PATH" {
			add("env: variable %q is not allowed", k)
		}
	}
	if err := m.validateRestart(); err != nil {
		errs = append(errs, err)
	}

	switch m.Runtime {
	case RuntimeProcess:
		errs = append(errs, m.validateProcess(env)...)
	case RuntimeDocker:
		errs = append(errs, m.validateDocker(env)...)
	case RuntimeRemote:
		errs = append(errs, m.validateRemote()...)
	case RuntimeSystemd:
		if !unitRe.MatchString(m.Exec) {
			add("systemd: exec must be a unit name such as webos-eda.service")
		}
		if m.Image != "" || m.URL != "" || len(m.Mounts) > 0 || m.Network != "" || len(m.Args) > 0 {
			add("systemd: image, url, network, mounts and args are not allowed")
		}
	default:
		add("runtime must be process, docker, remote or systemd")
	}

	if m.Runtime != RuntimeRemote {
		if err := m.validateSocket(env); err != nil {
			errs = append(errs, err)
		} else if m.Runtime == RuntimeDocker && filepath.Dir(m.Socket) != filepath.Join(env.SocketDir, m.ID) {
			// 容器只掛載自己專屬的子目錄，看不到 Gateway、service-manager 與其他服務的 socket。
			add("docker: socket must be inside its own directory ${SOCKET_DIR}/%s/", m.ID)
		}
	}
	return errors.Join(errs...)
}

func (m *Manifest) validateRestart() error {
	if m.Restart.Policy == "" {
		m.Restart.Policy = RestartOnFailure
	}
	switch m.Restart.Policy {
	case RestartOnFailure, RestartAlways, RestartNever:
	default:
		return errors.New("restart.policy must be on_failure, always or never")
	}
	m.MaxRetries = DefaultMaxRetries
	if m.Restart.MaxRetries != nil {
		if *m.Restart.MaxRetries < 0 {
			return errors.New("restart.max_retries must not be negative")
		}
		m.MaxRetries = *m.Restart.MaxRetries
	}
	m.BackoffMin, m.BackoffMax = DefaultBackoffMin, DefaultBackoffMax
	if m.Restart.Backoff != "" {
		lo, hi, ok := strings.Cut(m.Restart.Backoff, "..")
		if !ok {
			return errors.New(`restart.backoff must look like "1s..60s"`)
		}
		var err1, err2 error
		m.BackoffMin, err1 = time.ParseDuration(lo)
		m.BackoffMax, err2 = time.ParseDuration(hi)
		if err1 != nil || err2 != nil || m.BackoffMin <= 0 || m.BackoffMax < m.BackoffMin {
			return errors.New(`restart.backoff must look like "1s..60s" with min <= max`)
		}
	}
	return nil
}

// within 回報 p 是否在 root 之下（或等於 root）。兩者都必須是乾淨的絕對路徑。
func within(root, p string) bool {
	if root == "" {
		return false
	}
	rel, err := filepath.Rel(root, p)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// cleanAbs 展開變數後回傳乾淨的絕對路徑；含 ".." 片段、相對路徑或 NUL 一律拒絕。
func (e Env) cleanAbs(field, raw string) (string, error) {
	if raw == "" {
		return "", fmt.Errorf("%s is required", field)
	}
	s, err := e.expand(raw)
	if err != nil {
		return "", fmt.Errorf("%s: %w", field, err)
	}
	if strings.ContainsRune(s, 0) || !filepath.IsAbs(s) {
		return "", fmt.Errorf("%s must be an absolute path", field)
	}
	for _, part := range strings.Split(s, string(filepath.Separator)) {
		if part == ".." {
			return "", fmt.Errorf("%s must not contain '..'", field)
		}
	}
	return filepath.Clean(s), nil
}

func (m *Manifest) validateProcess(env Env) []error {
	var errs []error
	p, err := env.cleanAbs("exec", m.Exec)
	if err != nil {
		errs = append(errs, err)
	} else if !within(env.BinDir, p) || p == env.BinDir {
		errs = append(errs, errors.New("exec must be inside the trusted bin directory"))
	} else {
		m.Exec = p
	}
	for i, a := range m.Args {
		s, err := env.expand(a)
		if err != nil {
			errs = append(errs, fmt.Errorf("args[%d]: %w", i, err))
			continue
		}
		if strings.ContainsRune(s, 0) {
			errs = append(errs, fmt.Errorf("args[%d]: invalid character", i))
		}
		m.Args[i] = s
	}
	if m.Image != "" || m.URL != "" || len(m.Mounts) > 0 || m.Network != "" {
		errs = append(errs, errors.New("process: image, url, network and mounts are not allowed"))
	}
	return errs
}

func (m *Manifest) validateDocker(env Env) []error {
	var errs []error
	if m.Image == "" || !digest.MatchString(m.Image) {
		errs = append(errs, errors.New("docker: image must be pinned by digest (name@sha256:...)"))
	}
	switch m.Network {
	case "", "none":
		m.Network = "none"
	case "host":
		errs = append(errs, errors.New("docker: host network is not allowed"))
	default:
		errs = append(errs, errors.New("docker: network must be none"))
	}
	for i := range m.Mounts {
		mt := &m.Mounts[i]
		host, err := env.cleanAbs(fmt.Sprintf("mounts[%d].host", i), mt.Host)
		if err != nil {
			errs = append(errs, err)
			continue
		}
		if !within(env.DataDir, host) {
			errs = append(errs, fmt.Errorf("mounts[%d].host must be inside the data directory", i))
			continue
		}
		if !filepath.IsAbs(mt.Container) || strings.Contains(mt.Container, "..") {
			errs = append(errs, fmt.Errorf("mounts[%d].container must be an absolute path", i))
			continue
		}
		mt.Host = host
	}
	if m.Exec != "" || m.URL != "" {
		errs = append(errs, errors.New("docker: use image, not exec or url"))
	}
	for i, a := range m.Args {
		if strings.ContainsRune(a, 0) {
			errs = append(errs, fmt.Errorf("args[%d]: invalid character", i))
		}
	}
	if m.User != "" {
		name, group, _ := strings.Cut(m.User, ":")
		if !dockerUserRe.MatchString(m.User) || name == "0" || name == "root" || group == "0" || group == "root" {
			errs = append(errs, errors.New("docker: user must be a non-root user (name or uid[:gid])"))
		}
	}
	return errs
}

// validateRemote 檢查 remote 服務的 url，並把 Socket 設為連線位址：unix:// 為絕對路徑，
// 其餘保留 URL（https://host:port，或只限本機的 http://127.0.0.1:port、http://[::1]:port）。
func (m *Manifest) validateRemote() []error {
	var errs []error
	add := func(format string, a ...any) { errs = append(errs, fmt.Errorf(format, a...)) }
	if m.Exec != "" || m.Image != "" || len(m.Mounts) > 0 || m.Network != "" || len(m.Args) > 0 {
		add("remote: exec, image, args, network and mounts are not allowed")
	}
	if m.Socket != "" {
		add("remote: use url, not socket")
	}
	u, err := url.Parse(m.URL)
	if err != nil || m.URL == "" || strings.ContainsAny(m.URL, " \t\n") {
		add("remote: url must be unix://, http://127.0.0.1:<port> or https://")
		return errs
	}
	if u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		add("remote: url must not contain credentials, query or fragment")
	}
	switch u.Scheme {
	case "unix":
		p := u.Path
		if u.Host != "" || !filepath.IsAbs(p) || strings.Contains(p, "..") || !strings.HasSuffix(p, ".sock") {
			add("remote: unix url must be unix:///absolute/path.sock")
		}
		m.Socket = filepath.Clean(p)
	case "http":
		host := u.Hostname()
		if (host != "127.0.0.1" && host != "::1") || u.Port() == "" || (u.Path != "" && u.Path != "/") {
			add("remote: http is only allowed for http://127.0.0.1:<port> or http://[::1]:<port>")
		}
		m.Socket = "http://" + u.Host
	case "https":
		if u.Hostname() == "" || (u.Path != "" && u.Path != "/") {
			add("remote: https url must be https://host[:port]")
		}
		host := u.Host
		if u.Port() == "" {
			host += ":443"
		}
		m.Socket = "https://" + host
	default:
		add("remote: url must be unix://, http://127.0.0.1:<port> or https://")
	}
	if m.Health == HealthSocket && u.Scheme != "unix" {
		add("remote: health socket is only valid for unix urls")
	}
	return errs
}

func (m *Manifest) validateSocket(env Env) error {
	p, err := env.cleanAbs("socket", m.Socket)
	if err != nil {
		return err
	}
	if !within(env.SocketDir, p) || p == env.SocketDir {
		return errors.New("socket must be inside the socket directory")
	}
	if !strings.HasSuffix(p, ".sock") {
		return errors.New("socket must end with .sock")
	}
	m.Socket = p
	return nil
}

// LoadDir 載入 dir 底下每個 <id>/service.yaml。不接受符號連結（資料夾或檔案）。
// 任何一個 manifest 不合格都會讓整體失敗，並列出所有錯誤。回傳依 id 排序。
func LoadDir(dir string, env Env) ([]*Manifest, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, fmt.Errorf("read services dir: %w", err)
	}
	var (
		out  []*Manifest
		errs []error
	)
	for _, e := range entries {
		name := e.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		sub := filepath.Join(dir, name)
		fi, err := os.Lstat(sub)
		if err != nil {
			errs = append(errs, err)
			continue
		}
		if fi.Mode()&os.ModeSymlink != 0 {
			errs = append(errs, fmt.Errorf("%s: symbolic links are not allowed", name))
			continue
		}
		if !fi.IsDir() {
			continue // 例如 service.schema.json
		}
		file := filepath.Join(sub, ManifestFile)
		ffi, err := os.Lstat(file)
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", name, err))
			continue
		}
		if !ffi.Mode().IsRegular() {
			errs = append(errs, fmt.Errorf("%s: %s must be a regular file", name, ManifestFile))
			continue
		}
		data, err := os.ReadFile(file)
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", name, err))
			continue
		}
		m, err := ParseManifest(data, name, env)
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", name, err))
			continue
		}
		m.Dir = sub
		out = append(out, m)
	}
	if len(errs) > 0 {
		return nil, errors.Join(errs...)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	if err := ValidateSet(out); err != nil {
		return nil, err
	}
	return out, nil
}

// ValidateSet 檢查整組 manifest：id 與 socket 不重複、依賴存在且沒有循環。
func ValidateSet(ms []*Manifest) error {
	byID := make(map[string]*Manifest, len(ms))
	sockets := map[string]string{}
	var errs []error
	for _, m := range ms {
		if byID[m.ID] != nil {
			errs = append(errs, fmt.Errorf("duplicate service id %q", m.ID))
		}
		byID[m.ID] = m
		if m.Socket != "" {
			if other, ok := sockets[m.Socket]; ok {
				errs = append(errs, fmt.Errorf("services %q and %q share one socket", other, m.ID))
			}
			sockets[m.Socket] = m.ID
		}
	}
	for _, m := range ms {
		for _, d := range m.DependsOn {
			if byID[d] == nil {
				errs = append(errs, fmt.Errorf("%s: depends on unknown service %q", m.ID, d))
			}
		}
	}
	if len(errs) > 0 {
		return errors.Join(errs...)
	}
	_, err := TopoOrder(ms)
	return err
}

// TopoOrder 依「依賴先、被依賴者後」排序；偵測到循環時回傳含路徑的錯誤。
func TopoOrder(ms []*Manifest) ([]*Manifest, error) {
	byID := make(map[string]*Manifest, len(ms))
	ids := make([]string, 0, len(ms))
	for _, m := range ms {
		byID[m.ID] = m
		ids = append(ids, m.ID)
	}
	sort.Strings(ids)
	const (
		visiting = 1
		done     = 2
	)
	mark := map[string]int{}
	var (
		order []*Manifest
		stack []string
		visit func(id string) error
	)
	visit = func(id string) error {
		switch mark[id] {
		case done:
			return nil
		case visiting:
			i := 0
			for i < len(stack) && stack[i] != id {
				i++
			}
			return fmt.Errorf("dependency cycle: %s", strings.Join(append(append([]string{}, stack[i:]...), id), " -> "))
		}
		mark[id] = visiting
		stack = append(stack, id)
		if m := byID[id]; m != nil {
			deps := append([]string(nil), m.DependsOn...)
			sort.Strings(deps)
			for _, d := range deps {
				if err := visit(d); err != nil {
					return err
				}
			}
		}
		stack = stack[:len(stack)-1]
		mark[id] = done
		if m := byID[id]; m != nil {
			order = append(order, m)
		}
		return nil
	}
	for _, id := range ids {
		if err := visit(id); err != nil {
			return nil, err
		}
	}
	return order, nil
}

// CheckTrustedDir 確認 manifest 目錄可信：解析符號連結後不在、也不包含任何 VFS volume，
// 擁有者是 root 或目前使用者，且其他人不可寫（root 擁有時群組也不可寫）。
func CheckTrustedDir(dir string, volumeRoots []string) error {
	real, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return err
	}
	real, err = filepath.Abs(real)
	if err != nil {
		return err
	}
	for _, r := range volumeRoots {
		rr, err := filepath.EvalSymlinks(r)
		if err != nil {
			rr = filepath.Clean(r) // volume 目錄可能尚未建立
		}
		if within(rr, real) || within(real, rr) {
			return fmt.Errorf("manifest directory overlaps VFS volume %s", r)
		}
	}
	return checkOwnerAndMode(real)
}

func checkOwnerAndMode(dir string) error {
	fi, err := os.Stat(dir)
	if err != nil {
		return err
	}
	if !fi.IsDir() {
		return fmt.Errorf("%s is not a directory", dir)
	}
	uid, ok := ownerUID(fi)
	if ok && uid != 0 && uid != os.Getuid() {
		return fmt.Errorf("manifest directory %s must be owned by root or the current user", dir)
	}
	mode := fi.Mode().Perm()
	if mode&0o002 != 0 {
		return fmt.Errorf("manifest directory %s must not be world-writable", dir)
	}
	if ok && uid == 0 && mode&0o020 != 0 {
		return fmt.Errorf("manifest directory %s must not be group-writable", dir)
	}
	return nil
}
