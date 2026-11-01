package gitsync

import (
	"time"

	"webos/internal/common"
)

// 同步狀態（docs/GIT_API.md §4）。
const (
	StateCloning  = "cloning"
	StateIdle     = "idle"
	StateSyncing  = "syncing"
	StateError    = "error"
	StateDiverged = "diverged"
)

// 同步模式。
const (
	ModeMirror = "mirror"
	ModeTrack  = "track"
)

// 觸發來源與結果（歷史紀錄）。
const (
	TriggerPoll    = "poll"
	TriggerWebhook = "webhook"
	TriggerManual  = "manual"

	ResultUpdated   = "updated"
	ResultUpToDate  = "up_to_date"
	ResultDiverged  = "diverged"
	ResultError     = "error"
	maxInterval     = 7 * 24 * time.Hour
	defaultInterval = 300
)

// Config 是同步子系統的設定；零值欄位取預設值。對應 common.GitConfig（見 ConfigFromCommon）。
type Config struct {
	AllowHTTP         bool
	AllowPrivateHosts bool
	// MinInterval 是 interval_seconds 的下限（預設 30s）。
	MinInterval time.Duration
	// MaxSyncsPerUser 預設 20。
	MaxSyncsPerUser int
	// Concurrency 是同時進行的同步數（預設 2）。
	Concurrency int
	// WebhookRatePerMin 是每個 sync 每分鐘可接受的 webhook 數（預設 30）；全域上限為其 4 倍。
	WebhookRatePerMin int
	// OpTimeout 是本機 git 操作上限（預設 2m）；NetworkTimeout 是 clone／fetch 上限（預設 10m）。
	OpTimeout      time.Duration
	NetworkTimeout time.Duration
	MaxOutputMB    int
}

// ConfigFromCommon 轉換 internal/common 的 git 設定。
func ConfigFromCommon(g common.GitConfig) Config {
	return Config{
		AllowHTTP: g.AllowHTTP, AllowPrivateHosts: g.AllowPrivateHosts,
		MinInterval: g.Sync.MinInterval, MaxSyncsPerUser: g.Sync.MaxSyncsPerUser, Concurrency: g.Sync.Concurrency,
		WebhookRatePerMin: g.Webhook.RatePerMin, OpTimeout: g.OpTimeout, NetworkTimeout: g.NetworkTimeout, MaxOutputMB: g.MaxOutputMB,
	}
}

func (c Config) withDefaults() Config {
	if c.MinInterval <= 0 {
		c.MinInterval = 30 * time.Second
	}
	if c.MaxSyncsPerUser <= 0 {
		c.MaxSyncsPerUser = 20
	}
	if c.Concurrency <= 0 {
		c.Concurrency = 2
	}
	if c.WebhookRatePerMin <= 0 {
		c.WebhookRatePerMin = 30
	}
	if c.OpTimeout <= 0 {
		c.OpTimeout = 2 * time.Minute
	}
	if c.NetworkTimeout <= 0 {
		c.NetworkTimeout = 10 * time.Minute
	}
	if c.MaxOutputMB <= 0 {
		c.MaxOutputMB = 64
	}
	return c
}

// Sync 是一筆登錄的同步設定與最近狀態。
type Sync struct {
	ID              string
	Owner           string
	Name            string
	URL             string
	Dest            string
	Mode            string
	Branch          string
	IntervalSeconds int
	CredentialID    string
	AutoPull        bool
	Webhook         bool
	Paused          bool
	State           string
	LastChecked     time.Time
	LastSynced      time.Time
	LastError       string
	Head            string
	RemoteHead      string
	Ahead           int
	Behind          int
	Created         time.Time

	// 以下是內部欄位，不出現在 API。
	snapshot      string // ls-remote 的 heads／tags 快照雜湊；只有 fetch 成功後才更新
	rootCommit    string // 用來辨識目的地是否被換成別的 repo
	fails         int
	webhookSealed []byte
}

// HistoryEntry 是一次執行的紀錄。
type HistoryEntry struct {
	Time       time.Time
	Trigger    string
	OldHead    string
	NewHead    string
	NewCommits int
	Result     string
	Message    string
}

// Event 是狀態變化通知（WebSocket 事件 git.sync 的內容）。
type Event struct {
	ID         string    `json:"id"`
	Name       string    `json:"name"`
	State      string    `json:"state"`
	OldHead    string    `json:"old_head,omitempty"`
	NewHead    string    `json:"new_head,omitempty"`
	NewCommits int       `json:"new_commits,omitempty"`
	Error      string    `json:"error,omitempty"`
	Time       time.Time `json:"-"`
}

// TopicPrefix 是事件在匯流排上的主題前綴（主題為 "git.sync.<owner>"）。
const TopicPrefix = "git.sync."
