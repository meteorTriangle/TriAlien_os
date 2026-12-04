package common

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

// Config 是所有行程共用的設定。優先序：預設值 < YAML 檔 < 環境變數。
type Config struct {
	// DataDir 存放 SQLite 資料庫與預設 volume；可位於 USB SSD，不假設在系統碟。
	DataDir string `yaml:"data_dir"`
	// SocketDir 存放各服務的 gRPC Unix socket（預設 <data_dir>/run）。
	SocketDir string         `yaml:"socket_dir"`
	Gateway   GatewayConfig  `yaml:"gateway"`
	Log       LogConfig      `yaml:"log"`
	Auth      AuthConfig     `yaml:"auth"`
	Upload    UploadConfig   `yaml:"upload"`
	Volumes   []VolumeConfig `yaml:"volumes"`
	Jobs      JobsConfig     `yaml:"jobs"`
	Sys       SysConfig      `yaml:"sys"`
	Term      TermConfig     `yaml:"term"`
	SvcMgr    SvcMgrConfig   `yaml:"svcmgr"`
	Eda       EdaConfig      `yaml:"eda"`
	Git       GitConfig      `yaml:"git"`
}

// GitConfig 是 git-service 的設定（見 docs/GIT_API.md §6）。
type GitConfig struct {
	// Binary 是 git 可執行檔（名稱或絕對路徑）。
	Binary string `yaml:"binary"`
	// AllowHTTP 允許明文 http:// 遠端（預設只有 https 與 ssh）。
	AllowHTTP bool `yaml:"allow_http"`
	// AllowPrivateHosts 允許 loopback／私有網段的遠端主機（區網 Gitea 等）；預設拒絕以防 SSRF。
	AllowPrivateHosts bool `yaml:"allow_private_hosts"`
	// MaxOutputMB 是單次 git 呼叫收集輸出的上限。
	MaxOutputMB int `yaml:"max_output_mb"`
	// OpTimeout 是本機操作的時間上限；NetworkTimeout 是 clone／fetch／pull／push 的上限。
	OpTimeout      time.Duration    `yaml:"op_timeout"`
	NetworkTimeout time.Duration    `yaml:"network_timeout"`
	Sync           GitSyncConfig    `yaml:"sync"`
	Webhook        GitWebhookConfig `yaml:"webhook"`
}

// GitSyncConfig 是指定 repo 自動同步的設定。
type GitSyncConfig struct {
	MinInterval     time.Duration `yaml:"min_interval"`
	MaxSyncsPerUser int           `yaml:"max_syncs_per_user"`
	Concurrency     int           `yaml:"concurrency"`
}

// GitWebhookConfig 是 webhook 的設定。
type GitWebhookConfig struct {
	RatePerMin int `yaml:"rate_per_min"`
}

type GatewayConfig struct {
	Listen          string        `yaml:"listen"`
	ShutdownTimeout time.Duration `yaml:"shutdown_timeout"`
	// WebDir 是前端建置輸出目錄（靜態檔）；空字串表示不提供前端。
	WebDir string `yaml:"web_dir"`
	// TrustProxy 為 true 時，來自本機（loopback）的請求會採信 CF-Connecting-IP 與 X-Forwarded-Proto（cloudflared 等同機代理）。
	TrustProxy bool `yaml:"trust_proxy"`
	// TrustProxyCIDRs 是額外受信任的代理來源網段（例如同一個 Docker 網路的 Caddy／nginx 容器）；
	// 只在 trust_proxy 為 true 時有效，loopback 一律受信任。接受 CIDR 或單一 IP。
	TrustProxyCIDRs []string `yaml:"trust_proxy_cidrs"`
}

type LogConfig struct {
	Level  string `yaml:"level"`  // debug | info | warn | error
	Format string `yaml:"format"` // json | text
}

