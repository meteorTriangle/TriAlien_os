package common

import (
	"regexp"
	"slices"
)

// AdminGroup 是系統管理員群組；終端機與系統管理功能僅限此群組。
const AdminGroup = "admin"

// Principal 是經 Gateway 驗證後的請求身分。
type Principal struct {
	UserID string   `json:"user_id"`
	Groups []string `json:"groups"`
}

var userIDRe = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$`)

// ValidUserID 回報 id 是否為合法的使用者 ID（可安全作為目錄名稱）。
func ValidUserID(id string) bool {
	return userIDRe.MatchString(id)
}

// InGroup 回報 principal 是否屬於群組 g。
func (p Principal) InGroup(g string) bool {
	return slices.Contains(p.Groups, g)
}

// IsAdmin 回報 principal 是否為管理員（且 UserID 合法）。
func (p Principal) IsAdmin() bool {
	return ValidUserID(p.UserID) && p.InGroup(AdminGroup)
}

// VolumeConfig 定義一個 VFS volume。
type VolumeConfig struct {
	Name string `yaml:"name"`
	Root string `yaml:"root"` // 實體根目錄（相對路徑以 data_dir 為基準）
	// PerUser 為 true 時，每位使用者的根目錄為 Root/<UserID>（首次存取時建立），
	// 且該使用者對其擁有 admin 權限；此時 Owner 與群組設定不使用。
	PerUser     bool     `yaml:"per_user"`
	Owner       string   `yaml:"owner"`
	ReadGroups  []string `yaml:"read_groups"`
	WriteGroups []string `yaml:"write_groups"`
	AdminGroups []string `yaml:"admin_groups"`
	Trash       bool     `yaml:"trash"` // 刪除時移到 <volume>:/.trash
}
