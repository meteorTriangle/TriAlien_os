# KiCad 10.0.8 實際介面記錄

Phase 12A 起所有 EDA App 的介面與快捷鍵以這裡的記錄為準（`docs/KICAD10_PARITY.md` §2.2、§3）。檔案由工具自動產生，**不要手動編輯**；KiCad 對照版本更新時重新產生並檢視差異。

| 檔案 | 內容 | 產生方式 |
|---|---|---|
| `default.hotkeys` | 全部 864 個 KiCad 動作的內部名稱與預設鍵（KiCad `user.hotkeys` 格式） | KiCad 偏好設定按「確定」時寫出（D12A-1）；`scripts/kicad10-ui/hotkeys.sh` |
| `custom.hotkeys` | 事先放入 `scripts/kicad10-ui/custom-seed.hotkeys` 的 10 個自訂值後，KiCad 寫出的完整檔案（匯入／匯出往返測試，PARITY §3.4） | 同上（D12A-28） |
| `project-manager.md` | 專案管理器的選單樹 | `scripts/kicad10-ui/record.sh` |
| `schematic-editor.md`、`symbol-editor.md`、`simulator.md`、`symbol-library-browser.md` | 原理圖相關視窗 | 同上 |
| `pcb-editor.md`、`footprint-editor.md`、`3d-viewer.md`、`footprint-library-browser.md` | PCB 相關視窗 | 同上 |
| `gerber-viewer.md`、`drawing-sheet-editor.md`、`image-converter.md`、`pcb-calculator.md` | 其他工具 | 同上 |
| `schematic-context-<種類>.md` | 原理圖編輯器選取工具的右鍵選單，14 種物件（none＝空白處、symbol、multi-unit-symbol、power-symbol、wire、bus、junction、no-connect、label、global-label、hierarchical-label、directive-label、text、sheet） | 同上（`ctxdemo.py` 產生示範原理圖，D12A-20） |
| `titles.tsv` | 專案管理器、原理圖、符號編輯器在各狀態下的視窗標題（根圖紙／子圖、已修改、唯讀、未載入符號） | `scripts/kicad10-ui/titles.sh <complex_hierarchy demo 資料夾>`（D12A-33） |
| `actions.tsv` | 全部 864 個動作在快捷鍵清單中的區段、名稱與說明（區段空白＝KiCad 不列出的內部動作） | `scripts/kicad10-ui/actions.sh`：給每個動作一組獨特的（快捷鍵、替代鍵）寫進 `user.hotkeys`，開啟「Preferences → Hotkeys」後從 AT-SPI 讀出清單，以按鍵反查動作（D12A-35） |
| `hotkeys-readonly.tsv` | 清單中不能修改的列（Common 的 Close、Quit 與 Gestures 區段） | 同上 |
| `hotkeys-context.md` | 清單中指令列的右鍵選單 | 同上 |
| `panels/properties.md` | 原理圖與符號編輯器 Properties 面板的標題、分組與列（wxPropertyGrid 不在 AT-SPI 中） | `scripts/kicad10-ui/properties/` 截圖後**人工抄錄**（D12A-36） |
| `dialogs/schematic/*.txt` | 原理圖 19 種選取的屬性對話框（全選後按 E）：每個控制項的角色、名稱、值、狀態與相對於對話框的位置；`choices.txt` 是點開下拉選單讀出的選項 | `scripts/kicad10-ui/dialogs/rec-sch.sh`、`rec-combos.sh`（`menus.py tree`，D12A-41） |
| `dialogs/symbol-editor/*.txt`、`tree-*.md` | 符號編輯器的對話框：選取腳位、矩形、圓、弧、多邊形、文字、文字框、欄位後按 E（`pin.txt`…`field.txt`），沒有選取時按 E（`none.txt`，即 Library Symbol Properties），File → Symbol Properties 的五個分頁（`props-tab1..5.txt`），放置腳位與文字時的對話框（`place-*.txt`），下拉選單選項（`choices.txt`）；函式庫樹對符號列、函式庫列按右鍵的選單（`tree-symbol.md`、`tree-library.md`） | `scripts/kicad10-ui/dialogs/rec-sym.sh`（D12A-44） |
| `dialogs/file/*.txt` | GTK 檔案選擇器：原理圖 File → Open（`sch-open.txt`，按 Ctrl+L 後 `sch-open-location.txt`）、File → Save As（`sch-save-as.txt`，對已存在檔名按 Enter 的覆寫確認 `sch-overwrite.txt`）；符號編輯器 New Library、Add Library、Save Library As（`sym-new-lib.txt`、`sym-add-lib.txt`、`sym-save-lib-as.txt`，後者只留前 40 格檔案清單） | `scripts/kicad10-ui/dialogs/rec-file.sh`（D12A-45） |
| `dialogs/chooser/*.txt`、`gear.md` | 原理圖的 Choose Symbol（A）：剛開啟（`chooser-open.txt`，載入全部官方庫）、篩選 resistor（`chooser-filter.txt`）、選取（`chooser-selected.txt`）、多單元符號 LM358（`chooser-multiunit.txt`）、放置一個後再開（`chooser-recent.txt`，有 Recently Used 與 Already Placed）；Choose Power Symbol（P）剛開啟與篩選 GND（`power-*.txt`）；齒輪按鈕的選單（`gear.md`）。控制項樹去掉了沒有文字的表格格子（樹的內容看截圖） | `scripts/kicad10-ui/dialogs/rec-chooser.sh`、`rec-chooser2.sh`（D12A-46） |
| `dialogs/draw/*`、`behavior.md` | 原理圖 Place 選單的繪圖工具：每種圖形畫一個後存的檔案（`draw.kicad_sch`）、Place Images 放一張 30×20 PNG 後存的檔案（`image.kicad_sch`）、Text Box Properties 與 Table Properties 的控制項樹；點擊流程整理在 `behavior.md` | `scripts/kicad10-ui/dialogs/rec-draw.sh`、`rec-image.sh`（D12A-48） |
| `dialogs/behavior.md` | 數值欄位算式、多選、對話框內復原、鍵盤與焦點的實測結果 | `scripts/kicad10-ui/dialogs/behave.sh`、`behave2.sh` 的輸出**人工整理**（D12A-41） |
| `toolbars/eeschema-toolbars.json`、`toolbars/symbol_editor-toolbars.json` | 預設工具列（左、右、上；含動作名稱、群組、分隔線、控制項），KiCad 自己的格式 | 見下「工具列」 |

