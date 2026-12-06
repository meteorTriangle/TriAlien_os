# KiCad 10.0.8 偏好設定 Common 頁選項的效果（D12A-70）

錄製腳本：`scripts/kicad10-ui/dialogs/rec-prefs3.sh`（控制項與預設值 → `common.txt`、下拉選項 → `common-choices.txt`）、`rec-prefs4.sh`、`rec-prefs5.sh`（各選項的效果；截圖只用來對照，沒有存進來）。

| 選項 | 實測 |
| --- | --- |
| Toolbar icon size | Small／Normal／Large 的工具列圖示 16／24／32 px，按鈕 24／32／40 px（圖示＋8）；按 OK 立刻套用到上、左、右工具列 |
| Icon theme | Dark 在淺色桌面上是淺色線條（淡灰）的圖示，Light 是深色線條；Automatic 跟系統主題 |
| Show scrollbars in editors | 勾選後按 OK，畫面上看不出捲軸（GTK 的覆蓋式捲軸平時隱藏；AT-SPI 的捲軸仍標示 hidden），沒有可記錄的畫面 |
| Show popup indicator… | 勾選時按 Ctrl+U、Alt+1、Alt+2、Alt+4、Shift+S，截圖都沒有出現提示彈窗（單位與格點的變化只出現在狀態列） |
| Use alternating row colors in tables | 勾選後開 Manage Symbol Libraries：容器的庫表只有一列，看不出交替列色 |
| File history size | 預設 9；專案管理器的 File → Open Recent 的筆數 |
| Project Backup | Format：Incremental／Zip archive；Location：Project directory／User data directory；Maximum total backup size 預設 100 MB |

## Maintenance 頁（`maintenance.txt`）

3D cache file duration（預設 30 天）與四個按鈕；按下按鈕後頁面頂端出現訊息列（把按鈕往下推）：
Clear "Open Recent" History →「File history cleared.」；Reset "Don't Show Again" Dialogs →「"Don't show again" dialogs reset.」；
Reset All Dialogs to Defaults →「All dialogs reset to defaults.」；Reset All Program Settings to Defaults：錄製時沒有看到任何回應（沒有新視窗、沒有訊息列），行為未知。
`field-name-templates.txt` 是 Schematic Editor › Field Name Templates 頁的控制項（Global Field Name Templates 表：Name、Visible、URL；新增、上下移、刪除；Reset to Defaults 停用），尚未實作。
