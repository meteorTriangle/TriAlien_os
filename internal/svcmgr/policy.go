package svcmgr

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"time"
)

// policyOverride 是管理員以 SetPolicy（服務管理員 App）修改、需要在 service-manager 重啟後保留的設定。
// 只覆寫 start_mode 與 idle_timeout；manifest 本身（受信任、唯讀）不會被改寫。
type policyOverride struct {
	StartMode   string `json:"start_mode,omitempty"`
	IdleTimeout string `json:"idle_timeout,omitempty"`
}

// loadPolicies 讀取覆寫檔並套用到服務的有效設定；檔案不存在時什麼都不做。
// 無效的項目（未知服務、非法值）略過並記錄，不讓 service-manager 因此無法啟動。
func (m *Manager) loadPolicies() error {
	if m.opts.PolicyFile == "" {
		return nil
	}
	b, err := os.ReadFile(m.opts.PolicyFile)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var all map[string]policyOverride
	if err := json.Unmarshal(b, &all); err != nil {
		m.logger.Warn("ignoring invalid policy file", "file", m.opts.PolicyFile, "err", err)
		return nil
	}
	for id, p := range all {
		s := m.svcs[id]
		if s == nil {
			m.logger.Warn("policy for unknown service ignored", "service", id)
			continue
		}
		switch p.StartMode {
		case "":
		case StartAlways, StartOnDemand, StartManual:
			s.m.StartMode = p.StartMode
		default:
			m.logger.Warn("invalid start_mode in policy file ignored", "service", id, "start_mode", p.StartMode)
		}
		if p.IdleTimeout != "" {
			d, err := time.ParseDuration(p.IdleTimeout)
			if err != nil || d <= 0 || d > maxIdleTimeout {
				m.logger.Warn("invalid idle_timeout in policy file ignored", "service", id, "idle_timeout", p.IdleTimeout)
			} else {
				s.m.IdleTimeout = Duration(d)
			}
		}
		s.policy = p
	}
	return nil
}

// savePoliciesLocked 以原子方式寫入目前所有覆寫（0600）。呼叫端持有 m.mu。
func (m *Manager) savePoliciesLocked() error {
	if m.opts.PolicyFile == "" {
		return nil
	}
	all := map[string]policyOverride{}
	for id, s := range m.svcs {
		if s.policy != (policyOverride{}) {
			all[id] = s.policy
		}
	}
	b, err := json.MarshalIndent(all, "", "  ")
	if err != nil {
		return err
	}
	dir := filepath.Dir(m.opts.PolicyFile)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".policy-*")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	if _, err := f.Write(append(b, '\n')); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(tmp, m.opts.PolicyFile)
}