type AuthConfig struct {
	SessionTTL   time.Duration `yaml:"session_ttl"`
	CookieSecure bool          `yaml:"cookie_secure"` // 經 HTTPS 反向代理時設為 true
	// 同一帳號或來源 IP 連續失敗 MaxFailures 次後開始指數退避鎖定。
	MaxFailures int           `yaml:"max_failures"`
	LockoutBase time.Duration `yaml:"lockout_base"`
	LockoutMax  time.Duration `yaml:"lockout_max"`
}

type UploadConfig struct {
	MaxBytes       int64    `yaml:"max_bytes"`
	DenyExtensions []string `yaml:"deny_extensions"` // 例如 [".exe", ".bat"]，不分大小寫
}

type JobsConfig struct {
	Concurrency int `yaml:"concurrency"`
	// Retention 是已結束（成功／失敗／取消）任務紀錄的保留期限；0 表示永久保留。
	Retention time.Duration `yaml:"retention"`
}

type SysConfig struct {
	Interval time.Duration `yaml:"interval"`
}

type TermConfig struct {
	Shell       string        `yaml:"shell"`
	IdleTimeout time.Duration `yaml:"idle_timeout"`
}

// SvcMgrConfig 是 service-manager 的設定。
type SvcMgrConfig struct {
	// ServicesDir 存放 <id>/service.yaml；必須是受信目錄（不在任何 VFS volume 內，不可由使用者寫入）。
	ServicesDir string `yaml:"services_dir"`
	// BinDir 是服務可執行檔的受信目錄；process 驅動的 exec 必須位於其下。
	BinDir string `yaml:"bin_dir"`
	// MemoryBudgetMB 是所有受管服務的記憶體預算（MB）；0 表示不限制。
	MemoryBudgetMB int           `yaml:"memory_budget_mb"`
	StopGrace      time.Duration `yaml:"stop_grace"`
	// ResourceLimits 決定 process 服務的 memory_limit_mb／cpu_limit 如何執行：
	// auto（預設；有使用者 systemd 時用 transient scope，否則 RSS 取樣）、scope（必須）、rss。
	ResourceLimits string `yaml:"resource_limits"`
	// DockerSocket 是 docker 驅動使用的 Engine API socket（預設 /var/run/docker.sock）。只有 service-manager 使用。
	DockerSocket string `yaml:"docker_socket"`
}

// EdaConfig 是 eda-service 的設定。
type EdaConfig struct {
	// KicadCLI 是 kicad-cli 的執行命令（可含固定參數，例如 docker 包裝腳本）。
	KicadCLI []string `yaml:"kicad_cli"`
	// ExportTimeout 是單次 kicad-cli 呼叫的時間上限。
	ExportTimeout time.Duration `yaml:"export_timeout"`
	// MaxProjectMB 是匯出時從 VFS 暫存的專案檔案總量上限。
	MaxProjectMB int `yaml:"max_project_mb"`
}

// 環境變數名稱。
const (
	EnvDataDir         = "WEBOS_DATA_DIR"
	EnvSocketDir       = "WEBOS_SOCKET_DIR"
	EnvGatewayListen   = "WEBOS_GATEWAY_LISTEN"
	EnvShutdownTimeout = "WEBOS_GATEWAY_SHUTDOWN_TIMEOUT"
	EnvWebDir          = "WEBOS_WEB_DIR"
	EnvLogLevel        = "WEBOS_LOG_LEVEL"
	EnvLogFormat       = "WEBOS_LOG_FORMAT"
	EnvCookieSecure    = "WEBOS_COOKIE_SECURE"
	EnvTrustProxy      = "WEBOS_GATEWAY_TRUST_PROXY"
	EnvTrustProxyCIDRs = "WEBOS_GATEWAY_TRUST_PROXY_CIDRS"
	EnvServicesDir     = "WEBOS_SERVICES_DIR"
	EnvBinDir          = "WEBOS_BIN_DIR"
)

// DefaultUserGroup 是新使用者的預設群組。
const DefaultUserGroup = "users"