## 重新產生

```bash
scripts/kicad10-ui/record.sh                          # 需要 Docker 與 kicad/kicad:10.0.8 映像
DOCKER_BUILD_NETWORK=host scripts/kicad10-ui/record.sh  # 建置容器解析不了 DNS 時
```

工具在官方映像上加裝 Xvfb 與 AT-SPI（本機輔助映像 `webos-kicad-ui:10.0.8`，不散佈），以英文介面、預設設定、全新使用者設定（第一次啟動精靈以預設選項完成）依序開啟每個程式與子視窗，從無障礙介面讀出選單樹（名稱、順序、分隔線、子選單、勾選項目、顯示的快捷鍵、目前是否可用）。容器沒有網路、`cap-drop ALL`。

`default.hotkeys`、`custom.hotkeys` 由 `scripts/kicad10-ui/hotkeys.sh` 產生：在同一個輔助映像中開啟原理圖編輯器 → Preferences → 按 OK，KiCad 會寫出 `~/.config/kicad/10.0/user.hotkeys`（全部動作；事先放入的部分自訂值會保留）。

## 右鍵選單

`record.sh` 會以 `ctxdemo.py` 為每種物件產生只含該物件的示範原理圖（內含需要的符號庫定義），開啟後 Zoom to Objects、在畫布中央按右鍵（空白處的選單按角落），以 `menus.py popup` 讀出彈出選單。動態子選單（Symbol Unit、Body Style、Zoom、Grid）的內容反映示範檔當時的狀態，App 依實際狀態重新產生。

## 工具列

KiCad 的工具列不在 AT-SPI 中，但 KiCad 10 可以自訂工具列：在某個編輯器的「Preferences → <編輯器> → Toolbars」勾選「Customize toolbars」後按 OK，KiCad 會把**目前（＝預設）的工具列**連同動作名稱寫到 `~/.config/kicad/10.0/toolbars/<編輯器>-toolbars.json`。

做法（半自動，D12A-11）：在輔助映像中開啟該編輯器 → 用 `menus.py open "<視窗>" "Preferences/Preferences"` 開設定 → 截圖找到該編輯器的「Toolbars」頁的位置 → 以 `xdotool` 點該頁、點「Customize toolbars」、點 OK → 複製 JSON。從該編輯器自己的視窗開設定時，它的節點是展開的。頁面樹不在 AT-SPI 中，用鍵盤或連續查詢 AT-SPI 走訪會讓 KiCad 的無障礙橋接卡住，所以每個編輯器手動點一次。已記錄：原理圖編輯器、符號編輯器；其餘在對應的 Phase 開工時記錄。

## 偏好設定的頁面樹

左側的頁面樹（`web/packages/kicad-ui/preferences.ts` 的 `PREFERENCES_PAGES`）不在 AT-SPI 中（GTK 版的 wxTreeCtrl 是自繪的），是從截圖**人工抄錄**的：在輔助映像中從原理圖編輯器開 Preferences，以 `xdotool` 依序展開各群組後截圖（D12A-35）。KiCad 版本更新時要重新截圖核對。

## 偏好設定各頁的控制項（錄製）

`dialogs/preferences/` 下是各頁的控制項樹（腳本在 `scripts/kicad10-ui/dialogs/rec-grids.sh`、`rec-prefs2.sh`、`rec-symprefs.sh`、`rec-toolbars.sh`，以 `dialogs/` 內的 AT-SPI 工具走訪），`*-choices.txt` 是下拉選單展開後的選項：

- `sch-display`／`sym-display`：Display Options（格點、游標、外觀、選取）。
- `sch-grids`／`sym-grids`：Grids（格點清單、快速格點、覆寫）。
- `sch-editing`／`sym-editing`：Editing Options。
- `sch-colors`／`sym-colors`：Colors（尚未做成 App 頁面）。
- `sch-toolbars`／`sym-toolbars`、`sch-toolbars-on`、`toolbars-choices`：Toolbars 頁（自訂工具列的左右清單與按鈕）。
- `mouse`／`mouse-choices`：Mouse and Touchpad。

頁面的欄位與預設值由 `form-page.ts`＋`prefs-specs.ts` 的宣告產生，標題與預設值以這些錄製為準。

## 尚未記錄

- 封裝編輯器、PCB、GerbView、圖框編輯器、3D 檢視器的工具列（各 Phase 開工時）。
- 其他編輯器與繪圖工具進行中的右鍵選單、面板、對話框欄位：依各 Phase 需要逐一記錄（原理圖的屬性對話框已記錄）。
- 「（停用）」反映的是沒有開啟文件時的狀態，不代表該功能不存在。
