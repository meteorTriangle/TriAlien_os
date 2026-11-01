package common

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func envMap(m map[string]string) func(string) (string, bool) {
	return func(k string) (string, bool) {
		v, ok := m[k]
		return v, ok
	}
}

func writeFile(t *testing.T, content string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "config.yaml")
	if err := os.WriteFile(p, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestLoadConfigDefaults(t *testing.T) {
	dir := t.TempDir()
	cfg, err := LoadConfigWithEnv("", envMap(map[string]string{EnvDataDir: dir}))
	if err != nil {
		t.Fatal(err)
	}
	want := DefaultConfig()
	if cfg.Gateway.Listen != want.Gateway.Listen || cfg.Auth != want.Auth || cfg.Jobs != want.Jobs {
		t.Fatalf("defaults not applied: %+v", cfg)
	}
	if cfg.DataDir != dir || cfg.SocketDir != filepath.Join(dir, "run") {
		t.Fatalf("dirs = %q %q", cfg.DataDir, cfg.SocketDir)
	}
	if !reflect.DeepEqual(cfg.Volumes, DefaultVolumes(dir)) {
		t.Fatalf("volumes = %+v", cfg.Volumes)
	}
	if cfg.SocketPath("fs") != filepath.Join(dir, "run", "fs.sock") {
		t.Fatalf("socket path = %q", cfg.SocketPath("fs"))
	}
	if !filepath.IsAbs(cfg.Gateway.WebDir) {
		t.Fatalf("web dir not absolute: %q", cfg.Gateway.WebDir)
	}
}

func TestLoadConfigFromYAML(t *testing.T) {
	p := writeFile(t, `
data_dir: /srv/webos
socket_dir: /run/webos
gateway:
  listen: "0.0.0.0:9000"
  shutdown_timeout: 3s
  web_dir: ""
log:
  level: debug
  format: text
auth:
  session_ttl: 1h
  cookie_secure: true
  max_failures: 3
  lockout_base: 2s
  lockout_max: 1m
upload:
  max_bytes: 1024
  deny_extensions: [".exe"]
volumes:
  - name: media
    root: media
    read_groups: [users]
  - name: backup
    root: /mnt/usb/backup
    owner: admin1
jobs:
  concurrency: 4
sys:
  interval: 5s
term:
  shell: /bin/sh
  idle_timeout: 1m
`)
	cfg, err := LoadConfigWithEnv(p, envMap(nil))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Gateway.Listen != "0.0.0.0:9000" || cfg.Gateway.ShutdownTimeout != 3*time.Second ||
		cfg.Gateway.WebDir != "" || cfg.Log.Level != "debug" || cfg.Log.Format != "text" ||
		cfg.SocketDir != "/run/webos" || !cfg.Auth.CookieSecure || cfg.Auth.MaxFailures != 3 ||
		cfg.Upload.MaxBytes != 1024 || cfg.Upload.DenyExtensions[0] != ".exe" ||
		cfg.Jobs.Concurrency != 4 || cfg.Sys.Interval != 5*time.Second || cfg.Term.Shell != "/bin/sh" {
		t.Fatalf("unexpected config: %+v", cfg)
	}
	if len(cfg.Volumes) != 2 || cfg.Volumes[0].Root != "/srv/webos/media" || cfg.Volumes[1].Root != "/mnt/usb/backup" {
		t.Fatalf("volumes = %+v", cfg.Volumes)
	}
}

func TestLoadConfigEmptyFile(t *testing.T) {
	if _, err := LoadConfigWithEnv(writeFile(t, ""), envMap(nil)); err != nil {
		t.Fatalf("empty file should be accepted: %v", err)
	}
}

func TestLoadConfigEnvOverridesYAML(t *testing.T) {
	p := writeFile(t, "gateway:\n  listen: \"127.0.0.1:1\"\n")
	cfg, err := LoadConfigWithEnv(p, envMap(map[string]string{
		EnvGatewayListen:   "127.0.0.1:2",
		EnvShutdownTimeout: "1m",
		EnvLogLevel:        "error",
		EnvLogFormat:       "text",
		EnvDataDir:         "/tmp/x",
		EnvSocketDir:       "/tmp/s",
		EnvWebDir:          "/tmp/w",
		EnvCookieSecure:    "true",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Gateway.Listen != "127.0.0.1:2" || cfg.Gateway.ShutdownTimeout != time.Minute ||
		cfg.Log.Level != "error" || cfg.Log.Format != "text" || cfg.DataDir != "/tmp/x" ||
		cfg.SocketDir != "/tmp/s" || cfg.Gateway.WebDir != "/tmp/w" || !cfg.Auth.CookieSecure {
		t.Fatalf("env did not override: %+v", cfg)
	}
}

func TestLoadConfigErrors(t *testing.T) {
	cases := map[string]struct {
		yaml string
		env  map[string]string
		want string
	}{
		"unknown field":   {yaml: "gateway:\n  lisen: x\n", want: "lisen"},
		"bad yaml":        {yaml: "gateway: [", want: "parse config"},
		"bad level":       {yaml: "log:\n  level: loud\n", want: "log.level"},
		"bad format":      {yaml: "log:\n  format: xml\n", want: "log.format"},
		"empty listen":    {yaml: "gateway:\n  listen: \"\"\n", want: "gateway.listen"},
		"zero timeout":    {yaml: "gateway:\n  shutdown_timeout: 0s\n", want: "shutdown_timeout"},
		"zero ttl":        {yaml: "auth:\n  session_ttl: 0s\n", want: "session_ttl"},
		"zero failures":   {yaml: "auth:\n  max_failures: 0\n", want: "max_failures"},
		"zero upload":     {yaml: "upload:\n  max_bytes: 0\n", want: "max_bytes"},
		"zero jobs":       {yaml: "jobs:\n  concurrency: 0\n", want: "concurrency"},
		"relative shell":  {yaml: "term:\n  shell: bash\n", want: "term.shell"},
		"empty data dir":  {yaml: "data_dir: \"\"\n", want: "data_dir"},
		"bad env timeout": {env: map[string]string{EnvShutdownTimeout: "soon"}, want: EnvShutdownTimeout},
		"bad env bool":    {env: map[string]string{EnvCookieSecure: "maybe"}, want: EnvCookieSecure},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			path := ""
			if tc.yaml != "" {
				path = writeFile(t, tc.yaml)
			}
			_, err := LoadConfigWithEnv(path, envMap(tc.env))
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("err = %v, want containing %q", err, tc.want)
			}
		})
	}
}

func TestLoadConfigMissingFile(t *testing.T) {
	if _, err := LoadConfigWithEnv(filepath.Join(t.TempDir(), "nope.yaml"), envMap(nil)); err == nil {
		t.Fatal("expected error for missing file")
	}
}

func TestLoadConfigUsesProcessEnv(t *testing.T) {
	t.Setenv(EnvLogLevel, "debug")
	cfg, err := LoadConfig("")
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Log.Level != "debug" {
		t.Fatalf("level = %q", cfg.Log.Level)
	}
}

func TestDefaultConfigValidAfterFinalize(t *testing.T) {
	cfg := DefaultConfig()
	if err := cfg.finalize(); err != nil {
		t.Fatal(err)
	}
	if err := cfg.Validate(); err != nil {
		t.Fatal(err)
	}
}

func TestEnsureVolumeRoots(t *testing.T) {
	dir := t.TempDir()
	cfg, err := LoadConfigWithEnv("", envMap(map[string]string{EnvDataDir: dir}))
	if err != nil {
		t.Fatal(err)
	}
	if err := cfg.EnsureVolumeRoots(); err != nil {
		t.Fatal(err)
	}
	for _, v := range cfg.Volumes {
		if fi, err := os.Stat(v.Root); err != nil || !fi.IsDir() {
			t.Fatalf("%s: %v", v.Root, err)
		}
	}
	if err := cfg.EnsureVolumeRoots(); err != nil { // 冪等
		t.Fatal(err)
	}
	f := filepath.Join(dir, "file")
	os.WriteFile(f, nil, 0o600)
	cfg.Volumes = []VolumeConfig{{Name: "bad", Root: filepath.Join(f, "x")}}
	if err := cfg.EnsureVolumeRoots(); err == nil {
		t.Fatal("expected error")
	}
}

func TestTrustProxyCIDRsAndJobRetention(t *testing.T) {
	dir := t.TempDir()
	env := map[string]string{EnvDataDir: dir, EnvTrustProxyCIDRs: " 172.18.0.0/16, 10.0.0.7 ,"}
	cfg, err := LoadConfigWithEnv("", envMap(env))
	if err != nil {
		t.Fatal(err)
	}
	if len(cfg.Gateway.TrustProxyCIDRs) != 2 || cfg.Jobs.Retention != 30*24*time.Hour {
		t.Fatalf("%+v %v", cfg.Gateway.TrustProxyCIDRs, cfg.Jobs.Retention)
	}
	env[EnvTrustProxyCIDRs] = "not-a-cidr"
	if _, err := LoadConfigWithEnv("", envMap(env)); err == nil || !strings.Contains(err.Error(), "trust_proxy_cidrs") {
		t.Fatalf("%v", err)
	}
}

func TestGitConfigDefaultsAndValidation(t *testing.T) {
	cfg := DefaultConfig()
	g := cfg.Git
	if g.Binary != "git" || g.AllowHTTP || g.AllowPrivateHosts || g.MaxOutputMB != 64 || g.OpTimeout != 2*time.Minute ||
		g.NetworkTimeout != 10*time.Minute || g.Sync.MinInterval != 30*time.Second || g.Sync.MaxSyncsPerUser != 20 ||
		g.Sync.Concurrency != 2 || g.Webhook.RatePerMin != 30 {
		t.Fatalf("%+v", g)
	}
	dir := t.TempDir()
	path := writeFile(t, "git:\n  binary: /usr/bin/git\n  allow_private_hosts: true\n  op_timeout: 5s\n  sync:\n    concurrency: 4\n")
	got, err := LoadConfigWithEnv(path, envMap(map[string]string{EnvDataDir: dir}))
	if err != nil {
		t.Fatal(err)
	}
	if got.Git.Binary != "/usr/bin/git" || !got.Git.AllowPrivateHosts || got.Git.OpTimeout != 5*time.Second ||
		got.Git.Sync.Concurrency != 4 || got.Git.NetworkTimeout != 10*time.Minute {
		t.Fatalf("%+v", got.Git)
	}
	for _, bad := range []string{"git:\n  max_output_mb: 0\n", "git:\n  op_timeout: 0s\n", "git:\n  binary: \"\"\n", "git:\n  sync:\n    concurrency: 0\n"} {
		if _, err := LoadConfigWithEnv(writeFile(t, bad), envMap(map[string]string{EnvDataDir: dir})); err == nil {
			t.Fatalf("expected error for %q", bad)
		}
	}
}

func TestExampleConfigParses(t *testing.T) {
	dir := t.TempDir()
	cfg, err := LoadConfigWithEnv(filepath.Join("..", "..", "docs", "config.example.yaml"), envMap(map[string]string{EnvDataDir: dir}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Jobs.Retention != 720*time.Hour {
		t.Fatalf("%+v", cfg.Jobs)
	}
	if g := cfg.Git; g.Binary != "git" || g.OpTimeout != 2*time.Minute || g.NetworkTimeout != 10*time.Minute || g.MaxOutputMB != 64 || g.Sync.Concurrency != 2 || g.Webhook.RatePerMin != 30 {
		t.Fatalf("%+v", g)
	}
}