// DefaultConfig 回傳預設設定（volumes 於 Load 時依 DataDir 補上預設值）。
func DefaultConfig() Config {
	return Config{
		DataDir: "./data",
		Gateway: GatewayConfig{
			Listen:          "127.0.0.1:3056",
			ShutdownTimeout: 10 * time.Second,
			WebDir:          "./web/dist",
		},
		Log: LogConfig{Level: "info", Format: "json"},
		Auth: AuthConfig{
			SessionTTL:  24 * time.Hour,
			MaxFailures: 5,
			LockoutBase: time.Second,
			LockoutMax:  15 * time.Minute,
		},
		Upload: UploadConfig{MaxBytes: 8 << 30},
		Jobs:   JobsConfig{Concurrency: 2, Retention: 30 * 24 * time.Hour},
		Sys:    SysConfig{Interval: 2 * time.Second},
		Term:   TermConfig{Shell: "/bin/bash", IdleTimeout: 15 * time.Minute},
		SvcMgr: SvcMgrConfig{ServicesDir: "./services", BinDir: "./bin", MemoryBudgetMB: 1536, StopGrace: 5 * time.Second, ResourceLimits: "auto", DockerSocket: "/var/run/docker.sock"},
		Eda:    EdaConfig{KicadCLI: []string{"kicad-cli"}, ExportTimeout: 10 * time.Minute, MaxProjectMB: 256},
		Git: GitConfig{
			Binary: "git", MaxOutputMB: 64, OpTimeout: 2 * time.Minute, NetworkTimeout: 10 * time.Minute,
			Sync:    GitSyncConfig{MinInterval: 30 * time.Second, MaxSyncsPerUser: 20, Concurrency: 2},
			Webhook: GitWebhookConfig{RatePerMin: 30},
		},
	}
}

// KicadVolume 是 KiCad 官方函式庫的 volume 名稱（kicad-libs 下載到它的根目錄，
// 配置同 KiCad 的 /usr/share/kicad：symbols、footprints、3dmodels、template）。
const KicadVolume = "kicad"

// DefaultVolumes 回傳未設定 volumes 時使用的預設值。
func DefaultVolumes(dataDir string) []VolumeConfig {
	return []VolumeConfig{
		{Name: "user", Root: filepath.Join(dataDir, "home"), PerUser: true},
		{
			Name: "shared", Root: filepath.Join(dataDir, "shared"), Trash: true,
			ReadGroups: []string{DefaultUserGroup}, WriteGroups: []string{DefaultUserGroup},
			AdminGroups: []string{AdminGroup},
		},
		// 唯讀：內容只由 kicad-libs 寫入
		{Name: KicadVolume, Root: filepath.Join(dataDir, KicadVolume), ReadGroups: []string{DefaultUserGroup, AdminGroup}},
	}
}

// LoadConfig 從 path（可為空字串表示不讀檔）與行程環境變數載入設定。
func LoadConfig(path string) (Config, error) {
	return LoadConfigWithEnv(path, os.LookupEnv)
}

// LoadConfigWithEnv 與 LoadConfig 相同，但環境變數查詢函式可替換（供測試使用）。
// 回傳的 DataDir、SocketDir 與 volume 根目錄皆為絕對路徑。
func LoadConfigWithEnv(path string, lookupEnv func(string) (string, bool)) (Config, error) {
	cfg := DefaultConfig()

	if path != "" {
		data, err := os.ReadFile(path)
		if err != nil {
			return Config{}, fmt.Errorf("read config: %w", err)
		}
		dec := yaml.NewDecoder(bytes.NewReader(data))
		dec.KnownFields(true)
		if err := dec.Decode(&cfg); err != nil && !errors.Is(err, io.EOF) {
			return Config{}, fmt.Errorf("parse config: %w", err)
		}
	}

	if err := applyEnv(&cfg, lookupEnv); err != nil {
		return Config{}, err
	}
	if err := cfg.finalize(); err != nil {
		return Config{}, err
	}
	if err := cfg.Validate(); err != nil {
		return Config{}, err
	}
	return cfg, nil
}

func applyEnv(cfg *Config, lookupEnv func(string) (string, bool)) error {
	str := map[string]*string{
		EnvDataDir:       &cfg.DataDir,
		EnvSocketDir:     &cfg.SocketDir,
		EnvGatewayListen: &cfg.Gateway.Listen,
		EnvWebDir:        &cfg.Gateway.WebDir,
		EnvLogLevel:      &cfg.Log.Level,
		EnvLogFormat:     &cfg.Log.Format,
		EnvServicesDir:   &cfg.SvcMgr.ServicesDir,
		EnvBinDir:        &cfg.SvcMgr.BinDir,
	}
	for k, dst := range str {
		if v, ok := lookupEnv(k); ok {
			*dst = v
		}
	}
	if v, ok := lookupEnv(EnvTrustProxyCIDRs); ok {
		cfg.Gateway.TrustProxyCIDRs = nil
		for _, f := range strings.Split(v, ",") {
			if f = strings.TrimSpace(f); f != "" {
				cfg.Gateway.TrustProxyCIDRs = append(cfg.Gateway.TrustProxyCIDRs, f)
			}
		}
	}
	if v, ok := lookupEnv(EnvShutdownTimeout); ok {
		d, err := time.ParseDuration(v)
		if err != nil {
			return fmt.Errorf("%s: %w", EnvShutdownTimeout, err)
		}
		cfg.Gateway.ShutdownTimeout = d
	}
	for name, dst := range map[string]*bool{EnvCookieSecure: &cfg.Auth.CookieSecure, EnvTrustProxy: &cfg.Gateway.TrustProxy} {
		v, ok := lookupEnv(name)
		if !ok {
			continue
		}
		switch strings.ToLower(v) {
		case "1", "true", "yes":
			*dst = true
		case "0", "false", "no", "":
			*dst = false
		default:
			return fmt.Errorf("%s: invalid boolean %q", name, v)
		}
	}
	return nil
}

// EnsureVolumeRoots 建立尚不存在的 volume 根目錄（0750）。已存在的路徑（含符號連結）不做變更。
func (c Config) EnsureVolumeRoots() error {
	for _, v := range c.Volumes {
		if err := os.MkdirAll(v.Root, 0o750); err != nil {
			return fmt.Errorf("volume %q: %w", v.Name, err)
		}
	}
	return nil
}

// finalize 將相對路徑轉為絕對路徑並補上衍生的預設值。
func (c *Config) finalize() error {
	if strings.TrimSpace(c.DataDir) == "" {
		return errors.New("data_dir must not be empty")
	}
	var err error
	if c.DataDir, err = filepath.Abs(c.DataDir); err != nil {
		return err
	}
	if c.SocketDir == "" {
		c.SocketDir = filepath.Join(c.DataDir, "run")
	}
	if c.SocketDir, err = filepath.Abs(c.SocketDir); err != nil {
		return err
	}
	if c.Gateway.WebDir != "" {
		if c.Gateway.WebDir, err = filepath.Abs(c.Gateway.WebDir); err != nil {
			return err
		}
	}
	if c.SvcMgr.ServicesDir, err = filepath.Abs(c.SvcMgr.ServicesDir); err != nil {
		return err
	}
	if c.SvcMgr.BinDir, err = filepath.Abs(c.SvcMgr.BinDir); err != nil {
		return err
	}
	if len(c.Volumes) == 0 {
		c.Volumes = DefaultVolumes(c.DataDir)
	}
	for i := range c.Volumes {
		if !filepath.IsAbs(c.Volumes[i].Root) {
			c.Volumes[i].Root = filepath.Join(c.DataDir, c.Volumes[i].Root)
		}
	}
	return nil
}

// Validate 檢查設定值是否合法。
func (c Config) Validate() error {
	var errs []error
	if strings.TrimSpace(c.DataDir) == "" {
		errs = append(errs, errors.New("data_dir must not be empty"))
	}
	if strings.TrimSpace(c.Gateway.Listen) == "" {
		errs = append(errs, errors.New("gateway.listen must not be empty"))
	}
	positive := map[string]time.Duration{
		"gateway.shutdown_timeout": c.Gateway.ShutdownTimeout,
		"auth.session_ttl":         c.Auth.SessionTTL,
		"auth.lockout_base":        c.Auth.LockoutBase,
		"auth.lockout_max":         c.Auth.LockoutMax,
		"sys.interval":             c.Sys.Interval,
		"term.idle_timeout":        c.Term.IdleTimeout,
		"svcmgr.stop_grace":        c.SvcMgr.StopGrace,
		"eda.export_timeout":       c.Eda.ExportTimeout,
		"git.op_timeout":           c.Git.OpTimeout,
		"git.network_timeout":      c.Git.NetworkTimeout,
		"git.sync.min_interval":    c.Git.Sync.MinInterval,
	}
	for name, d := range positive {
		if d <= 0 {
			errs = append(errs, fmt.Errorf("%s must be positive", name))
		}
	}
	if c.Auth.MaxFailures <= 0 {
		errs = append(errs, errors.New("auth.max_failures must be positive"))
	}
	if c.Upload.MaxBytes <= 0 {
		errs = append(errs, errors.New("upload.max_bytes must be positive"))
	}
	if c.SvcMgr.MemoryBudgetMB < 0 {
		errs = append(errs, errors.New("svcmgr.memory_budget_mb must not be negative"))
	}
	if len(c.Eda.KicadCLI) == 0 || c.Eda.KicadCLI[0] == "" {
		errs = append(errs, errors.New("eda.kicad_cli must not be empty"))
	}
	if c.Eda.MaxProjectMB <= 0 {
		errs = append(errs, errors.New("eda.max_project_mb must be positive"))
	}
	if strings.TrimSpace(c.Git.Binary) == "" {
		errs = append(errs, errors.New("git.binary must not be empty"))
	}
	for name, n := range map[string]int{
		"git.max_output_mb": c.Git.MaxOutputMB, "git.sync.max_syncs_per_user": c.Git.Sync.MaxSyncsPerUser,
		"git.sync.concurrency": c.Git.Sync.Concurrency, "git.webhook.rate_per_min": c.Git.Webhook.RatePerMin,
	} {
		if n <= 0 {
			errs = append(errs, fmt.Errorf("%s must be positive", name))
		}
	}
	if c.Jobs.Retention < 0 {
		errs = append(errs, errors.New("jobs.retention must not be negative"))
	}
	if _, err := ParseTrustedProxies(c.Gateway.TrustProxyCIDRs); err != nil {
		errs = append(errs, fmt.Errorf("gateway.trust_proxy_cidrs: %w", err))
	}
	if c.Jobs.Concurrency <= 0 {
		errs = append(errs, errors.New("jobs.concurrency must be positive"))
	}
	if c.Term.Shell == "" || !filepath.IsAbs(c.Term.Shell) {
		errs = append(errs, errors.New("term.shell must be an absolute path"))
	}
	if _, err := ParseLogLevel(c.Log.Level); err != nil {
		errs = append(errs, err)
	}
	switch c.Log.Format {
	case "json", "text":
	default:
		errs = append(errs, fmt.Errorf("log.format must be json or text, got %q", c.Log.Format))
	}
	return errors.Join(errs...)
}

// SocketPath 回傳服務 name 的 Unix socket 路徑。
func (c Config) SocketPath(name string) string {
	return filepath.Join(c.SocketDir, name+".sock")
}

// ParseTrustedProxies 將 CIDR 或單一 IP 的清單解析為網段。
func ParseTrustedProxies(list []string) ([]netip.Prefix, error) {
	out := make([]netip.Prefix, 0, len(list))
	for _, e := range list {
		e = strings.TrimSpace(e)
		if p, err := netip.ParsePrefix(e); err == nil {
			out = append(out, p.Masked())
			continue
		}
		a, err := netip.ParseAddr(e)
		if err != nil {
			return nil, fmt.Errorf("invalid CIDR or IP %q", e)
		}
		out = append(out, netip.PrefixFrom(a.Unmap(), a.Unmap().BitLen()))
	}
	return out, nil
}
