# KiCad 10 對照狀態

> [`KICAD10_PARITY.md`](./KICAD10_PARITY.md) §5 的狀態表，2026-12-04 建立（Phase 12A 收尾），每個 EDA Phase 結束時更新。
>
> - §1「功能」逐項對應 PARITY §1–§4，人工維護。
> - §2「選單項目」由 `web/packages/kicad-ui/status.test.ts` 依 `web/packages/kicad-ui/kicad10/` 的選單記錄、各編輯器的「選單路徑 → 動作」對照與 App 實作的動作**自動產生**；測試確認本檔與產生結果一致（改了選單對照或 App 的動作後執行 `UPDATE_KICAD10_STATUS=1 npx vitest run packages/kicad-ui/status.test.ts`）。
>
> 狀態：**✅** 完成（該 Phase 驗收通過）｜**🔶** 部分（有實作，但不完整、與 KiCad 有差異，或尚未經該 Phase 驗收）｜**❌** 未做｜**🚫** 不做，改用替代方案或使用者決定不做（PARITY §6，需使用者核准）。
>
> §2 的 🔶＝選單項目已接上 KiCad 動作、App 有實作；功能是否與 KiCad 一致在該 Phase 驗收，驗收後改為 ✅。

## 1. 功能

### 1.1 介面框架（12A，PARITY §2）

| 功能 | Phase | 狀態 | 驗收證據 | 備註 |
|---|---|---|---|---|
| KiCad 10.0.8 介面記錄：13 個視窗的選單樹、原理圖 14 種物件的右鍵選單、原理圖與符號編輯器的工具列、864 個動作 | 12A | 🔶 | `kicad10/`（工具自動產生，D12A-1、6、11、20、41、44） | 原理圖與符號編輯器的對話框、符號編輯器的函式庫樹右鍵選單已記錄；其他編輯器的面板、對話框、工具列與右鍵選單在各 Phase 開工時記錄 |
| 動作系統：選單、工具列、快捷鍵共用同一個 KiCad 動作，含啟用與勾選狀態 | 12A | ✅ | `kicad-ui.test.ts`（ActionManager、選單對照） |  |
| 選單列與 KiCad 記錄相同；未實作的項目照樣列出但停用並提示 | 12A | ✅ | `kicad-ui.test.ts`：路徑與動作名稱都真實存在、選單顯示的鍵＝預設鍵；§2 | 原理圖、符號編輯器 |
| 工具列（按鈕、群組、控制項、提示） | 12A | ✅ | `kicad-ui.test.ts`（工具列動作與圖示） | 原理圖、符號編輯器 |
| 【v10】可自訂工具列 | 12A | 🔶 | `kicad-ui/toolbar-custom.ts` + `toolbar-custom.test.ts` | 模型與持久化完成；設定頁 UI 待接 |
| 右鍵選單依選取內容組成 | 12A | ✅ | 14 種物件與記錄相同（D12A-20～24） | 原理圖；其他編輯器隨各 Phase |
| 可停靠面板：移到另一側、調整寬度、關閉與重開、依編輯器記憶版面；拖出標題列成為浮動面板（可移動、調整大小、重載後還原）、雙擊或拖到左右邊緣放回停靠 | 12A | 🔶 | D12A-19、D12A-71，瀏覽器實測 | 浮動樣式與停靠提示是近似（沒有錄製 wxAUI 浮動畫面）；設計區塊面板：PCB 見 D15-28、原理圖見 D15-32 |
| 訊息面板與狀態列欄位（縮放、X／Y、dx／dy／dist、格點、單位、工具提示） | 12A | ✅ | `kicad10/panels/messages.md`；`apps/schematic/msg-panel.test.ts`、`kicad-ui/canvas-ops.test.ts`；瀏覽器實測 | 原理圖、符號編輯器。圓、弧、接點的訊息欄位沒有記錄到；符號編輯器選取單一圖元時仍顯示符號資料；專案有自訂網路類別時不顯示 Resolved Netclass；狀態列最左另有操作訊息（KiCad 沒有） |
| 視窗標題（KiCad 10.0.8 的格式：`*ampli_ht [complex_hierarchy/ampli_ht_vertical] — Schematic Editor`、`complex_hierarchy:7805 — Symbol Editor`、`complex_hierarchy — KiCad 10.0`，含 `[Read Only]`、`[Unsaved]`） | 12A | ✅ | `title.test.ts` 對照 KiCad 讀出的 `kicad10/titles.tsv`（D12A-33） | 符號編輯器的 `*` 依整個庫是否修改（KiCad 依目前符號） |
| 對話框框架：KiCad 的分頁與欄位、數值欄位算式與單位、多選 `<...>`、【v10】對話框內復原 | 12A | 🔶 | D12A-41；`kicad-ui/dialog.test.ts`（29 種算式與 KiCad 比對、復原順序）；瀏覽器實測 | 框架完成；原理圖（D12A-42）與符號編輯器（D12A-44）的屬性對話框已改用。其他 App 的對話框還沒改 |
| VFS 檔案對話框（取代原生檔案對話框，PARITY §6） | 12A | 🔶 | D12A-45；錄製 `kicad10/dialogs/file/`；`kicad-ui/file-dialog.test.ts`；瀏覽器實測 | 版面照 KiCad（GTK）；符號編輯器 New／Add／Save Library As、原理圖 Open／Save As 已改用。D12A-67：Recent、Trash（唯讀，沒有 GTK 參考）、Ctrl+F 搜尋已做；Save As 的 Copy all／Copy internal only／Do not copy subsheets 三種都依 KiCad 10.0.8 的錄製實作。Other Locations 未做；Save As 不寫 `.kicad_prl` |
| 介面深淺色跟隨 WebOS | 12A | 🔶 | 樣式只用殼層的色彩變數 | WebOS 殼層與 App 目前只有淺色（`settings/theme.ts` 已有，只有 gl-demo 使用）；畫布配色見「色彩主題」 |
| 色彩主題：KiCad 預設／Classic、KiCad JSON 匯入匯出 | 12A | 🔶 | `kicad-ui/color-theme.ts` + `color-theme.test.ts` | 預設／Classic 與 JSON 往返完成；畫布接線待補 |
| 字型：KiCad 筆畫字型、TrueType／OpenType（含 CJK、嵌入字型） | 12A | 🔶 | 字寬以 kicad-cli 輸出擬合（`sch-tools/font.ts`） | 以瀏覽器字型近似筆畫字型 |
| 自繪圖示集（16／24 px、深淺色） | 12A | 🔶 | `kicad-ui.test.ts`：每個工具列動作都有圖示 | 80 個，涵蓋原理圖與符號編輯器的工具列；選單圖示與其他編輯器未做 |
| 繁中介面 | 12A | 🚫 |  | 使用者決定 KiCad 選單與工具列維持英文（D12A-10） |

### 1.2 快捷鍵（12A，PARITY §3）

| 功能 | Phase | 狀態 | 驗收證據 | 備註 |
|---|---|---|---|---|
| 全部 864 個動作與預設鍵、KiCad 鍵名、範圍分派、文字欄位與 IME 不觸發 | 12A | ✅ | `kicad-hotkeys.test.ts`；`kicad-ui.test.ts` 逐列比對 `KICAD10_HOTKEYS.md`（PARITY §3.4） |  |
| `user.hotkeys` 匯入／匯出 | 12A | ✅ | KiCad 10.0.8 自己寫出的預設檔與自訂檔（`kicad10/custom.hotkeys`）逐位元組往返（D12A-28）；Import Hotkeys... 瀏覽器實測（D12A-35） | 匯入在快捷鍵頁；KiCad 10 的快捷鍵頁沒有匯出按鈕（設定按 OK 時寫出 `user.hotkeys`），WebOS 存在使用者設定 |
| 偏好設定的快捷鍵頁（分組、搜尋、指定、衝突、還原）、`Ctrl+F1` 快捷鍵清單 | 12A | ✅ | `hotkeys.test.ts`（區段與順序、篩選與 KiCad 相同、待套用、衝突、匯入）；瀏覽器實測原理圖與符號編輯器（D12A-35） | 改完兩個編輯器立即套用 |
| 瀏覽器保留鍵的替代鍵（選單顯示） | 12A | ✅ | 測試：每個保留鍵都有替代鍵；Close／Quit 固定鍵（D12A-28） |  |
| EDA 全螢幕＋Keyboard Lock | 12A | ✅ | `fullscreen.test.ts`；`scripts/e2e/kicad-realkeys.cjs` 真實按鍵（Chromium 全螢幕 5/5、Firefox 3/3；D12A-34、`KICAD10_HOTKEYS.md` §5.1） | Keyboard Lock 只有 Chromium；Firefox／Safari 只有全螢幕，保留鍵用替代鍵 |
| 「攔截」鍵：Chromium、Firefox 實測 | 12A | ✅ | `scripts/e2e/kicad-hotkeys.cjs`；`KICAD10_HOTKEYS.md` §5 | headless 的限制見該節 |
| 殼層快捷鍵在 EDA App 取得焦點時讓位 | 12A | ✅ | 同上：按鍵實測中桌面沒有任何反應 |  |

### 1.3 共用操作（12A，PARITY §2.4、§4.1）

| 功能 | Phase | 狀態 | 驗收證據 | 備註 |
|---|---|---|---|---|
| 互動工具框架：`Esc` 取消、`End`／`Return` 完成、`Ins` 重複上一個物件 | 12A | ✅ | D12A-56；`model.test.ts`、`edit-prefs.test.ts` | `Ins`＝Repeat Last Item：複製最後放置的物件，位移與標籤遞增照 Editing Options 的 Repeated Items（預設水平 0、垂直 100 mils、遞增 1） |
| 復原／重做 | 12A | 🔶 | Phase 13 模型測試；`dialog.test.ts` | 原理圖、符號編輯器；對話框內復原已做（D12A-41）；工具進行中的復原：先退掉畫線／圖形／圖紙已點下的最後一點，再復原文件（`model.test.ts`）；符號編輯器畫圖形畫到一半的復原照 KiCad 實測（D12A-65：沒有可復原的就不動，有的話放棄畫到一半的圖形再復原） |
| 剪下／複製／貼上（KiCad 剪貼簿格式）、`Copy as Text` | 12A | ✅ | D12A-23、D12A-56、D12A-57、D12A-63；`sym-editor/clipboard.test.ts`；`kicad-ui/clipboard.ts`、`sch-tools/clipboard.test.ts`（KiCad 10.0.8 錄製的剪貼簿文字）；容器內真的 KiCad 雙向實測（`scripts/kicad10-ui/xclip.py`、`rec-clip*.sh`） | 原理圖：KiCad→WebOS、WebOS→KiCad 都通（符號、導線、接點、標籤、不連接都貼得進真的 KiCad）；鍵盤走瀏覽器的 copy／cut／paste 事件、選單用 `navigator.clipboard` 並有退路；圖紙在目標專案沒有該子圖檔案時 KiCad 自己也貼不進去（實測 KiCad 對 KiCad 同樣）；符號編輯器（D12A-63）：KiCad→WebOS 實測腳位、矩形、圓、弧、多邊形、文字；WebOS→KiCad 實測腳位、矩形、圓、弧、多邊形（文字、文字方塊、Bezier 沒有實測）；貼上時直接放在游標位置（KiCad 是黏在游標上再點一下）；符號編輯器的 `Copy as Text` 未做 |
| `Paste Special`、與 KiCad 桌面版的剪貼簿互通實測 | 12A | 🔶 | `apps/schematic/paste-dialog.ts`、`sch-tools` 的 Paste Special 測試；瀏覽器驗證對話框 | Paste Special 的三種位號處理（Assign unique／Keep existing／Clear）已做；Clear net assignments 的語意沒有驗證，停用；與 KiCad 桌面版剪貼簿互通已用容器內的真 KiCad 雙向實測（見「剪下／複製／貼上」列） |
| 尋找（`Ctrl+F`）、尋找取代（`Ctrl+Alt+F`） | 12A | ✅ | D12A-50；錄製 `kicad10/dialogs/find/`；`apps/schematic/find.test.ts`；瀏覽器實測 | 原理圖。「Search net names」停用；其他編輯器在各自 Phase |
| 搜尋面板（`Ctrl+G`）、標記導覽（`Ctrl+Shift+F3`） | 12A | ✅ | D12A-50；`apps/schematic/find.test.ts`；瀏覽器實測 | 原理圖。Symbols 分頁 Y 之後的欄位（排除屬性等）與面板齒輪選單未做 |
| 滑鼠：滾輪縮放、中鍵／右鍵拖曳平移 | 12A | ✅ | D12A-22、52；`kicad-ui/mouse-prefs.test.ts`；瀏覽器實測 | 原理圖、符號編輯器 |
| 游標：KiCad 預設的小十字（黑色 1 px、±40 px；選取工具半透明） | 12A | ✅ | 顏色與大小取自 KiCad 10.0.8 截圖（D12A-40）；全視窗與 45° 十字（左工具列） | 原理圖、符號編輯器 |
| 「偏好設定 → 滑鼠與觸控板」全部選項、觸控板手勢 | 12A | 🔶 | D12A-52；錄製 `kicad10/dialogs/preferences/`；`kicad-ui/mouse-prefs.test.ts`；瀏覽器實測 | 「Center and warp cursor on zoom」停用（瀏覽器不能移動游標）；觸控板雙指縮放與雙指平移以滾輪事件處理，尚未用實體觸控板驗證 |
| 選取：點選、加選、框選 | 12A | ✅ | `model.test.ts`（`boxSelect` window／crossing）、`symbol-editor/model.test.ts`；瀏覽器驗證兩種拉法選到的數量不同 | 左→右只選完整包含的（藍框）、右→左碰到就選（綠虛線框）；原理圖用線段與矩形相交判斷，符號編輯器用外框重疊（斜線的外框重疊但沒碰到時也會選到）；碰到欄位時選所屬符號 |
| 【v10】套索選取、釐清選取選單、選取過濾器、雙擊開屬性 | 12A | ✅ | `kicad-ui/selection-filter.test.ts`、`apps/schematic/select.test.ts`；瀏覽器實測 | 原理圖與符號編輯器。原理圖接腳尚不能單獨選取（過濾器的 Pins 停用） |
| 格點：格點清單（右鍵 Grid 子選單）、顯示格點 | 12A | ✅ | D12A-24、`canvas-ops.ts` |  |
| 快速格點（`Alt+1`／`Alt+2`）、格點覆寫（`Ctrl+Shift+G`）、格點原點、吸附切換 | 12A | 🔶 | `kicad-ui/canvas-ops.ts` + `schematic/main.ts` | 快速格點、格點覆寫、格點原點已在原理圖接線；覆寫格點依工具類別（連接物件／導線／文字／圖形）套用（D12A-59） |
| Preferences › Schematic Editor › Grids 頁（格點清單增刪改排序、快速格點 1／2、四種覆寫） | 12A | ✅ | `kicad10/dialogs/preferences/sch-grids.txt`、`sch-gridsettings-{add,edit}.txt`、`kicad-ui/grid-prefs.ts` + 測試；瀏覽器實測（新增 5 mils、Alt+2、右鍵 Grid 子選單；D15-30：＋／✎ 開 Grid Settings 對話框） | 原理圖與符號編輯器各有一份（`kicad.sch.grids`／`kicad.sym.grids`，符號編輯器的錄製 `sym-grids.txt`）；格點線的樣式、粗細與最小間距見 Display Options（D12A-60） |
| 單位切換（`Ctrl+U`）、in／mils／mm，預設 mils | 12A | ✅ | 瀏覽器實測（`Ctrl+U` 觸發）；並排截圖（D12A-32） |  |
| 縮放：Zoom to Fit（整張圖紙，留白與 KiCad 相同）、Zoom to Objects、在游標處縮放、狀態列 Z 值 | 12A | ✅ | `apps/schematic/model.test.ts`（與 KiCad 截圖的像素一致）；D12A-24、32 | 原理圖 |
| 相對原點（`Space`）、極座標 | 12A | ✅ | `kicad-ui/canvas-ops.ts` + `schematic/main.ts` | 狀態列即時顯示 dx／dy／dist 與 r／θ |
| 點編輯器（拖曳頂點、中點、圓心半徑）、弧編輯模式（`Ctrl+Space`） | 12A | 🔶 | `sch-tools/point-edit.ts` + 測試；瀏覽器驗證（拖矩形角、復原） | 原理圖選取單一導線／匯流排／折線／矩形／圓／弧／貝茲曲線時顯示把手並可拖曳（格點吸附、一個復原步驟）；折線中點把手拖曳即插入頂點；弧三種編輯模式（Editing Options 設定、`Ctrl+Space` 循環，`sch-tools/arc-edit.ts` + 測試）；符號編輯器（D12A-64）：把手、拖曳、Esc 取消、Keep pins attached when dragging edges（KiCad 實測）；缺：符號編輯器沒有弧編輯模式的選項與 `Ctrl+Space` |
| 測量工具（`Ctrl+Shift+M`） | 12A | ✅ | `kicad-ui/canvas-ops.ts` + `schematic/main.ts` | 畫布量測線與距離／角度提示完成 |
| 列印 | 12A | 🚫 |  | 替代：產生 PDF 後由 PDF 檢視器列印（PARITY §6，待核准）；尚未接上 |
| 頁面設定、圖框與標題欄（`.kicad_wks`） | 12A | 🔶 | `sch-tools/page.ts`、`apps/schematic/page-dialog.ts` + `page.test.ts`；瀏覽器驗證（改紙張與標題後儲存） | Page Settings 對話框（Size、Orientation、Custom paper size、Export to other sheets、Preview、Drawing Sheet 檔案、Title Block 全部欄位）；圖框檔路徑寫入 `.kicad_pro` 並載入；Drawing Sheet 欄的瀏覽按鈕（D12A-66）；缺：預覽只畫外框與標題欄位置、專案檔變更不進復原歷史 |
| 文字變數（`${…}`，專案與系統變數） | 12A | 🔶 | `kicad-ui/page-setup.ts` + `page-setup.test.ts`、`sch-tools/drawing-sheet.test.ts`、`apps/schematic/setup-dialog.ts` | 畫面與匯出會展開；File › Schematic Setup… 的 Text Variables 頁（欄位 Variable Name／Text Substitution 照錄製）寫入 `.kicad_pro`；缺：Setup 的其他頁（Phase 13B） |
| 偏好設定頁（路徑與 `KICAD10_*` 變數、字型、滑鼠、快捷鍵、備份、語言） | 12A | 🔶 | 偏好設定對話框與 KiCad 相同的頁面樹（D12A-35、49、52、59、60） | Common（D12A-70：工具列圖示大小、圖示主題、交替列色、File history size、備份有效果；其餘選項停用並標明原因）、Maintenance、Mouse and Touchpad、Hotkeys、兩個編輯器的 Display Options／Grids／Editing Options／Colors／Toolbars 可用；Field Name Templates 頁（D12A-73）可用並影響 Symbol Properties；SpaceMouse、Version Control、Data Sources、Simulator 與其他編輯器的頁面標示尚未支援 |
| Preferences › 原理圖與符號編輯器的 Display Options／Editing Options | 12A | 🔶 | D12A-60；錄製 `kicad10/dialogs/preferences/{sch,sym}-{display,editing}.txt`；`kicad-ui/prefs-specs.ts`＋`form-page.ts`；瀏覽器實測（改樣式、吸附、預設腳長、重複間距，重新載入後仍在） | 欄位標題與預設值與 KiCad 相同；格點樣式／粗細／最小間距、吸附模式、游標、顯示旗標、選取粗細與填色、線段模式、拖曳 vs 移動、自動標註、自動開始導線、弧模式、圖紙預設色、符號編輯器預設線寬／文字／腳長／腳名／腳號大小、腳位重複間距與標籤遞增、Keep pins attached when dragging edges（D12A-64）都有實際效果。**控制項停用並標明原因**的：十字交叉探測（Phase 15）、模擬相關（Phase 13C）、預設字型（筆劃字型授權未決）、網路高亮／網路類別顏色、接腳互換、欄位自動擺放、本地電源符號、封裝預覽、Rescue 工具等尚未存在的功能 |
| Preferences › Colors 頁（原理圖：主題、Override individual item colors、46 項色票、預覽；符號編輯器：沿用或指定主題）與畫布色彩主題 | 12A | 🔶 | D12A-61；內建 KiCad Default／Classic 取自 KiCad 10.0.8 自己的匯出（`kicad10/colors/*.json`）；`kicad-ui/color-theme.test.ts`；瀏覽器實測（New Theme…、改背景／導線／標籤色、重新載入後仍套用、符號編輯器切到 Classic） | 原理圖與符號編輯器畫布吃主題（背景、格點、導線、符號、標籤、圖紙、游標、ERC 標記、選取外暈）；主題存使用者設定而非 KiCad 的 `colors/*.json` 檔，Open Theme Folder 停用；DNP 標記（D12A-74）、Rule areas 顯示（D12A-75）、Drag net collisions（D12A-76）已畫，Hovered 沒有可重現的情境所以沒畫（D12A-77）；PCB 與封裝編輯器的 Colors 頁見 D15-29、D15-31，其他編輯器待各 Phase |
| 深色主題（殼層與 KiCad 相關 App） | 12A | 🔶 | D12A-62；開始選單「主題：自動／淺色／深色」；瀏覽器實測（殼層與原理圖：選單、Preferences 各頁、工具列）；`@webos/settings` 的 `Theme` | 殼層視窗框與專案管理器、原理圖、符號編輯器（含 `kicad-ui` 的對話框、選單、面板、Preferences）有深色；其他 App（檔案、編輯器、檢視器、監視器、終端機、PDF、Git、服務、關於）仍是淺色；原理圖畫布的底色由 Colors 主題決定，不隨 UI 主題改變（與 KiCad 相同） |
| Preferences › 自訂工具列（Customize toolbars、左右清單、新增／移除／上下移、分隔線、還原預設） | 12A | 🔶 | D12A-60；`kicad-ui/toolbar-prefs.ts` + 測試；原理圖瀏覽器實測 | 原理圖與符號編輯器的 Toolbars 頁；存於使用者設定並套用到實際工具列（兩個編輯器都在瀏覽器實測：加一個動作與分隔線後工具列按鈕 43→44、重新載入仍在、Reset 還原）；其他編輯器待各 Phase |
| 函式庫表：讀取全域與專案的 `sym-lib-table` | 12A | 🔶 | `apps/schematic/model.test.ts`、`eda-core` 的 `LibTable.setEntries` 測試、`kicad-ui/libtable-dialog.ts` + `libtable-dialog.test.ts`；瀏覽器驗證（加專案庫後寫入 `sym-lib-table`） | Manage Symbol Libraries 對話框（Global／Project 兩分頁、Enable／Show、Add Existing、↑↓🗑、Reset、路徑變數表）；全域表存 `user:/.config/kicad/10.0/sym-lib-table`；缺：`fp-lib-table`／`design-block-lib-table` 的對話框、Migrate Libraries |
| KiCad 官方函式庫（部署時下載、唯讀 `kicad:` 磁碟、符號索引） | 12A | ✅ | `internal/kicadlib` 測試；與 KiCad 安裝逐位元組相同（D12A-25、26） |  |
| 【v9】嵌入檔案 | 12A | 🔶 | eda-core 往返保留；`sch-tools/embedded-files.ts` + 測試；Schematic Setup › Embedded Files 頁 | 可列出、刪除、切換 Embed fonts；**不能新增或匯出**：KiCad 載入時驗證 checksum（實測改壞或拿掉整個檔案讀不進來），其演算法試過 MD5 與 MurmurHash3 多種變體都對不上，所以不寫可能讓 KiCad 打不開的檔案 |
| Cross-probing（`BroadcastChannel`）、`F8` 更新 PCB、反向註解 | 12A、13B、15 | 🔶 |  | 有訊息格式與原理圖的 Select on PCB；沒有 PCB 端 |
| 外部改動時提示重新載入 | 12A | ✅ | D12A-49；`kicad-ui/autosave.test.ts`；瀏覽器實測 | 原理圖與符號編輯器；其他 KiCad 編輯器在各自 Phase 接上同一模組 |
| 自動儲存與 `<專案>-backups/` 備份 | 12A | ✅ | D12A-49；`kicad-ui/autosave.test.ts`；瀏覽器實測自動儲存後產生備份 zip | 原理圖與符號編輯器；設定在 Preferences → Common。KiCad 10 的「Incremental」備份格式未做，只有 zip |

### 1.4 專案管理器（12A，PARITY §4.1）

| 功能 | Phase | 狀態 | 驗收證據 | 備註 |
|---|---|---|---|---|
| 開啟 `.kicad_pro`、專案樹、從專案啟動原理圖與符號編輯器、桌面只有一個 KiCad 入口 | 12A | ✅ | D12A-14、15；以 complex_hierarchy 瀏覽器實測 |  |
| 最近開啟的專案 | 12A | ✅ | `apps/kicad-project/main.ts` | 已接上 KiCad 的 `File → Open Recent` 動態子選單 |
| KiCad 選單列與工具列 | 12A | ✅ | `kicad-ui/kicad.ts` + `apps/kicad-project/main.ts` | 選單列、工具列、Preferences／List Hotkeys、§2.1 已接上 |
| 從範本新建專案 | 12A | ✅ | `apps/kicad-project/templates.ts` + `templates.test.ts` | 內建 2 層／4 層範本，建立完整 `.kicad_pro/.sch/.pcb/.prl` |
| 封存／解封存（zip） | 12A | ✅ | `apps/kicad-project/zip.ts` + `zip.test.ts` | 純 TS ZIP 讀寫，含路徑穿越防護 |
| `.kicad_prl` 讀寫 | 12A | ✅ | `apps/kicad-project/prl.ts` + `prl.test.ts` | 保留未知欄位，開關專案自動讀寫 |
| 專案 Git 整合 | 12A | 🔶 | Phase 21 | Git App 可開專案資料夾；專案管理器內沒有整合 |
| 輸出（暫以 `kicad-cli`） | 10 | 🔶 | Phase 10 實測 | Phase 18 原生輸出完成前的替代 |
| 【v9】Jobsets 面板 | 18 | ❌ |  |  |
| 匯入非 KiCad 專案 | 17 | ❌ |  |  |
| PCM 入口 | 18A | ❌ |  |  |

### 1.5 原理圖編輯器（13B，PARITY §4.2）

| 功能 | Phase | 狀態 | 驗收證據 | 備註 |
|---|---|---|---|---|
| 符號選擇器（Choose Symbol）：搜尋全部官方庫、預覽、最近使用、已放置、單元、Place repeated copies／all units | 13B | 🔶 | D12A-26、D12A-46；錄製 `kicad10/dialogs/chooser/`；`apps/schematic/chooser-model.test.ts`、`model.test.ts`；瀏覽器實測 | 封裝預覽、封裝下拉的其他封裝、body style 選擇未做 |
| 電源符號（全域，Choose Power Symbol）；【v10】本地電源符號 | 13B | 🔶 | D12A-46 | 本地電源符號未做 |
| 導線、匯流排、匯流排入口、junction、no-connect | 13B | 🔶 | Phase 13 編輯往返 |  |
| 網路、全域、階層、指示標籤；文字 | 13B | 🔶 | Phase 13 編輯往返 |  |
| 階層圖紙、圖紙接腳同步 | 13B | 🔶 | Phase 13；D12A-17 |  |
| 從匯流排展開（`C`） | 13B | 🔶 | `sch-tools/groups.ts` (`expandBusMembers`) | 向量／群組匯流排展開函式完成；畫布互動待接 |
| 表格儲存格選取與編輯（點選、框選、Shift＋點、合併／取消合併、增刪列欄、拖曳欄寬列高、Export Table to CSV、Table Cell Properties） | 13B | 🔶 | D12A-69；`sch-tools/table.test.ts`（逐格比對 KiCad 10.0.8 存出的檔案）、`apps/schematic/table-ui.test.ts`；瀏覽器驗證 | 缺：表格旋轉／鏡射、多格選單的 Align 子選單；合併區域旁增刪列欄與 KiCad 的 `span` 資料不同（KiCad 存出的前後不一致） |
| 文字方塊、表格、線／矩形／圓／弧／Bezier、圖片（【v10】拖放） | 13B | ❌ |  |  |
| 【v9】規則區域（Draw Rule Areas、選取、Rule Area Properties、Properties 面板、頂點編輯） | 13B | 🔶 | D12A-78；`rule-area.test.ts`；Chromium 實測 | 規則區域對 ERC／DNP／BOM 的實際作用未做 |
| 【v9／v10】設計區塊 | 13B | 🔶 | D15-32；`sch-tools/design-block.oracle.test.ts`（12 項，與 KiCad 10.0.8 存出的檔相同）；Chromium 照 rec-sdb1／rec-sdb2 操作 10 個實驗，存檔與 KiCad 的相同 | 面板、Save Current Sheet／Selection、Update from Sheet／Selection、放置（重新編號、Keep annotations、repeat、group、Place as sheet）、Place Linked／Save to Linked、Properties／Delete／New Library／釘選、Manage Design Block Libraries；重新編號只看目前這張圖 |
| 【v10】群組 | 13B | 🔶 | D15-32；`sch-tools/design-block.oracle.test.ts`（Ungroup、Delete 與 KiCad 存出的檔相同） | 點成員選整組、藍框與名稱、Properties 改名、訊息面板、Group／Ungroup、刪除群組連同成員；Enter Group、Add Items、Remove Items 未做 |
| 【v10】交叉跳線顯示（hop-over） | 13B | ❌ |  |  |
| 【v10】拖曳即時更新 junction、短路警告 | 13B | ❌ |  |  |
| 線段模式（`Shift+Space`）、姿態切換（`/`） | 13B | ❌ |  |  |
| 移動（`M`）、拖曳（`G`）、旋轉、鏡射、對齊格點、截斷導線 | 13B | 🔶 | D12A-22 |  |
| 自動放置欄位（`O`）、清理 | 13B | ❌ |  |  |
| 屬性面板、屬性對話框、欄位編輯（`U`／`V`／`F`） | 13B | 🔶 | D12A-19、21、36、42；`apps/schematic/props.test.ts`、`dialogs.test.ts` | 面板的標題、分組、列名與順序照 KiCad 10.0.8 截圖（`kicad10/panels/properties.md`），可就地修改、多選 `<...>`；文字框、矩形只有標題沒有列；圖片（Bitmap）有 Position／Scale／Transform Offset／Width／Height（D12A-68）；表格與儲存格有 Basic／Table／Cell／Margins／Text Properties（D12A-69）；屬性對話框（`E`）照 KiCad 10.0.8 的版面，部分按鈕與分頁尚未支援（D12A-42） |
| 符號欄位表、大量編輯 | 13B | ❌ |  |  |
| 變更符號／從函式庫更新 | 13B | ❌ |  |  |
| 交換（`Alt+S`）、【v10】腳位與閘交換 | 13B | ❌ |  |  |
| 階層導覽（`Ctrl+H`）、上一頁／下一頁、返回／前進／上層、頁碼 | 13B | 🔶 | D12A-17；瀏覽器實測 | 導覽面板的項目格式與 KiCad 相同（D12A-32） |
| 放置時的對話框：Label Properties（標籤、全域／階層標籤含 Shape、Directive Label、文字）、Choose Power Symbol、圖紙名稱與檔名 | 13B | 🔶 | D12A-37、43；瀏覽器實測 | 標籤與文字用完整的 KiCad 對話框，放置與對話框是一個復原步驟；Choose Power Symbol 是清單，沒有預覽與函式庫樹；圖紙仍是名稱與檔名兩欄 |
| 標註 | 13B | 🔶 | Phase 13 |  |
| 反向註解、從 PCB 反向註解 | 13B | ❌ |  |  |
| ERC（數量與 kicad-cli 一致） | 13B | 🔶 | Phase 13：12 個專案 × 2 種設定 | 另有 31 個合成原理圖對 kicad-cli 逐一比對（D12A-84）：`missing_input/bidi/power_pin`、`stacked_pin_name`、`ground_pin_not_ground`、`undefined_netclass` 已做；bus 類規則、`conflicting_netclasses`、`extra_units`、`unit_value_mismatch`、`simulation_model_issue`、`lib_symbol_mismatch` 未做；`pin_to_pin` 型別一致率約 85%；腳位衝突矩陣編輯器、排除未做；結果在非強制回應的 Electrical Rules Checker 視窗（D12A-38），版面不是 KiCad 的分頁 |
| 網路類別、匯流排別名、【v9】元件類別 | 13B | 🔶 | `sch-tools/groups.ts` (`matchNetClass`/`resolveBusAlias`) | 規則比對與別名展開完成；設定對話框待接 |
| 【v10】變體 | 13B | 🔶 | `sch-tools/variants.ts` (`VariantManager`) | 變體覆寫與元件解析完成；UI 選擇器待接 |
| 【v10】跳線 | 13B | 🔶 | `sch-tools/groups.ts` (`jumperPeers`) | 跳線腳位組解析完成 |
| DNP、不放入 BOM／電路板／位置檔、不參與模擬 | 13B | 🔶 | D12A-21 |  |
| DNP 標記：符號／圖紙變暗並畫 X（顏色、線寬、外框幾何依 KiCad 10.0.8 實測） | 12A | 🔶 | D12A-74；`sch-tools/dnp.test.ts`、`dnp-render.test.ts`；瀏覽器實測 | X 外框有 2–3 mil 的量測誤差；圖紙外擴是經驗值；庫符號文字不計入外框；選取時 X 不變亮 |
| 規則區域（rule_area）顯示與 Colors › Rule areas | 12A | ✅ | D12A-75、D12A-78；`dnp-render.test.ts`、`rule-area.test.ts` | 工具、選取與編輯見 13B 列 |
| 單一圖形物件旋轉／鏡射的樞紐（導線、折線、矩形、圓、弧、規則區域） | 13B | 🔶 | D12A-80；`rotate-pivot.test.ts`（對照 KiCad 實測存檔） | 文字方塊、Bezier、圖片、表格、圖紙、群組的單一物件樞紐未錄製；半格固定 0.635 mm |
| 畫布虛線／點線（線型 dash、dot、dash_dot、dash_dot_dot） | 13B | 🔶 | D12A-79；`dash.test.ts` | 樣式取自 kicad-cli SVG；圓與弧尚無 dash |
| 拖曳（G）時的 Drag net collisions 圓圈 | 12A | 🔶 | D12A-76；`drag-collision.test.ts`；瀏覽器實測 | 只在腳位新位置（KiCad 也在導線繞線轉角）；導線預覽不拉伸；兩個無名網路不算碰撞 |
| Colors › Hovered items 的畫法 | 12A | ❌ | D12A-77 | KiCad 10.0.8 四次錄製都看不到任何變化，沒有可重現的情境 |
| Net Navigator 面板：網路／圖紙／物件三層樹、點選跳到物件（必要時換圖紙）、過濾（Wildcard／Regex）、右鍵 Expand／Collapse All、右鍵畫布 Find in Net Navigator | 12A | 🔶 | D12A-72，瀏覽器實測 | 網路順序不同（KiCad 的順序無規律，WebOS 依字母）；點選會選取物件（KiCad 只移動游標）；Find in Net Inspector 停用 |
| 網路高亮（`` ` ``）、下一個網路項目（`Tab`）、選取節點 | 13B | ❌ |  |  |
| PCB 的選取連線（U，Select/Expand Connection） | 16 | ✅ | D16-7；rec-pcb65；`apps/pcb-editor/track-connect.ts`；`route.oracle.test.ts`（U 三段、udel1／udel2／uvia1／uvia2 的存檔） | 第一段到交叉點、過孔、焊盤；第二段經過過孔到焊盤；第三段經過焊盤（推定）；原理圖的選取連線不在這一項 |
| 網表輸出：OrcadPCB2、CADSTAR、PADS、Allegro | 13B | 🔶 | D12A-81；`netlist-formats.oracle.test.ts`：12 專案 × 4 格式與 kicad-cli 逐字比對 | 48 項中 45 項相同；Allegro `$PACKAGES` 在 3 個專案上 kicad-cli 少列幾個同名元件，規則未查明 |
| 網表輸出：KiCad S-expr、KiCad XML | 13B | 🔶 | D12A-82；`netlist-kicad.oracle.test.ts`：12 專案 × 2 格式與 kicad-cli 比對（24 項全過），Chromium 匯出對話框實測 | 多單元 `tstamps` 與堆疊腳位的順序（KiCad 內部走訪順序）正規化後才相同；video 的網路 `code` 偏移 117、multichannel 的 `Field42` 來源未查明 |
| 網表輸出：SPICE、SPICEMODEL | 13B | ❌ | 仍是舊的簡化版 | 需要模擬模型推斷，與 kicad-cli 輸出不同 |
| BOM | 13B | 🔶 | Phase 13：8 專案 × 4 選項與 kicad-cli 位元組相同 | 符號欄位表的 BOM 預設未做 |
| 繪圖輸出 PDF／SVG | 13B | 🔶 | Phase 13 | 文字與 kicad-cli 不完全相同；DXF、PostScript 未做 |
| 專案設定（Schematic Setup） | 13B | ❌ |  |  |
| 舊版 `.lib` 匯入與救援、HTTP 函式庫、封裝指定工具（CvPcb） | 13B | ❌ |  |  |
| 資料庫函式庫（ODBC） | 13B | 🚫 |  | 替代：eda-service 的 SQLite 來源或 HTTP 函式庫（PARITY §6，待核准） |

### 1.6 符號編輯器（13B，PARITY §4.4）

| 功能 | Phase | 狀態 | 驗收證據 | 備註 |
|---|---|---|---|---|
| 圖形、腳位、多單元／De Morgan、衍生符號、欄位、腳位表與貼上腳位表、庫管理 | 13B | 🔶 | Phase 13：144 腳 4 單元 MCU、223 個官方庫載入存檔位元組相同 | 13B 驗收未做 |
| 符號檢查器 | 13B | 🔶 | D12A-18 |  |
| 屬性面板（沒有選取時顯示符號本身；腳位、圖形、文字） | 13B | 🔶 | D12A-36；`apps/symbol-editor/props.test.ts`；瀏覽器實測 | 列照 KiCad 10.0.8 截圖；Corner Radius、Private 唯讀；選取欄位時的列未錄 |
| 屬性對話框（Pin、Graphic、Text、Text Box、Library Symbol Properties）、函式庫樹右鍵選單 | 13B | 🔶 | D12A-44；錄製 `kicad10/dialogs/symbol-editor/`；`apps/symbol-editor/dialogs.test.ts`；瀏覽器實測 | Embedded Files、Custom body styles、跳線腳位組、Edit Simulation Model、Private、Border 停用；欄位的 Edit Reference Field 對話框未做（畫布上不能選取欄位）；右鍵選單的 Pin／Unpin Library、Save As、Save Copy As、Import／Export、Bulk Edit Symbol Fields 停用 |
| 【v10】多個替代 body style | 13B | ❌ |  |  |
| 【v10】腳位表 CSV 匯入／匯出 | 13B | ✅ | `sym-editor/pinlist.ts` (`exportPinsCsv` + `parsePinList`) | CSV 匯出與匯入往返測試通過 |
| 【v10】跳線腳位組 | 13B | ❌ |  |  |
| 圖形頂點拖曳 | 13B | ❌ |  | Phase 13 缺口 |
| 匯入圖形（DXF／SVG） | 13B | ❌ |  |  |
| 電源符號（全域／本地） | 13B | ❌ |  |  |
| 嵌入字型 | 13B | ❌ |  |  |
| 與原理圖的「從函式庫更新」、`Ctrl+E` 雙向流程 | 13B | ❌ |  |  |

### 1.7 模擬器（13C，PARITY §4.3）

| 功能 | Phase | 狀態 | 驗收證據 | 備註 |
|---|---|---|---|---|
| ngspice（WASM、Worker） | 13C | ❌ |  | 授權與體積先評估 |
| 分析：OP、DC、AC、TRAN、Noise、S 參數、極零點、FFT | 13C | ❌ |  |  |
| 探針（`Shift+P`）、調整器（`Shift+T`）、量測、游標、多分頁圖表 | 13C | ❌ |  |  |
| 工作簿 `.wbk`、模型指定對話框 | 13C | ❌ |  |  |

### 1.8 封裝編輯器（14，PARITY §4.5）

| 功能 | Phase | 狀態 | 驗收證據 | 備註 |
|---|---|---|---|---|
| 焊盤、陣列、圖形、courtyard | 14 | 🔶 | `fp-editor/padstack.ts` + `apps/footprint-editor` | 焊盤、圖形繪製、自動 Courtyard 完成；陣列對話框待補 |
| 封裝精靈（R／C、SOIC、QFP、QFN、BGA、DIP、排針，IPC-7351） | 14 | ✅ | `fp-editor/wizards.ts` + `wizards.test.ts` | 0402–2512、SOIC、QFP、QFN、BGA、DIP、排針完成 |
| 3D 模型管理與預覽 | 14 | 🔶 | Phase 14（`@webos/model3d` + `apps/footprint-editor`） | STEP／WRL 轉換、快取、3D 檢視器視窗已接上；模型指派對話框待補 |
| padstack、自訂焊盤（`Ctrl+E`）、net tie、私有層 | 14 | 🔶 | `fp-editor/padstack.ts` + `padstack.test.ts` | Padstack／Net Tie／私有層資料模型與測試完成；編輯器 UI 待接 |
| 【v10】內層物件、【v10】跳線焊盤組 | 14 | 🔶 | `fp-editor/padstack.ts` + `padstack.test.ts` | 內層判斷與 `jumper_pad_groups` S-expr 往返完成 |
| 封裝檢查器、與函式庫比較、錨點、封裝選擇器（含 3D 預覽） | 14 | 🔶 | `fp-editor/padstack.ts` (`checkFootprint`/`diffFootprint`) | 檢查器已接上編輯器；封裝選擇器待接 |

### 1.9 PCB 編輯器（15，PARITY §4.6）

| 功能 | Phase | 狀態 | 驗收證據 | 備註 |
|---|---|---|---|---|
| 資料模型與連通性（eda-core） | 12 | ✅ | Phase 12：18 塊板的飛線數與 kicad-cli 相同 |  |
| 電路板檢視 | 10、15 | 🔶 | D15-1、D15-4；`pcb-core/scene.oracle.test.ts`（closeup 與 6 個變化、14 塊示範板、vme-wren、jetson 與 `kicad-cli pcb export svg` 逐層比對）、`board-canvas.test.ts`；Chromium 對照 rec-pcb 截圖 | `apps/pcb-editor` 的畫布（Canvas 2D 分批）；字型是 Helvetica 不是 Newstroke；小於 1.5 px 的文字不畫 |
| 選取與基本編輯（點選、框選、Selection Filter、移動、旋轉、翻面、刪除、復原、Properties、訊息面板、存檔順序） | 15 | 🔶 | D15-5、D15-6；`pcb-core/board-edit.oracle.test.ts`（67 個運算結果與 KiCad 逐位元組相同）、`board-select.test.ts`（錄製的點選、框選、旋轉中心與 11 個 GUI 操作的存檔）、`save-order.test.ts`；Chromium `pcb15c.cjs` | 標註的旋轉與翻面在 15-D；Properties 的 Net 不能改；移動中不能旋轉；復原後 uuid 不換（KiCad 會換） |
| 電路板設定（全部分頁，含【v10】調校設定檔、【v10】圖形化規則編輯器） | 15 | 🔶 | D15-22；`pcb-core/stackup.test.ts`（2／4／6 層預設疊層與 KiCad 逐位元組相同）、`apps/pcb-editor/project-file.test.ts`；Chromium 照 rec-pcb20／21 操作 23 個實驗並存檔，22 個與 KiCad 逐位元組相同，另一個是刻意差異 | 15-G1：18 頁讀寫（只寫開過的頁、疊層、銅層數、Text Variables 寫進板子、網路類別、自訂規則檢查）。尚未支援的按鈕先停用：Add User Defined Layer、增刪介電層、材料清單、Import Settings、Import colors、調校設定檔與元件類別的新增；圖形化規則編輯器未做 |
| 放置與排列（封裝、打包移動、陣列、相對定位、精確移動、翻面、鎖定、群組、【v10】設計區塊、【v9】多通道） | 15 | 🔶 | D15-25、D15-26、D15-27、D15-28；`apps/pcb-editor/placement.oracle.test.ts`（31 項，與 KiCad 10.0.8 存出的檔相同）、`pcb-core/multichannel.oracle.test.ts`（10 項）、`pcb-core/design-block.oracle.test.ts`（16 項）、`pcb-core/net-propagate.test.ts`、`eda-core/geom/stroke-font.test.ts`（文字排版外框 66 筆）；Chromium 照錄製操作 81 個實驗 | 15-H1：右鍵選單、Move Exactly、Position Relative To、Create Array、Align／Distribute、Lock、Duplicate、Swap、Pack and Move；15-H2：群組（建立、解散、加入、移出、進入／離開、巢狀、Group Properties、命名群組的標題列）、移動後走線與過孔跟著焊盤改網路、焊盤的 M 與拖曳、多選的訊息面板；15-H3a：多通道（產生規則區、Repeat Layout、規則區 Placement 頁，規則區的顯示、點選、Properties 與訊息面板）；15-H3b：設計區塊（面板、存成區塊、放置、連結群組的 Place／Save to Linked／Apply Design Block Layout、Properties／刪除／新庫／釘選，PCB 的 Preferences 有路徑與庫表管理）。預覽沒有格點 |
| 繪圖（含【v10】圓角矩形、條碼、網紋填充、精確點編輯；尺寸標註、匯入圖形） | 15 | 🔶 | D15-7～D15-11；`apps/pcb-editor/draw.gui.test.ts` 59 項（rec-pcb9～pcb12 的 59 個 KiCad 存檔）、`pcb-core/board-edit.oracle.test.ts`（dimlab 9 個運算）、`dimension.test.ts`、`barcode/kicad.test.ts`（205 個 kicad-cli 條碼符號）、`barcode.oracle.test.ts`、`table.test.ts`；Chromium `pcb15d.cjs`、`pcb15d2.cjs`（App 裡畫完存檔與 KiCad 相同） | 線、弧、矩形（含圓角）、圓、多邊形、貝茲、文字、文字方塊、覆銅／規則區域／非銅區、五種標註、點、條碼（五種碼制）、表格與它們的屬性對話框；Data Matrix 4/62 個符號內容不同（大小相同）；表格加減欄列與合併格子、匯入圖形、拖曳編輯點改形狀未做 |
| 覆銅（填充、熱釋放、孤島、【v9】覆銅管理器、挖空、合併） | 15 | 🔶 | D15-12～D15-15；`pcb-core/zone-fill.test.ts`（17 塊實驗板 298 個覆銅逐層對 pcbnew 重新填充的面積：每格 < 0.1%；closeup 與 14 塊範例板整塊 < 0.1%，最大 0.033%）、`eda-core/geom/stroke-font.test.ts`（570 個文字外框量測） | 填充（實心與網格、熱焊盤輻條、優先權、孤島、修角）與 Fill All／Unfill All（B／Ctrl+B，可復原、寫進檔案）完成；覆銅管理器、合併、Draft Fill／Unfill Selected、自動重新填充未做；很小的 zone（< 0.2 mm²）殘差到 2%，0.007 mm² 的淚滴 −19% |
| DRC（全部檢查、【v10】建議修正、排除） | 15 | 🔶 | `pcb-core/drc/` + `drc/drc.test.ts` + `apps/pcb-editor/drc-dialog.ts` | 15-F2b：DRC 對話框、畫布標記（位置與 KiCad 的排除鍵到 nm 相同，D15-21）、排除與嚴重度讀寫 .kicad_pro、報告的規則行；15-F1／F2a：23 種檢查（短路、走線交叉、間距、覆銅相交、未連接、懸空、環寬、孔徑、孔重疊、padstack、文字、封裝類型、銅與絲印對板邊、封裝外框重疊、孔在外框內）與排除清單，42 塊板逐筆對 kicad-cli（已知差異見 D15-18、D15-19）；絲印重疊、絲印壓銅、阻焊橋、連線寬度、長度與差動對、函式庫比對等類型，以及建議修正、Schematic Parity 還沒做 |
| 網路檢查器、約束解析、統計、測量、搜尋面板 | 15 | 🔶 | D15-24；`pcb-core/net-inspector.oracle.test.ts`（13 塊範例板 3492/3572 個網路的每一欄與 KiCad 相同、報告檔逐字相同）+ `apps/pcb-editor/net-inspector-pane.ts` | 15-G3：Net Inspector（篩選、排序、網路類別群組與自訂群組、欄位顯示、Time Domain、報告檔、網路高亮、改名／刪除／新增網路）完成；約束解析、統計、測量、搜尋面板未做 |
| 外觀面板、層透明度、高對比、非作用層模式、網路著色、飛線模式、翻轉視角、草圖走線 | 15 | 🔶 | D15-3；`apps/pcb-editor/frame.test.ts`；Chromium 對照 rec-pcb、rec-pcb4、rec-pcb5 | Layers／Objects／Nets 三個分頁、物件透明度、Inactive layers（Normal／Dim／Hide）、翻面、網路與網路類別的眼睛、Ratsnest display 已照錄製；Dim 的比例是推定；網路著色（Net colors）與草圖走線尚未畫 |
| Teardrop | 15 | 🔶 | D15-23；`pcb-core/teardrop.oracle.test.ts`（tdlab／tdlab2 的 13 種設定、8 塊範例板 3522/3740 個淚滴與 KiCad 完全相同；對話框 5 個實驗寫入的區塊逐字相同） | 15-G2：Edit › Edit Teardrops…（Set Teardrops）的移除、全部移除、以預設值或指定值加入、走線對走線、篩選完成；圓弧走線、自訂／梯形焊盤不做，Curved edges 是近似曲線；編輯走線後不會自動更新淚滴 |
| Preferences › PCB Editor（Display Options、Grids、Origins & Axes、Editing Options、Colors、Toolbars）與其效果 | 15 | 🔶 | D15-29；`kicad10/dialogs/preferences/pcb-*.txt`、`pcbnew-defaults.json`、`pcb-effects.md`（rec-pcb46～49）；`kicad-ui/grid-prefs.test.ts`、`color-theme.test.ts`、`shared-pages.test.ts`、`apps/pcb-editor/pcb-prefs.test.ts`；Chromium 照錄製 14 個實驗（六頁版面、Grid Settings 259×207、格線 Lines／Small crosses、三種游標、反轉座標軸、旋轉步進、New Theme、Toolbars、Ctrl 點擊） | 格點清單、快速格點（Alt+1／Alt+2）、依工具的覆寫格點、格點樣式與最小間距、格點畫在所有物件底下、三種游標、顯示原點與座標軸方向、Pad 編號與網路名稱、Pad clearance、Show page limits、旋轉步進、翻面方向、Esc 清除網路高亮、PCB 自己的色彩主題（115 項、示範板預覽）、四條工具列的自訂都已接上；走線上的網路名稱、track clearance 顯示、Constrain H/V/45、Arc editing／Track drag 模式、磁吸點、Ratsnest 選項、Courtyard 碰撞、自動重填覆銅、cross-probing 停用並在提示說明原因；具名格點與 X≠Y 格點不支援 |
| 手動佈線基本功能（Route Single Track、Place Vias、佈線中的飛線與移動時的即時飛線、Interactive Router Settings） | 15 | 🔶 | D15-33；rec-pcb52～54（`kicad10/dialogs/pcb-editor/routing.md`）；`apps/pcb-editor/route.oracle.test.ts`（28 個實驗的存檔與 KiCad 相同）；Chromium `pcb15i.cjs` 13 個存檔相同、畫面與 KiCad 截圖對照；16-0 的 `replay.cjs` 直接重播錄製腳本，28 個實驗存檔相同 | 繞行在 16-B（D16-2），推擠在 16-I（D16-9）；Min Clearance 只看自己的網路類別；設定存在瀏覽器 |
| PCB 的 Properties 面板與屬性對話框的座標跟著顯示原點與 X／Y 方向 | 15 | ✅ | D15-30；rec-pcb50（`pcb-effects.md` 座標一節）；`apps/shared/user-coords.test.ts`；Chromium `pcb15h4.cjs coords` 和 KiCad 截圖數值相同、輸入後存檔正確 | 封裝、焊盤、走線、過孔還沒有屬性對話框，只有 Properties 面板；封裝編輯器的座標方向見 Footprint Editor 偏好設定 |
| Preferences › Footprint Editor（九頁）與其效果 | 15 | 🔶 | D15-31；rec-pcb51、`kicad10/dialogs/preferences/fp-*.txt`、`pcb-effects.md`；`shared-pages.test.ts`、`grid-prefs.test.ts`、`color-theme.test.ts`、`user-layers.test.ts`、`fp-editor-prefs.test.ts`；Chromium `gap.cjs` 和 KiCad 截圖對照 | 焊盤間隙外框與 Use via color 停用；狀態列沒有 Z／dx／dy／dist／grid 欄；KiCad 套用後原點軸線消失的行為沒照做 |

### 1.10 互動式佈線與調校（16，PARITY §4.7）

| 功能 | Phase | 狀態 | 驗收證據 | 備註 |
|---|---|---|---|---|
| 單線、差分對、佈線選取項目、從另一端、嘗試完成 | 16 | ✅ | D15-33、D16-6、D16-10；rec-pcb52～54、rec-pcb64、rec-pcb71、rec-pcb72（`kicad10/dialogs/pcb-editor/routing.md`）；`apps/pcb-editor/route-tool.ts`、`diff-pair.ts`、`main.ts`；`route.oracle.test.ts`（rec-pcb64 20 個、rec-pcb71／72 21 個實驗的存檔與 KiCad 相同）；Chromium `replay.cjs` 41 個相同 | 單線見 15-I（D15-33）；Route Selected（Shift+X）、From Other End（Shift+E）、Attempt Finish Selected（Shift+F）、Route From Other End（Ctrl+E）、Attempt Finish（F）照 KiCad；差分對（6）的配對、出焊盤、收尾、過孔對、繞行、訊息面板、右鍵 Select Differential Pair Dimensions 與對話框照 KiCad；差分對的盲埋孔、微孔與推開別的線沒錄到 |
| 模式：高亮衝突、繞行、推擠；姿態、轉角模式、弧形走線 | 16 | 🔶 | D16-1、D16-2、D16-3；rec-pcb56～61（`kicad10/dialogs/pcb-editor/routing.md`）；`pcb-core/route-world.ts`、`walkaround.ts`、`corner.ts` + 測試、`apps/pcb-editor/route.oracle.test.ts`（39 個實驗的存檔與 KiCad 相同）；Chromium `replay.cjs` 40 個存檔相同、畫面對照 | Highlight collisions 照 KiCad（碰撞標示、不給放、Allow DRC violations、Free angle mode）；Walk around 照 KiCad 繞過焊盤、整排焊盤、走線、過孔，停在障礙物與板框前面，覆銅不算障礙；轉角模式 45／90／弧 45／弧 90（Ctrl+W 等、Ctrl+/）與 `(arc …)` 存檔照 KiCad（弧中點容許 1 nm）；KiCad 一邊滑一邊算時留下的起點小段（弧形模式、x2t 的三段）與 Highlight 時的先斜還不同；推擠見「推擠（Shove）」列；`router.ts` 的舊原型沒有接到佈線工具 |
| 過孔（通孔、盲埋孔、微孔）、選層打孔、換層、via 尺寸、線寬 | 16 | ✅ | D16-4、D16-5；rec-pcb62、rec-pcb63（`kicad10/dialogs/pcb-editor/routing.md`）；`apps/pcb-editor/route-tool.ts`、`layer-pair.ts`、`main.ts`；`route.oracle.test.ts`（68 個實驗的存檔與 KiCad 相同）；Chromium `replay.cjs` 68 個相同 | 線寬與過孔尺寸：W／Shift+W、'／\ 循環（佈線中第一下 W 照 KiCad 不換）、自動線寬、Q 的 Track and Via Dimensions 對話框、Track／Via 下拉、佈線選單（Select Track/Via Width 的勾選）照 KiCad；通孔、盲埋孔、微孔（V、Alt+Shift+V、Ctrl+V）的目標層與存檔、+／−／PgUp／PgDn 換層（四層、六層）、佈線中換層何時打孔、Select Layer（<、Alt+<、右鍵）、Select Copper Layer Pair 對話框與預設（`.kicad_pro` 的 `layer_pairs`）、Shift+V、工具列的層對圖示照 KiCad；停用的預設 Shift+V 是否跳過沒錄到（推定跳過） |
| 取消佈線、刪除整條、切斷走線、清理走線 | 16 | ✅ | D16-7；rec-pcb65、rec-pcb66（`kicad10/dialogs/pcb-editor/routing.md`）；`apps/pcb-editor/track-connect.ts`、`track-cleanup.ts`、`cleanup-dialog.ts`；`route.oracle.test.ts`（rec-pcb65 30 個實驗的存檔與 KiCad 相同、Build Changes 的清單）；Chromium `replay.cjs` 30 個相同 | Back（Unroute Segment）、右鍵 Unroute Selected、Shift+Del（Delete Full Track）、Break Track、Tools › Cleanup Tracks & Vias（七個清理項目、篩選、清單、Update PCB）照 KiCad；Refill zones 與清單點一列時在板上標示沒做；Filter by net／net class 沒有錄到 |
| 拖曳走線（D 45°、G 自由角度、選取工具按住拖） | 16 | ✅ | D16-8；rec-pcb67、rec-pcb68（`kicad10/dialogs/pcb-editor/routing.md`）；`apps/pcb-editor/track-drag.ts`；`route.oracle.test.ts`（28 個實驗的存檔與 KiCad 相同）；Chromium `replay.cjs` 28 個相同 | 拖一段、轉角、過孔，Walk around 繞過障礙物，Optimize entire track being dragged，右鍵與 Preferences 的 Track mouse-drag mode 照 KiCad；Shove 模式的 D 推開旁邊的線（16-I）；拖封裝帶走線沒做 |
| 推擠（Shove：推走線、推過孔、回彈、拖曳時推擠） | 16 | ✅ | D16-9；rec-pcb69、rec-pcb70（`kicad10/dialogs/pcb-editor/routing.md`）；`apps/pcb-editor/track-shove.ts`；`route.oracle.test.ts`（12 個實驗的存檔與 KiCad 相同）；Chromium `replay.cjs` 12 個相同、推擠中畫面對照 | 連鎖推擠與整理、推過孔、焊盤繞過、Shove vias、回彈、D 拖曳推擠照 KiCad；被推的線卡在焊盤時繞法不同（sstop）、沒有網路的線頭吸到別的線端點時不移動端點（sv100／sv105）、座標差 1～3 nm；Jump over obstacles 錄不到差別 |
| 長度調校（單線、差分對長度與偏移）、【v10】時域調校、【v10】調校設定檔 | 16 | ✅ | D16-11、D16-12、D16-13；rec-pcb73～80（`kicad10/dialogs/pcb-editor/routing.md`）；`apps/pcb-editor/length-tune.ts`、`tune-ui.ts`、`bs-tuning.ts`、`pcb-core/tuning-profile.ts`、`drc/check-length.ts`；`route.oracle.test.ts`（rec-pcb73～78 43 個、rec-pcb80 4 個實驗存檔和 KiCad 相同）、`tuning-profile.oracle.test.ts`（設定檔讀寫、Net Inspector 時域報告、延遲變體、DRC length／skew 和 KiCad 相同） | 單線（7）、差分對（8）、偏移（9）、Target Length／Target Delay、Tuning Pattern Properties、選取／編輯／Update All；Board Setup › Tuning Profiles 與 Net Classes 的 Tuning Profile；Net Inspector 的 Time Domain；DRC length／skew。沒做：設定檔的 ⟳ 阻抗計算、DRC 的 `A.fromTo()`、選取後的編輯把手（D16-11） |
| Phase 16 驗收：在真實板子上重佈與調校、效能 | 16 | ✅ | D16-14；`apps/pcb-editor/route-accept.test.ts`（video 54 條、cm5_minima 逃逸 15 條、DPHY 五對、調校 6 條：全部佈完、DRC 和原板相同、DPHY 逐段和原板相同、移動 p95 < 50 ms）；瀏覽器佈 DPHY 五對、存檔逐段和原板相同；kicad-cli 對佈好與調校後的板子 DRC 逐筆相同、長度與延遲相同（`kicad10/dialogs/pcb-editor/routing.md`） | Walk around 把圓角焊盤照直角外擴（比 DRC 保守，D16-2 只錄到矩形焊盤）；調校放不下時不放蛇形（推定） |
| 4–32 層、盲埋孔與微孔 | 16 | 🔶 | `eda-core` + `pcb-core/setup.ts` | 疊層支援 2–32 層 |
| Freerouting（選配） | 16 | 🚫 | 使用者 2026-12-10 決定先移除（PLAN Phase 16） | `pcb-core/freerouting.ts` 是之前的 DSN／SES 雛形，沒有接到介面；Specctra 的匯出與匯入在 Phase 17、18 照 KiCad 重做 |

### 1.11 3D 檢視器（14、18，PARITY §4.8）

| 功能 | Phase | 狀態 | 驗收證據 | 備註 |
|---|---|---|---|---|
| 模型載入與檢視（STEP／WRL、旋轉、剖面、量測） | 14 | 🔶 | Phase 14 | 超過約 10 MB 的 STEP 轉不了（PARITY §6） |
| 板子疊層（板厚、銅、阻焊、絲印、表面處理）＋元件模型 | 14、18 | ❌ |  |  |
| 光線追蹤模式 | 18 | ❌ |  |  |
| 視角快捷鍵、依類型顯示／隱藏模型、板色預設、匯出圖片、cross-probing | 14、18 | ❌ |  |  |
| 3Dconnexion SpaceMouse | 18 | 🚫 |  | 替代：WebHID（選配，Chromium，PARITY §6） |

### 1.12 製造輸出與 Jobsets（18，PARITY §4.9）

| 功能 | Phase | 狀態 | 驗收證據 | 備註 |
|---|---|---|---|---|
| 全部輸出（暫以 `kicad-cli`：Gerber、鑽孔、位置、BOM、PDF／SVG、STEP 等） | 10 | 🔶 | Phase 10 | 原生輸出未做 |
| 原生繪圖輸出（Gerber X2、PDF、SVG、DXF、PostScript） | 18 | ❌ |  |  |
| 鑽孔、元件位置、IPC-D-356、IPC-2581、ODB++、GenCAD、IDF、VRML、DSN、Hyperlynx、STEP 等、【v10】3D PDF | 18 | ❌ |  |  |
| 【v9】Jobsets（`.kicad_jobset`） | 18 | ❌ |  |  |

### 1.13 Gerber 檢視器（18，PARITY §4.10）

| 功能 | Phase | 狀態 | 驗收證據 | 備註 |
|---|---|---|---|---|
| Gerber／鑽孔檢視、`.gbrjob`、D-code 列表、X2 屬性、層排序、匯出到 PCB | 18 | ❌ |  |  |

### 1.14 匯入（17，PARITY §4.11）

| 功能 | Phase | 狀態 | 驗收證據 | 備註 |
|---|---|---|---|---|
| EasyEDA（Std／Pro／LCSC） | 17 | ❌ |  |  |
| Altium、CADSTAR、EAGLE、Fabmaster、【v10】Allegro、【v10】PADS、【v10】gEDA／Lepton、LTspice | 17 | ❌ |  |  |
| 舊版 KiCad、Specctra SES、網表、DXF／SVG 圖形 | 17 | ❌ |  |  |

### 1.15 其他工具（18A，PARITY §4.12）

| 功能 | Phase | 狀態 | 驗收證據 | 備註 |
|---|---|---|---|---|
| PCB 計算機（全部分頁） | 18A | ❌ |  |  |
| 圖片轉換器（向量化自行實作，不用 potrace） | 18A | ❌ |  |  |
| 圖框編輯器（`.kicad_wks`） | 18A | ❌ |  |  |
| PCM（套件庫、安裝函式庫／主題／外掛） | 18A | ❌ |  |  |
| IPC API、Pyodide 外掛（kipy 相容層） | 18A | ❌ |  |  |
| SWIG `pcbnew` 模組、需要原生套件的外掛 | 18A | 🚫 |  | 不支援（PARITY §6） |

## 2. 選單項目

<!-- BEGIN GENERATED（web/packages/kicad-ui/status.test.ts，請勿手動編輯） -->

| 視窗 | Phase | 選單項目 | 🔶 已接上 | ❌ |
|---|---|---|---|---|
| 2.1 專案管理器 | 12A | 93 | 31 | 62 |
| 2.2 原理圖編輯器 | 13B | 175 | 81 | 94 |
| 2.3 原理圖右鍵選單（14 種物件的聯集） | 13B | 119 | 100 | 19 |
| 2.4 符號編輯器 | 13B | 108 | 40 | 68 |
| 2.5 符號瀏覽器 | 13B | 14 | 0 | 14 |
| 2.6 模擬器 | 13C | 84 | 0 | 84 |
| 2.7 封裝編輯器 | 14 | 130 | 47 | 83 |
| 2.8 封裝瀏覽器 | 14 | 13 | 0 | 13 |
| 2.9 3D 檢視器 | 14、18 | 85 | 0 | 85 |
| 2.10 PCB 編輯器 | 15、16 | 205 | 69 | 136 |
| 2.11 PCB 編輯器右鍵選單（13 種選取的聯集） | 15 | 149 | 91 | 58 |
| 2.12 Gerber 檢視器 | 18 | 87 | 0 | 87 |
| 2.13 圖框編輯器 | 18A | 81 | 0 | 81 |
| 2.14 圖片轉換器 | 18A | 55 | 0 | 55 |
| 2.15 PCB 計算機 | 18A | 55 | 0 | 55 |

### 2.1 專案管理器

Phase 12A；記錄：`kicad10/project-manager.md`。已遷移到 KiCad 框架（`apps/kicad-project`）。

| 選單項目 | 鍵 | 狀態 | 動作名稱 | 備註 |
|---|---|---|---|---|
| File › New Project... | `Ctrl+N` | 🔶 | `common.Control.new` |  |
| File › Clone Project from Repository... |  | ❌ |  | 尚未對應動作 |
| File › Open Demo Project... |  | 🔶 |  | 依目前狀態產生 |
| File › Open Project... | `Ctrl+O` | 🔶 | `common.Control.open` |  |
| File › New Jobset File... |  | ❌ |  | 尚未對應動作 |
| File › Open Jobset File... |  | ❌ |  | 尚未對應動作 |
| File › Close Project |  | 🔶 |  | 依目前狀態產生 |
| File › Restore Project from Local History... |  | ❌ |  | 尚未對應動作 |
| File › Save As… | `Ctrl+Shift+S` | 🔶 | `common.Control.saveAs` |  |
| File › Import Non-KiCad Project... › Altium Project... |  | ❌ |  | 尚未對應動作 |
| File › Import Non-KiCad Project... › CADSTAR Project... |  | ❌ |  | 尚未對應動作 |
| File › Import Non-KiCad Project... › EAGLE Project... |  | ❌ |  | 尚未對應動作 |
| File › Import Non-KiCad Project... › EasyEDA (JLCEDA) Std Backup... |  | ❌ |  | 尚未對應動作 |
| File › Import Non-KiCad Project... › EasyEDA (JLCEDA) Pro Project... |  | ❌ |  | 尚未對應動作 |
| File › Import Non-KiCad Project... › PADS Project... |  | ❌ |  | 尚未對應動作 |
| File › Import Non-KiCad Project... › gEDA / Lepton EDA Project... |  | ❌ |  | 尚未對應動作 |
| File › Archive Project... |  | 🔶 |  | 依目前狀態產生 |
| File › Unarchive Project... |  | 🔶 |  | 依目前狀態產生 |
| File › Quit | `Ctrl+Q` | 🔶 | `common.Control.quit` |  |
| Edit › Cut | `Ctrl+X` | 🔶 | `common.Interactive.cut` |  |
| Edit › Copy | `Ctrl+C` | 🔶 | `common.Interactive.copy` |  |
| Edit › Paste | `Ctrl+V` | 🔶 | `common.Interactive.paste` |  |
| View › Panels › Local History |  | ❌ |  | 尚未對應動作 |
| View › Refresh | `F5` | 🔶 | `common.Control.zoomRedraw` |  |
| View › Open Text Editor |  | 🔶 | `common.Control.openWithTextEditor` |  |
| View › Browse Project Files |  | 🔶 | `common.Control.openDirectory` |  |
| Tools › Schematic Editor | `Ctrl+E` | 🔶 |  | 依目前狀態產生 |
| Tools › Symbol Editor | `Ctrl+L` | 🔶 | `common.Control.showSymbolEditor` |  |
| Tools › PCB Editor | `Ctrl+P` | 🔶 |  | 依目前狀態產生 |
| Tools › Footprint Editor | `Ctrl+F` | 🔶 | `common.Control.showFootprintEditor` |  |
| Tools › Gerber Viewer | `Ctrl+G` | ❌ |  | 尚未對應動作 |
| Tools › Image Converter | `Ctrl+B` | ❌ |  | 尚未對應動作 |
| Tools › Calculator Tools |  | ❌ | `common.Control.showCalculatorTools` | 尚未實作 |
| Tools › Drawing Sheet Editor | `Ctrl+Y` | ❌ |  | 尚未對應動作 |
| Tools › Plugin and Content Manager | `Ctrl+M` | ❌ |  | 尚未對應動作 |
| Tools › Edit Local File... |  | 🔶 |  | 依目前狀態產生 |
| Preferences › Configure Paths… |  | 🔶 | `common.SuiteControl.configurePaths` |  |
| Preferences › Manage Symbol Libraries… |  | 🔶 | `common.SuiteControl.showSymbolLibTable` |  |
| Preferences › Manage Footprint Libraries... |  | 🔶 | `common.SuiteControl.showFootprintLibTable` |  |
| Preferences › Manage Design Block Libraries... |  | 🔶 | `common.SuiteControl.showDesignBLockLibTable` |  |
| Preferences › Preferences... | `Ctrl+,` | 🔶 | `common.SuiteControl.openPreferences` |  |
| Preferences › Set Language › Default |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › العربية |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › فارسی |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Bahasa Indonesia |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Български |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Català |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Čeština |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Dansk |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Deutsch |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Ελληνικά |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Eesti |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › English |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Español |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Español (Latinoamericano) |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Français |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › עברית |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › हिन्दी |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Hrvatski |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 한국어 |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Italiano |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Latviešu |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Lietuvių |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Magyar |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Nederlands |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Norsk Bokmål |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 日本語 |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › ქართული |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › ภาษาไทย |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Polski |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Português |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Português (Brasil) |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Română |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Русский |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Српски |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Slovenčina |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Slovenščina |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Suomi |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Svenska |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Tiếng Việt |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › தமிழ் |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › తెలుగు |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Türkçe |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Українська |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 简体中文 |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 繁體中文 |  | ❌ |  | 尚未對應動作 |
| Help › Help |  | 🔶 | `common.SuiteControl.help` |  |
| Help › Getting Started with KiCad |  | 🔶 | `common.SuiteControl.gettingStarted` |  |
| Help › List Hotkeys... | `Ctrl+F1` | 🔶 | `common.SuiteControl.listHotKeys` |  |
| Help › Get Involved |  | 🔶 | `common.SuiteControl.getInvolved` |  |
| Help › Donate |  | 🔶 | `common.SuiteControl.donate` |  |
| Help › Report Bug |  | 🔶 | `common.SuiteControl.reportBug` |  |
| Help › About KiCad |  | 🔶 | `common.SuiteControl.about` |  |

### 2.2 原理圖編輯器

Phase 13B；記錄：`kicad10/schematic-editor.md`。已遷移到 KiCad 框架（`apps/schematic`）。

| 選單項目 | 鍵 | 狀態 | 動作名稱 | 備註 |
|---|---|---|---|---|
| File › New... | `Ctrl+N` | ❌ | `common.Control.new` | 尚未實作 |
| File › Open... | `Ctrl+O` | 🔶 | `common.Control.open` |  |
| File › Open Recent › No Files |  | ❌ |  | 尚未對應動作 |
| File › Open Recent › Clear Recent Files |  | ❌ |  | 尚未對應動作 |
| File › Save | `Ctrl+S` | 🔶 | `common.Control.save` |  |
| File › Save As… | `Ctrl+Shift+S` | 🔶 | `common.Control.saveAs` |  |
| File › Revert |  | ❌ | `common.Control.revert` | 尚未實作 |
| File › Import › Non-KiCad Schematic... |  | ❌ | `eeschema.EditorControl.importNonKicadSchematic` | 尚未實作 |
| File › Import › Footprint Assignments... |  | ❌ | `eeschema.EditorControl.importFPAssignments` | 尚未實作 |
| File › Import › Graphics... |  | ❌ | `eeschema.EditorControl.importGraphics` | 尚未實作 |
| File › Export › Drawing to Clipboard |  | ❌ | `eeschema.EditorControl.drawSheetOnClipboard` | 尚未實作 |
| File › Export › Netlist... |  | 🔶 | `eeschema.EditorControl.exportNetlist` |  |
| File › Export › Symbols... |  | ❌ | `eeschema.EditorControl.exportSymbolsToLibrary` | 尚未實作 |
| File › Schematic Setup... |  | 🔶 | `eeschema.EditorControl.schematicSetup` |  |
| File › Page Settings... |  | 🔶 | `common.Control.pageSettings` |  |
| File › Print... | `Ctrl+P` | ❌ | `common.Control.print` | 尚未實作 |
| File › Plot... |  | 🔶 | `common.Control.plot` |  |
| File › Quit | `Ctrl+Q` | 🔶 | `common.Control.quit` |  |
| Edit › Undo | `Ctrl+Z` | 🔶 | `common.Interactive.undo` |  |
| Edit › Redo | `Ctrl+Y` | 🔶 | `common.Interactive.redo` |  |
| Edit › Cut | `Ctrl+X` | 🔶 | `common.Interactive.cut` |  |
| Edit › Copy | `Ctrl+C` | 🔶 | `common.Interactive.copy` |  |
| Edit › Copy as Text | `Ctrl+Shift+C` | 🔶 | `common.Interactive.copyAsText` |  |
| Edit › Paste | `Ctrl+V` | 🔶 | `common.Interactive.paste` |  |
| Edit › Paste Special... | `Ctrl+Shift+V` | 🔶 | `common.Interactive.pasteSpecial` |  |
| Edit › Delete | `Del` | 🔶 | `common.Interactive.delete` |  |
| Edit › Select All | `Ctrl+A` | 🔶 | `common.Interactive.selectAll` |  |
| Edit › Unselect All | `Ctrl+Shift+A` | 🔶 | `common.Interactive.unselectAll` |  |
| Edit › Find | `Ctrl+F` | 🔶 | `common.Interactive.find` |  |
| Edit › Find and Replace | `Ctrl+Alt+F` | 🔶 | `common.Interactive.findAndReplace` |  |
| Edit › Interactive Delete Tool |  | ❌ | `common.Interactive.deleteTool` | 尚未實作 |
| Edit › Edit Text & Graphics Properties... |  | ❌ | `eeschema.InteractiveEdit.editTextAndGraphics` | 尚未實作 |
| Edit › Change Symbols... |  | ❌ | `eeschema.InteractiveEdit.changeSymbols` | 尚未實作 |
| Edit › Edit Sheet Page Number... |  | 🔶 | `eeschema.EditorControl.editPageNumber` |  |
| Edit › Attributes › Exclude from Simulation |  | 🔶 | `eeschema.EditorControl.setExcludeFromSimulation` |  |
| Edit › Attributes › Exclude from Bill of Materials |  | 🔶 | `eeschema.EditorControl.setExcludeFromBOM` |  |
| Edit › Attributes › Exclude from Board |  | 🔶 | `eeschema.EditorControl.setExcludeFromBoard` |  |
| Edit › Attributes › Exclude from Position Files |  | 🔶 | `eeschema.EditorControl.setExcludeFromPosFiles` |  |
| Edit › Attributes › Do not Populate |  | 🔶 | `eeschema.EditorControl.setDNP` |  |
| View › Panels › Properties |  | 🔶 | `common.Control.showProperties` |  |
| View › Panels › Search | `Ctrl+G` | 🔶 | `common.Interactive.search` |  |
| View › Panels › Hierarchy Navigator | `Ctrl+H` | 🔶 | `eeschema.EditorTool.showHierarchy` |  |
| View › Panels › Net Navigator |  | 🔶 | `eeschema.EditorControl.showNetNavigator` |  |
| View › Panels › Design Blocks |  | 🔶 | `eeschema.SchDesignBlockControl.showDesignBlockPanel` |  |
| View › Panels › Remote Symbols |  | ❌ |  | 尚未對應動作 |
| View › Symbol Library Browser |  | ❌ | `common.Control.showSymbolBrowser` | 尚未實作 |
| View › Zoom In |  | 🔶 | `common.Control.zoomInCenter` |  |
| View › Zoom Out |  | 🔶 | `common.Control.zoomOutCenter` |  |
| View › Zoom to Fit | `Home` | 🔶 | `common.Control.zoomFitScreen` |  |
| View › Zoom to All Objects | `Ctrl+Home` | 🔶 | `common.Control.zoomFitObjects` |  |
| View › Zoom to Selected Objects |  | 🔶 | `common.Control.zoomFitSelection` |  |
| View › Zoom to Selection Area | `Ctrl+F5` | 🔶 | `common.Control.zoomTool` |  |
| View › Refresh | `F5` | 🔶 | `common.Control.zoomRedraw` |  |
| View › Navigate Back | `Alt+Left` | 🔶 | `eeschema.NavigateTool.back` |  |
| View › Navigate Up | `Alt+Up` | 🔶 | `eeschema.NavigateTool.up` |  |
| View › Navigate Forward | `Alt+Right` | 🔶 | `eeschema.NavigateTool.forward` |  |
| View › Previous Sheet | `PgUp` | 🔶 | `eeschema.NavigateTool.previous` |  |
| View › Next Sheet | `PgDn` | 🔶 | `eeschema.NavigateTool.next` |  |
| View › Show Hidden Pins |  | 🔶 | `eeschema.EditorControl.showHiddenPins` |  |
| View › Show Hidden Fields |  | 🔶 | `eeschema.EditorControl.showHiddenFields` |  |
| View › Show Directive Labels |  | 🔶 | `eeschema.EditorControl.showDirectiveLabels` |  |
| View › Show ERC Errors |  | 🔶 | `eeschema.EditorControl.showERCErrors` |  |
| View › Show ERC Warnings |  | 🔶 | `eeschema.EditorControl.showERCWarnings` |  |
| View › Show ERC Exclusions |  | 🔶 | `eeschema.EditorControl.showERCExclusions` |  |
| View › Mark items excluded from simulation |  | ❌ | `eeschema.EditorControl.markSimExclusions` | 尚未實作 |
| View › Show OP Voltages |  | ❌ | `eeschema.EditorControl.showOperatingPointVoltages` | 尚未實作 |
| View › Show OP Currents |  | ❌ | `eeschema.EditorControl.showOperatingPointCurrents` | 尚未實作 |
| View › Show Pin Alternate Icons |  | ❌ |  | 尚未對應動作 |
| Place › Place Symbols | `A` | 🔶 | `eeschema.InteractiveDrawing.placeSymbol` |  |
| Place › Place Power Symbols | `P` | 🔶 | `eeschema.InteractiveDrawing.placePowerSymbol` |  |
| Place › Draw Wires | `W` | 🔶 | `eeschema.InteractiveDrawingLineWireBus.drawWires` |  |
| Place › Draw Buses | `B` | 🔶 | `eeschema.InteractiveDrawingLineWireBus.drawBuses` |  |
| Place › Place Wire to Bus Entries | `Z` | 🔶 | `eeschema.InteractiveDrawing.placeBusWireEntry` |  |
| Place › Place No Connect Flags | `Q` | 🔶 | `eeschema.InteractiveDrawing.placeNoConnect` |  |
| Place › Place Junctions | `J` | 🔶 | `eeschema.InteractiveDrawing.placeJunction` |  |
| Place › Place Net Labels | `L` | 🔶 | `eeschema.InteractiveDrawing.placeLabel` |  |
| Place › Place Global Labels | `Ctrl+L` | 🔶 | `eeschema.InteractiveDrawing.placeGlobalLabel` |  |
| Place › Place Directive Labels |  | 🔶 | `eeschema.InteractiveDrawing.placeClassLabel` |  |
| Place › Draw Rule Areas |  | 🔶 | `eeschema.InteractiveDrawing.drawRuleArea` |  |
| Place › Place Hierarchical Labels | `H` | 🔶 | `eeschema.InteractiveDrawing.placeHierarchicalLabel` |  |
| Place › Draw Hierarchical Sheets | `S` | 🔶 | `eeschema.InteractiveDrawing.drawSheet` |  |
| Place › Place Pins from Sheet |  | ❌ | `eeschema.InteractiveDrawing.placeSheetPin` | 尚未實作 |
| Place › Sync All Sheet Pins... |  | ❌ | `eeschema.InteractiveDrawing.syncAllSheetsPins` | 尚未實作 |
| Place › Import Sheet... |  | ❌ | `eeschema.InteractiveDrawing.importSheet` | 尚未實作 |
| Place › Draw Text | `T` | 🔶 | `eeschema.InteractiveDrawing.placeSchematicText` |  |
| Place › Draw Text Boxes |  | 🔶 | `eeschema.InteractiveDrawing.drawTextBox` |  |
| Place › Draw Tables |  | 🔶 | `eeschema.InteractiveDrawing.drawTable` |  |
| Place › Draw Rectangles |  | 🔶 | `eeschema.InteractiveDrawing.drawRectangle` |  |
| Place › Draw Circles |  | 🔶 | `eeschema.InteractiveDrawing.drawCircle` |  |
| Place › Draw Arcs |  | 🔶 | `eeschema.InteractiveDrawing.drawArc` |  |
| Place › Draw Bezier Curve |  | 🔶 | `eeschema.InteractiveDrawing.drawBezier` |  |
| Place › Draw Lines | `I` | 🔶 | `eeschema.InteractiveDrawingLineWireBus.drawLines` |  |
| Place › Place Images |  | 🔶 | `eeschema.InteractiveDrawing.placeImage` |  |
| Inspect › Show Bus Syntax Help |  | ❌ | `eeschema.InspectionTool.showBusSyntaxHelp` | 尚未實作 |
| Inspect › Electrical Rules Checker |  | 🔶 | `eeschema.InspectionTool.runERC` |  |
| Inspect › Previous Marker |  | 🔶 | `common.Checker.prevMarker` |  |
| Inspect › Next Marker |  | 🔶 | `common.Checker.nextMarker` |  |
| Inspect › Exclude Marker |  | ❌ | `common.Checker.excludeMarker` | 尚未實作 |
| Inspect › Compare Symbol with Library |  | ❌ | `eeschema.InspectionTool.diffSymbol` | 尚未實作 |
| Inspect › Simulator |  | ❌ | `eeschema.EditorControl.showSimulator` | 尚未實作 |
| Tools › Update PCB from Schematic… |  | ❌ | `common.Control.updatePcbFromSchematic` | 尚未實作 |
| Tools › Switch to PCB Editor |  | ❌ | `eeschema.EditorControl.showPcbNew` | 尚未實作 |
| Tools › Calculator Tools |  | ❌ | `common.Control.showCalculatorTools` | 尚未實作 |
| Tools › Symbol Editor |  | ❌ | `common.Control.showSymbolEditor` | 尚未實作 |
| Tools › Update Symbols from Library... |  | ❌ | `eeschema.InteractiveEdit.updateSymbols` | 尚未實作 |
| Tools › Rescue Symbols... |  | ❌ | `eeschema.EditorControl.rescueSymbols` | 尚未實作 |
| Tools › Remap Legacy Library Symbols... |  | ❌ | `eeschema.EditorControl.remapSymbols` | 尚未實作 |
| Tools › Bulk Edit Symbol Fields... |  | ❌ | `eeschema.EditorControl.editSymbolFields` | 尚未實作 |
| Tools › Bulk Edit Symbol Library Links... |  | ❌ | `eeschema.EditorControl.editSymbolLibraryLinks` | 尚未實作 |
| Tools › Annotate Schematic... |  | 🔶 | `eeschema.EditorControl.annotate` |  |
| Tools › Increment Annotations From... |  | ❌ | `eeschema.EditorControl.incrementAnnotations` | 尚未實作 |
| Tools › Assign Footprints... |  | ❌ | `eeschema.EditorControl.assignFootprints` | 尚未實作 |
| Tools › Generate Bill of Materials... |  | 🔶 | `eeschema.EditorControl.generateBOM` |  |
| Tools › Generate Legacy Bill of Materials... |  | ❌ | `eeschema.EditorControl.generateBOMLegacy` | 尚未實作 |
| Tools › Update Schematic from PCB... |  | ❌ | `common.Control.updateSchematicFromPCB` | 尚未實作 |
| Tools › Variants › Add Design Variant... |  | ❌ | `eeschema.EditorControl.addVariant` | 尚未實作 |
| Tools › Variants › Remove Design Variant... |  | ❌ | `eeschema.EditorControl.removeVariant` | 尚未實作 |
| Tools › Variants › Edit Variant Description... |  | ❌ | `eeschema.EditorControl.editVariantDescription` | 尚未實作 |
| Tools › Refresh Plugins |  | ❌ | `common.API.pluginsReload` | 尚未實作 |
| Preferences › Configure Paths… |  | 🔶 | `common.SuiteControl.configurePaths` |  |
| Preferences › Manage Symbol Libraries… |  | 🔶 | `common.SuiteControl.showSymbolLibTable` |  |
| Preferences › Manage Design Block Libraries... |  | 🔶 | `common.SuiteControl.showDesignBLockLibTable` |  |
| Preferences › Preferences... | `Ctrl+,` | 🔶 | `common.SuiteControl.openPreferences` |  |
| Preferences › Set Language › Default |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › العربية |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › فارسی |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Bahasa Indonesia |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Български |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Català |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Čeština |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Dansk |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Deutsch |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Ελληνικά |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Eesti |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › English |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Español |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Español (Latinoamericano) |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Français |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › עברית |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › हिन्दी |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Hrvatski |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 한국어 |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Italiano |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Latviešu |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Lietuvių |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Magyar |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Nederlands |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Norsk Bokmål |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 日本語 |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › ქართული |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › ภาษาไทย |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Polski |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Português |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Português (Brasil) |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Română |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Русский |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Српски |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Slovenčina |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Slovenščina |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Suomi |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Svenska |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Tiếng Việt |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › தமிழ் |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › తెలుగు |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Türkçe |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Українська |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 简体中文 |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 繁體中文 |  | ❌ |  | 尚未對應動作 |
| Help › Help |  | ❌ | `common.SuiteControl.help` | 尚未實作 |
| Help › Getting Started with KiCad |  | ❌ | `common.SuiteControl.gettingStarted` | 尚未實作 |
| Help › List Hotkeys... | `Ctrl+F1` | 🔶 | `common.SuiteControl.listHotKeys` |  |
| Help › Get Involved |  | ❌ | `common.SuiteControl.getInvolved` | 尚未實作 |
| Help › Donate |  | ❌ | `common.SuiteControl.donate` | 尚未實作 |
| Help › Report Bug |  | ❌ | `common.SuiteControl.reportBug` | 尚未實作 |
| Help › About KiCad |  | ❌ | `common.SuiteControl.about` | 尚未實作 |

### 2.3 原理圖右鍵選單（14 種物件的聯集）

Phase 13B；記錄：`kicad10/schematic-context-*.md`。已遷移到 KiCad 框架（`apps/schematic`）。

| 選單項目 | 鍵 | 狀態 | 動作名稱 | 備註 |
|---|---|---|---|---|
| Draw Wires | `W` | 🔶 | `eeschema.InteractiveDrawingLineWireBus.drawWires` | 1 種物件 |
| Draw Buses | `B` | 🔶 | `eeschema.InteractiveDrawingLineWireBus.drawBuses` | 1 種物件 |
| Leave Sheet |  | 🔶 | `eeschema.NavigateTool.leaveSheet` | 19 種物件 |
| Paste | `Ctrl+V` | 🔶 | `common.Interactive.paste` | 19 種物件 |
| Paste Special... | `Ctrl+Shift+V` | 🔶 | `common.Interactive.pasteSpecial` | 19 種物件 |
| Duplicate | `Ctrl+D` | 🔶 | `common.Interactive.duplicate` | 19 種物件 |
| Select All | `Ctrl+A` | 🔶 | `common.Interactive.selectAll` | 19 種物件 |
| Unselect All | `Ctrl+Shift+A` | 🔶 | `common.Interactive.unselectAll` | 19 種物件 |
| Zoom › Zoom: 0.05 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 0.07 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 0.10 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 0.15 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 0.20 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 0.30 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 0.50 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 0.70 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 1.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 1.50 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 2.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 3.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 4.50 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 6.50 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 10.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 15.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 20.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 30.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 45.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 65.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 100.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › Grid Origin... |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 100 mils (2.54 mm) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 50 mils (1.27 mm) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 25 mils (0.635 mm) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 10 mils (0.254 mm) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Select/Expand Connection | `Ctrl+4` | ❌ | `eeschema.InteractiveSelection.SelectConnection` | 尚未實作；11 種物件 |
| Grouping › Group Items |  | 🔶 | `common.Interactive.group` | 18 種物件 |
| Grouping › Ungroup Items |  | 🔶 | `common.Interactive.ungroup` | 18 種物件 |
| Grouping › Add Items |  | ❌ | `common.Interactive.addToGroup` | 尚未實作；18 種物件 |
| Grouping › Remove Items |  | ❌ | `common.Interactive.removeFromGroup` | 尚未實作；18 種物件 |
| Select on PCB |  | 🔶 | `eeschema.EditorControl.selectOnPCB` | 4 種物件 |
| Move | `M` | 🔶 | `eeschema.InteractiveMove.move` | 18 種物件 |
| Drag | `G` | 🔶 | `eeschema.InteractiveMove.drag` | 18 種物件 |
| Align Items to Grid |  | 🔶 | `eeschema.AlignToGrid` | 18 種物件 |
| Transform Selection › Rotate Counterclockwise | `R` | 🔶 | `eeschema.InteractiveEdit.rotateCCW` | 18 種物件 |
| Transform Selection › Rotate Clockwise | `Shift+R` | 🔶 | `eeschema.InteractiveEdit.rotateCW` | 18 種物件 |
| Transform Selection › Mirror Vertically | `Y` | 🔶 | `eeschema.InteractiveEdit.mirrorV` | 18 種物件 |
| Transform Selection › Mirror Horizontally | `X` | 🔶 | `eeschema.InteractiveEdit.mirrorH` | 18 種物件 |
| Attributes › Exclude from Simulation |  | 🔶 | `eeschema.EditorControl.setExcludeFromSimulation` | 4 種物件 |
| Attributes › Exclude from Bill of Materials |  | 🔶 | `eeschema.EditorControl.setExcludeFromBOM` | 4 種物件 |
| Attributes › Exclude from Board |  | 🔶 | `eeschema.EditorControl.setExcludeFromBoard` | 4 種物件 |
| Attributes › Exclude from Position Files |  | 🔶 | `eeschema.EditorControl.setExcludeFromPosFiles` | 3 種物件 |
| Attributes › Do not Populate |  | 🔶 | `eeschema.EditorControl.setDNP` | 4 種物件 |
| Properties… | `E` | 🔶 | `eeschema.InteractiveEdit.properties` | 16 種物件 |
| Edit Main Fields › Edit Reference Designator... | `U` | 🔶 | `eeschema.InteractiveEdit.editReference` | 2 種物件 |
| Edit Main Fields › Edit Value… | `V` | 🔶 | `eeschema.InteractiveEdit.editValue` | 2 種物件 |
| Edit Main Fields › Edit Footprint… | `F` | 🔶 | `eeschema.InteractiveEdit.editFootprint` | 2 種物件 |
| Autoplace Fields | `O` | ❌ | `eeschema.InteractiveEdit.autoplaceFields` | 尚未實作；8 種物件 |
| Edit with Symbol Editor | `Ctrl+E` | 🔶 | `eeschema.EditorControl.editWithSymbolEditor` | 3 種物件 |
| Change Symbol... |  | ❌ | `eeschema.InteractiveEdit.changeSymbol` | 尚未實作；3 種物件 |
| Update Symbol... |  | ❌ | `eeschema.InteractiveEdit.updateSymbol` | 尚未實作；3 種物件 |
| Show Datasheet | `D` | 🔶 | `common.Control.showDatasheet` | 2 種物件 |
| Cut | `Ctrl+X` | 🔶 | `common.Interactive.cut` | 18 種物件 |
| Copy | `Ctrl+C` | 🔶 | `common.Interactive.copy` | 18 種物件 |
| Delete | `Del` | 🔶 | `common.Interactive.delete` | 18 種物件 |
| Symbol Unit › A (already placed) |  | 🔶 |  | 依目前狀態產生；1 種物件 |
| Symbol Unit › B |  | 🔶 |  | 依目前狀態產生；1 種物件 |
| Symbol Unit › C |  | 🔶 |  | 依目前狀態產生；1 種物件 |
| Symbol Unit › D |  | 🔶 |  | 依目前狀態產生；1 種物件 |
| Symbol Unit › E |  | 🔶 |  | 依目前狀態產生；1 種物件 |
| Symbol Unit › Place unit B |  | 🔶 |  | 依目前狀態產生；1 種物件 |
| Symbol Unit › Place unit C |  | 🔶 |  | 依目前狀態產生；1 種物件 |
| Symbol Unit › Place unit D |  | 🔶 |  | 依目前狀態產生；1 種物件 |
| Symbol Unit › Place unit E |  | 🔶 |  | 依目前狀態產生；1 種物件 |
| Body Style › Standard |  | 🔶 |  | 依目前狀態產生；1 種物件 |
| Body Style › Alternate |  | 🔶 |  | 依目前狀態產生；1 種物件 |
| Place Junctions | `J` | 🔶 | `eeschema.InteractiveDrawing.placeJunction` | 2 種物件 |
| Place Net Labels | `L` | 🔶 | `eeschema.InteractiveDrawing.placeLabel` | 2 種物件 |
| Place Directive Labels |  | 🔶 | `eeschema.InteractiveDrawing.placeClassLabel` | 2 種物件 |
| Place Global Labels | `Ctrl+L` | 🔶 | `eeschema.InteractiveDrawing.placeGlobalLabel` | 2 種物件 |
| Place Hierarchical Labels | `H` | 🔶 | `eeschema.InteractiveDrawing.placeHierarchicalLabel` | 2 種物件 |
| Break |  | 🔶 | `eeschema.InteractiveEdit.breakWire` | 2 種物件 |
| Slice |  | ❌ | `eeschema.InteractiveEdit.slice` | 尚未實作；2 種物件 |
| Assign Netclass... |  | ❌ | `eeschema.InteractiveEdit.assignNetclass` | 尚未實作；7 種物件 |
| Find in Net Navigator |  | 🔶 | `eeschema.InteractiveEdit.findNetInInspector` | 7 種物件 |
| Unfold from Bus › Bus has no members |  | ❌ |  | 尚未對應動作；1 種物件 |
| Change To › Change to Directive Label |  | 🔶 | `eeschema.InteractiveEdit.toCLabel` | 4 種物件 |
| Change To › Change to Hierarchical Label |  | 🔶 | `eeschema.InteractiveEdit.toHLabel` | 4 種物件 |
| Change To › Change to Global Label |  | 🔶 | `eeschema.InteractiveEdit.toGLabel` | 4 種物件 |
| Change To › Change to Text |  | 🔶 | `eeschema.InteractiveEdit.toText` | 4 種物件 |
| Change To › Change to Text Box |  | ❌ | `eeschema.InteractiveEdit.toTextBox` | 尚未實作；5 種物件 |
| Copy as Text | `Ctrl+Shift+C` | 🔶 | `common.Interactive.copyAsText` | 9 種物件 |
| Change To › Change to Label |  | 🔶 | `eeschema.InteractiveEdit.toLabel` | 4 種物件 |
| Enter Sheet |  | 🔶 | `eeschema.NavigateTool.enterSheet` | 1 種物件 |
| Place Pins from Sheet |  | ❌ | `eeschema.InteractiveDrawing.placeSheetPin` | 尚未實作；1 種物件 |
| Autoplace All Sheet Pins |  | ❌ | `eeschema.InteractiveDrawing.autoplaceAllSheetPins` | 尚未實作；1 種物件 |
| Sync Selected Sheet Pins... |  | 🔶 | `eeschema.InteractiveDrawing.syncSheetPins` | 1 種物件 |
| Edit Sheet Page Number... |  | 🔶 | `eeschema.EditorControl.editPageNumber` | 1 種物件 |
| Select Column(s) |  | 🔶 | `common.InteractiveSelection.SelectColumns` | 3 種物件 |
| Select Row(s) |  | 🔶 | `common.InteractiveSelection.Rows` | 3 種物件 |
| Select Table |  | 🔶 | `common.InteractiveSelection.SelectTable` | 3 種物件 |
| Add Row Above |  | 🔶 | `common.TableEditor.addRowAbove` | 3 種物件 |
| Add Row Below |  | 🔶 | `common.TableEditor.addRowBelow` | 3 種物件 |
| Add Column Before |  | 🔶 | `common.TableEditor.addColBefore` | 3 種物件 |
| Add Column After |  | 🔶 | `common.TableEditor.addColAfter` | 3 種物件 |
| Delete Row(s) |  | 🔶 | `common.TableEditor.deleteRows` | 3 種物件 |
| Delete Column(s) |  | 🔶 | `common.TableEditor.deleteColumns` | 3 種物件 |
| Edit Table... | `Ctrl+E` | 🔶 | `pcbnew.TableEditor.editTable` | 3 種物件 |
| Export Table to CSV... |  | 🔶 | `common.TableEditor.exportTableCSV` | 3 種物件 |
| Align › Align to Left |  | ❌ | `eeschema.Align.alignLeft` | 尚未實作；1 種物件 |
| Align › Align to Horizontal Center |  | ❌ | `eeschema.Align.alignCenterX` | 尚未實作；1 種物件 |
| Align › Align to Right |  | ❌ | `eeschema.Align.alignRight` | 尚未實作；1 種物件 |
| Align › Align to Top |  | ❌ | `eeschema.Align.alignTop` | 尚未實作；1 種物件 |
| Align › Align to Vertical Center |  | ❌ | `eeschema.Align.alignCenterY` | 尚未實作；1 種物件 |
| Align › Align to Bottom |  | ❌ | `eeschema.Align.alignBottom` | 尚未實作；1 種物件 |
| Merge Cells |  | 🔶 | `common.TableEditor.mergeCells` | 1 種物件 |
| Unmerge Cells |  | 🔶 | `common.TableEditor.unmergeCell` | 1 種物件 |
| Enter Group |  | ❌ | `common.Interactive.groupEnter` | 尚未實作；1 種物件 |
| Place Linked Design Block |  | 🔶 | `eeschema.InteractiveDrawing.placeLinkedDesignBlock` | 1 種物件 |
| Save to Linked Design Block |  | 🔶 | `eeschema.InteractiveDrawing.saveToLinkedDesignBlock` | 1 種物件 |

### 2.4 符號編輯器

Phase 13B；記錄：`kicad10/symbol-editor.md`。已遷移到 KiCad 框架（`apps/symbol-editor`）。

| 選單項目 | 鍵 | 狀態 | 動作名稱 | 備註 |
|---|---|---|---|---|
| File › New Library… |  | 🔶 | `common.Control.newLibrary` |  |
| File › Add Library… |  | 🔶 | `common.Control.addLibrary` |  |
| File › Save Library As... | `Ctrl+Shift+S` | 🔶 | `eeschema.SymbolLibraryControl.saveLibraryAs` |  |
| File › New Symbol... | `Ctrl+N` | 🔶 | `eeschema.SymbolLibraryControl.newSymbol` |  |
| File › Edit Library Symbol... | `Ctrl+Shift+E` | ❌ |  | 尚未對應動作 |
| File › Save | `Ctrl+S` | 🔶 | `common.Control.save` |  |
| File › Save As… |  | ❌ | `eeschema.SymbolLibraryControl.saveSymbolAs` | 尚未實作 |
| File › Save Copy As... |  | ❌ | `eeschema.SymbolLibraryControl.saveSymbolCopyAs` | 尚未實作 |
| File › Save All |  | 🔶 | `common.Control.saveAll` |  |
| File › Revert |  | 🔶 | `common.Control.revert` |  |
| File › Import › Symbol... |  | ❌ | `eeschema.SymbolLibraryControl.importSymbol` | 尚未實作 |
| File › Import › Graphics... |  | ❌ |  | 尚未對應動作 |
| File › Export › Symbol... |  | ❌ | `eeschema.SymbolLibraryControl.exportSymbol` | 尚未實作 |
| File › Export › View as PNG... |  | 🔶 | `eeschema.SymbolLibraryControl.exportSymbolView` |  |
| File › Export › Symbol as SVG... |  | ❌ | `eeschema.SymbolLibraryControl.exportSymbolAsSVG` | 尚未實作 |
| File › Symbol Properties... |  | 🔶 | `eeschema.InteractiveEdit.symbolProperties` |  |
| File › Close | `Ctrl+W` | 🔶 | `common.Control.close` |  |
| Edit › Undo | `Ctrl+Z` | 🔶 | `common.Interactive.undo` |  |
| Edit › Redo | `Ctrl+Y` | 🔶 | `common.Interactive.redo` |  |
| Edit › Cut | `Ctrl+X` | 🔶 | `common.Interactive.cut` |  |
| Edit › Copy | `Ctrl+C` | 🔶 | `common.Interactive.copy` |  |
| Edit › Copy as Text | `Ctrl+Shift+C` | ❌ | `common.Interactive.copyAsText` | 尚未實作 |
| Edit › Paste | `Ctrl+V` | 🔶 | `common.Interactive.paste` |  |
| Edit › Delete | `Del` | 🔶 | `common.Interactive.delete` |  |
| Edit › Duplicate | `Ctrl+D` | 🔶 | `common.Interactive.duplicate` |  |
| Edit › Select All | `Ctrl+A` | 🔶 | `common.Interactive.selectAll` |  |
| Edit › Unselect All | `Ctrl+Shift+A` | 🔶 | `common.Interactive.unselectAll` |  |
| Edit › Find | `Ctrl+F` | ❌ | `common.Interactive.find` | 尚未實作 |
| Edit › Find and Replace | `Ctrl+Alt+F` | ❌ | `common.Interactive.findAndReplace` | 尚未實作 |
| Edit › Pin Table... |  | 🔶 | `eeschema.InteractiveEdit.pinTable` |  |
| Edit › Update Symbol Fields... |  | ❌ | `eeschema.SymbolLibraryControl.updateSymbolFields` | 尚未實作 |
| View › Panels › Properties |  | 🔶 | `common.Control.showProperties` |  |
| View › Panels › Library Tree |  | 🔶 | `common.Control.showLibraryTree` |  |
| View › Symbol Library Browser |  | ❌ | `common.Control.showSymbolBrowser` | 尚未實作 |
| View › Zoom In |  | 🔶 | `common.Control.zoomInCenter` |  |
| View › Zoom Out |  | 🔶 | `common.Control.zoomOutCenter` |  |
| View › Zoom to Fit | `Home` | 🔶 | `common.Control.zoomFitScreen` |  |
| View › Zoom to Selection Area | `Ctrl+F5` | ❌ | `common.Control.zoomTool` | 尚未實作 |
| View › Refresh | `F5` | 🔶 | `common.Control.zoomRedraw` |  |
| View › Show Hidden Pins |  | 🔶 | `eeschema.SymbolLibraryControl.showHiddenPins` |  |
| View › Show Hidden Fields |  | 🔶 | `eeschema.SymbolLibraryControl.showHiddenFields` |  |
| View › Show Pin Alternate Icons |  | ❌ | `eeschema.EditorControl.togglePinAltIcons` | 尚未實作 |
| Place › Draw Pins | `P` | 🔶 | `eeschema.SymbolDrawing.placeSymbolPin` |  |
| Place › Draw Text |  | 🔶 | `eeschema.SymbolDrawing.placeSymbolText` |  |
| Place › Draw Text Boxes |  | ❌ | `eeschema.SymbolDrawing.drawSymbolTextBox` | 尚未實作 |
| Place › Draw Rectangles |  | 🔶 | `eeschema.InteractiveDrawing.drawRectangle` |  |
| Place › Draw Circles |  | 🔶 | `eeschema.InteractiveDrawing.drawCircle` |  |
| Place › Draw Arcs |  | 🔶 | `eeschema.InteractiveDrawing.drawArc` |  |
| Place › Draw Bezier Curve |  | 🔶 | `eeschema.InteractiveDrawing.drawBezier` |  |
| Place › Draw Lines |  | 🔶 | `eeschema.SymbolDrawing.drawSymbolLines` |  |
| Place › Draw Polygons |  | 🔶 | `eeschema.SymbolDrawing.drawSymbolPolygon` |  |
| Inspect › Show Datasheet | `D` | 🔶 | `common.Control.showDatasheet` |  |
| Inspect › Symbol Checker |  | 🔶 | `eeschema.InspectionTool.checkSymbol` |  |
| Preferences › Configure Paths… |  | ❌ | `common.SuiteControl.configurePaths` | 尚未實作 |
| Preferences › Manage Symbol Libraries… |  | ❌ | `common.SuiteControl.showSymbolLibTable` | 尚未實作 |
| Preferences › Preferences... | `Ctrl+,` | 🔶 | `common.SuiteControl.openPreferences` |  |
| Preferences › Set Language › Default |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › العربية |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › فارسی |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Bahasa Indonesia |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Български |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Català |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Čeština |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Dansk |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Deutsch |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Ελληνικά |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Eesti |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › English |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Español |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Español (Latinoamericano) |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Français |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › עברית |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › हिन्दी |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Hrvatski |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 한국어 |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Italiano |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Latviešu |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Lietuvių |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Magyar |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Nederlands |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Norsk Bokmål |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 日本語 |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › ქართული |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › ภาษาไทย |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Polski |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Português |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Português (Brasil) |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Română |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Русский |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Српски |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Slovenčina |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Slovenščina |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Suomi |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Svenska |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Tiếng Việt |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › தமிழ் |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › తెలుగు |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Türkçe |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Українська |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 简体中文 |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 繁體中文 |  | ❌ |  | 尚未對應動作 |
| Help › Help |  | ❌ | `common.SuiteControl.help` | 尚未實作 |
| Help › Getting Started with KiCad |  | ❌ | `common.SuiteControl.gettingStarted` | 尚未實作 |
| Help › List Hotkeys... | `Ctrl+F1` | 🔶 | `common.SuiteControl.listHotKeys` |  |
| Help › Get Involved |  | ❌ | `common.SuiteControl.getInvolved` | 尚未實作 |
| Help › Donate |  | ❌ | `common.SuiteControl.donate` | 尚未實作 |
| Help › Report Bug |  | ❌ | `common.SuiteControl.reportBug` | 尚未實作 |
| Help › About KiCad |  | ❌ | `common.SuiteControl.about` | 尚未實作 |

### 2.5 符號瀏覽器

Phase 13B；記錄：`kicad10/symbol-library-browser.md`。尚未有使用 KiCad 框架的 App，全部 ❌。

| 選單項目 | 鍵 | 狀態 |
|---|---|---|
| File › Close | `Ctrl+W` | ❌ |
| View › Zoom In |  | ❌ |
| View › Zoom Out |  | ❌ |
| View › Zoom to Fit | `Home` | ❌ |
| View › Refresh | `F5` | ❌ |
| View › Show Pin Electrical Types |  | ❌ |
| View › Show Pin Numbers |  | ❌ |
| Help › Help |  | ❌ |
| Help › Getting Started with KiCad |  | ❌ |
| Help › List Hotkeys... | `Ctrl+F1` | ❌ |
| Help › Get Involved |  | ❌ |
| Help › Donate |  | ❌ |
| Help › Report Bug |  | ❌ |
| Help › About KiCad |  | ❌ |

### 2.6 模擬器

Phase 13C；記錄：`kicad10/simulator.md`。尚未有使用 KiCad 框架的 App，全部 ❌。

| 選單項目 | 鍵 | 狀態 |
|---|---|---|
| File › New Analysis Tab... | `Ctrl+N` | ❌ |
| File › Open Workbook... | `Ctrl+O` | ❌ |
| File › Save Workbook | `Ctrl+S` | ❌ |
| File › Save Workbook As... | `Ctrl+Shift+S` | ❌ |
| File › Export Current Plot as PNG... |  | ❌ |
| File › Export Current Plot as CSV... |  | ❌ |
| File › Export Current Plot to Clipboard |  | ❌ |
| File › Export Current Plot to Schematic |  | ❌ |
| File › Close | `Ctrl+W` | ❌ |
| View › Show Simulation Side Panel |  | ❌ |
| View › Show Simulation Console Panel |  | ❌ |
| View › Undo Last Zoom |  | ❌ |
| View › Redo Last Zoom |  | ❌ |
| View › Zoom In |  | ❌ |
| View › Zoom Out |  | ❌ |
| View › Zoom In Horizontally |  | ❌ |
| View › Zoom Out Horizontally |  | ❌ |
| View › Zoom In Vertically |  | ❌ |
| View › Zoom Out Vertically |  | ❌ |
| View › Zoom to Fit | `Home` | ❌ |
| View › Show Grid |  | ❌ |
| View › Show Legend |  | ❌ |
| View › Dotted Current/Phase |  | ❌ |
| View › Dark Mode Plots |  | ❌ |
| Simulation › New Analysis Tab... | `Ctrl+N` | ❌ |
| Simulation › Edit Analysis Tab... |  | ❌ |
| Simulation › Run Simulation | `R` | ❌ |
| Simulation › Probe Schematic... | `Shift+P` | ❌ |
| Simulation › Add Tuned Value... | `Shift+T` | ❌ |
| Simulation › User-defined Signals... |  | ❌ |
| Simulation › Show SPICE Netlist |  | ❌ |
| Preferences › Preferences... | `Ctrl+,` | ❌ |
| Preferences › Set Language › Default |  | ❌ |
| Preferences › Set Language › العربية |  | ❌ |
| Preferences › Set Language › فارسی |  | ❌ |
| Preferences › Set Language › Bahasa Indonesia |  | ❌ |
| Preferences › Set Language › Български |  | ❌ |
| Preferences › Set Language › Català |  | ❌ |
| Preferences › Set Language › Čeština |  | ❌ |
| Preferences › Set Language › Dansk |  | ❌ |
| Preferences › Set Language › Deutsch |  | ❌ |
| Preferences › Set Language › Ελληνικά |  | ❌ |
| Preferences › Set Language › Eesti |  | ❌ |
| Preferences › Set Language › English |  | ❌ |
| Preferences › Set Language › Español |  | ❌ |
| Preferences › Set Language › Español (Latinoamericano) |  | ❌ |
| Preferences › Set Language › Français |  | ❌ |
| Preferences › Set Language › עברית |  | ❌ |
| Preferences › Set Language › हिन्दी |  | ❌ |
| Preferences › Set Language › Hrvatski |  | ❌ |
| Preferences › Set Language › 한국어 |  | ❌ |
| Preferences › Set Language › Italiano |  | ❌ |
| Preferences › Set Language › Latviešu |  | ❌ |
| Preferences › Set Language › Lietuvių |  | ❌ |
| Preferences › Set Language › Magyar |  | ❌ |
| Preferences › Set Language › Nederlands |  | ❌ |
| Preferences › Set Language › Norsk Bokmål |  | ❌ |
| Preferences › Set Language › 日本語 |  | ❌ |
| Preferences › Set Language › ქართული |  | ❌ |
| Preferences › Set Language › ภาษาไทย |  | ❌ |
| Preferences › Set Language › Polski |  | ❌ |
| Preferences › Set Language › Português |  | ❌ |
| Preferences › Set Language › Português (Brasil) |  | ❌ |
| Preferences › Set Language › Română |  | ❌ |
| Preferences › Set Language › Русский |  | ❌ |
| Preferences › Set Language › Српски |  | ❌ |
| Preferences › Set Language › Slovenčina |  | ❌ |
| Preferences › Set Language › Slovenščina |  | ❌ |
| Preferences › Set Language › Suomi |  | ❌ |
| Preferences › Set Language › Svenska |  | ❌ |
| Preferences › Set Language › Tiếng Việt |  | ❌ |
| Preferences › Set Language › தமிழ் |  | ❌ |
| Preferences › Set Language › తెలుగు |  | ❌ |
| Preferences › Set Language › Türkçe |  | ❌ |
| Preferences › Set Language › Українська |  | ❌ |
| Preferences › Set Language › 简体中文 |  | ❌ |
| Preferences › Set Language › 繁體中文 |  | ❌ |
| Help › Help |  | ❌ |
| Help › Getting Started with KiCad |  | ❌ |
| Help › List Hotkeys... | `Ctrl+F1` | ❌ |
| Help › Get Involved |  | ❌ |
| Help › Donate |  | ❌ |
| Help › Report Bug |  | ❌ |
| Help › About KiCad |  | ❌ |

### 2.7 封裝編輯器

Phase 14；記錄：`kicad10/footprint-editor.md`。已遷移到 KiCad 框架（`apps/footprint-editor`）。

| 選單項目 | 鍵 | 狀態 | 動作名稱 | 備註 |
|---|---|---|---|---|
| File › New Library… |  | 🔶 | `common.Control.newLibrary` |  |
| File › Add Library… |  | 🔶 | `common.Control.addLibrary` |  |
| File › New Footprint | `Ctrl+N` | 🔶 | `pcbnew.ModuleEditor.newFootprint` |  |
| File › Create Footprint... |  | 🔶 | `pcbnew.ModuleEditor.createFootprint` |  |
| File › Edit Library Footprint… | `Ctrl+Shift+E` | ❌ |  | 尚未對應動作 |
| File › Save | `Ctrl+S` | 🔶 | `common.Control.save` |  |
| File › Save As… | `Ctrl+Shift+S` | 🔶 | `common.Control.saveAs` |  |
| File › Revert |  | 🔶 | `common.Control.revert` |  |
| File › Import › Footprint... |  | 🔶 | `pcbnew.ModuleEditor.importFootprint` |  |
| File › Import › Graphics... |  | ❌ |  | 尚未對應動作 |
| File › Export › Footprint... |  | 🔶 | `pcbnew.ModuleEditor.exportFootprint` |  |
| File › Export › View as PNG... |  | ❌ |  | 尚未對應動作 |
| File › Footprint Properties... |  | 🔶 | `pcbnew.ModuleEditor.footprintProperties` |  |
| File › Print... | `Ctrl+P` | ❌ |  | 尚未對應動作 |
| File › Close | `Ctrl+W` | 🔶 | `common.Control.close` |  |
| Edit › Undo | `Ctrl+Z` | 🔶 | `common.Interactive.undo` |  |
| Edit › Redo | `Ctrl+Y` | 🔶 | `common.Interactive.redo` |  |
| Edit › Cut | `Ctrl+X` | 🔶 | `common.Interactive.cut` |  |
| Edit › Copy | `Ctrl+C` | 🔶 | `common.Interactive.copy` |  |
| Edit › Paste | `Ctrl+V` | 🔶 | `common.Interactive.paste` |  |
| Edit › Delete | `Del` | 🔶 | `common.Interactive.delete` |  |
| Edit › Duplicate | `Ctrl+D` | 🔶 | `common.Interactive.duplicate` |  |
| Edit › Select › Select All | `Ctrl+A` | 🔶 | `common.Interactive.selectAll` |  |
| Edit › Select › Unselect All | `Ctrl+Shift+A` | 🔶 | `common.Interactive.unselectAll` |  |
| Edit › Edit Text & Graphics Properties... |  | 🔶 | `pcbnew.GlobalEdit.editTextAndGraphics` |  |
| Edit › Pad Table... |  | 🔶 | `pcbnew.ModuleEditor.padTable` |  |
| Edit › Default Pad Properties… |  | 🔶 | `pcbnew.PadTool.defaultPadProperties` |  |
| Edit › Renumber Pads… |  | 🔶 | `pcbnew.PadTool.enumeratePads` |  |
| Edit › Grid Origin... |  | 🔶 | `common.Control.editGridOrigin` |  |
| View › Panels › Properties |  | 🔶 | `common.Control.showProperties` |  |
| View › Panels › Library Tree |  | 🔶 | `common.Control.showLibraryTree` |  |
| View › Panels › Appearance |  | 🔶 | `pcbnew.Control.showLayersManager` |  |
| View › Footprint Library Browser |  | ❌ | `common.Control.showFootprintBrowser` | 尚未實作 |
| View › 3D Viewer | `Alt+3` | 🔶 | `common.Control.show3DViewer` |  |
| View › Zoom In |  | 🔶 | `common.Control.zoomInCenter` |  |
| View › Zoom Out |  | 🔶 | `common.Control.zoomOutCenter` |  |
| View › Zoom to Fit | `Home` | 🔶 | `common.Control.zoomFitScreen` |  |
| View › Zoom to Selection Area | `Ctrl+F5` | ❌ |  | 尚未對應動作 |
| View › Refresh | `F5` | 🔶 | `common.Control.zoomRedraw` |  |
| View › Drawing Mode › Sketch Pads |  | ❌ |  | 尚未對應動作 |
| View › Drawing Mode › Sketch Graphic Items |  | ❌ |  | 尚未對應動作 |
| View › Drawing Mode › Sketch Text Items |  | ❌ |  | 尚未對應動作 |
| View › Contrast Mode › Inactive Layer View Mode |  | ❌ |  | 尚未對應動作 |
| View › Contrast Mode › Decrease Layer Opacity | `{` | ❌ |  | 尚未對應動作 |
| View › Contrast Mode › Increase Layer Opacity | `}` | ❌ |  | 尚未對應動作 |
| View › Flip Board View |  | ❌ |  | 尚未對應動作 |
| Place › Add Pad |  | 🔶 | `pcbnew.PadTool.placePad` |  |
| Place › Draw Rule Areas | `Ctrl+Shift+K` | ❌ |  | 尚未對應動作 |
| Place › Draw Lines | `Ctrl+Shift+L` | 🔶 | `pcbnew.InteractiveDrawing.line` |  |
| Place › Draw Arcs | `Ctrl+Shift+A` | 🔶 | `pcbnew.InteractiveDrawing.arc` |  |
| Place › Draw Rectangles |  | 🔶 | `pcbnew.InteractiveDrawing.rectangle` |  |
| Place › Draw Circles | `Ctrl+Shift+C` | 🔶 | `pcbnew.InteractiveDrawing.circle` |  |
| Place › Draw Polygons | `Ctrl+Shift+P` | 🔶 | `pcbnew.InteractiveDrawing.graphicPolygon` |  |
| Place › Draw Bezier Curve | `Ctrl+Shift+B` | ❌ |  | 尚未對應動作 |
| Place › Place Reference Images |  | ❌ |  | 尚未對應動作 |
| Place › Draw Text | `Ctrl+Shift+T` | 🔶 | `pcbnew.InteractiveDrawing.text` |  |
| Place › Draw Text Boxes |  | ❌ |  | 尚未對應動作 |
| Place › Draw Tables |  | ❌ |  | 尚未對應動作 |
| Place › Place Point |  | ❌ |  | 尚未對應動作 |
| Place › Add Barcode |  | ❌ |  | 尚未對應動作 |
| Place › Draw Orthogonal Dimensions | `Ctrl+Shift+H` | ❌ |  | 尚未對應動作 |
| Place › Draw Aligned Dimensions |  | ❌ |  | 尚未對應動作 |
| Place › Draw Center Dimensions |  | ❌ |  | 尚未對應動作 |
| Place › Draw Radial Dimensions |  | ❌ |  | 尚未對應動作 |
| Place › Draw Leaders |  | ❌ |  | 尚未對應動作 |
| Place › Place the Footprint Anchor | `Ctrl+Shift+N` | ❌ | `pcbnew.InteractiveDrawing.setAnchor` | 尚未實作 |
| Place › Grid Origin |  | 🔶 | `common.Control.gridSetOrigin` |  |
| Place › Reset Grid Origin |  | 🔶 | `common.Control.gridResetOrigin` |  |
| Inspect › Measure Tool | `Ctrl+Shift+M` | ❌ | `common.Interactive.measureTool` | 尚未實作 |
| Inspect › Footprint Checker |  | 🔶 | `pcbnew.ModuleEditor.checkFootprint` |  |
| Inspect › Show Datasheet | `D` | ❌ | `common.Control.showDatasheet` | 尚未實作 |
| Tools › Load footprint from current PCB |  | ❌ |  | 尚未對應動作 |
| Tools › Insert footprint into PCB |  | ❌ |  | 尚未對應動作 |
| Tools › Cleanup Graphics... |  | 🔶 | `pcbnew.GlobalEdit.cleanupGraphics` |  |
| Tools › Repair Footprint |  | 🔶 | `pcbnew.ModuleEditor.repairFootprint` |  |
| Preferences › Configure Paths… |  | ❌ |  | 尚未對應動作 |
| Preferences › Manage Footprint Libraries... |  | ❌ |  | 尚未對應動作 |
| Preferences › Preferences... | `Ctrl+,` | 🔶 | `common.SuiteControl.openPreferences` |  |
| Preferences › Set Language › Default |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › العربية |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › فارسی |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Bahasa Indonesia |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Български |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Català |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Čeština |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Dansk |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Deutsch |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Ελληνικά |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Eesti |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › English |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Español |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Español (Latinoamericano) |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Français |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › עברית |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › हिन्दी |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Hrvatski |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 한국어 |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Italiano |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Latviešu |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Lietuvių |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Magyar |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Nederlands |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Norsk Bokmål |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 日本語 |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › ქართული |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › ภาษาไทย |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Polski |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Português |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Português (Brasil) |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Română |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Русский |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Српски |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Slovenčina |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Slovenščina |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Suomi |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Svenska |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Tiếng Việt |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › தமிழ் |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › తెలుగు |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Türkçe |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Українська |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 简体中文 |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 繁體中文 |  | ❌ |  | 尚未對應動作 |
| Help › Help |  | ❌ |  | 尚未對應動作 |
| Help › Getting Started with KiCad |  | ❌ |  | 尚未對應動作 |
| Help › List Hotkeys... | `Ctrl+F1` | 🔶 | `common.SuiteControl.listHotKeys` |  |
| Help › Get Involved |  | ❌ |  | 尚未對應動作 |
| Help › Donate |  | ❌ |  | 尚未對應動作 |
| Help › Report Bug |  | ❌ |  | 尚未對應動作 |
| Help › About KiCad |  | ❌ |  | 尚未對應動作 |

### 2.8 封裝瀏覽器

Phase 14；記錄：`kicad10/footprint-library-browser.md`。尚未有使用 KiCad 框架的 App，全部 ❌。

| 選單項目 | 鍵 | 狀態 |
|---|---|---|
| File › Close | `Ctrl+W` | ❌ |
| View › Zoom In |  | ❌ |
| View › Zoom Out |  | ❌ |
| View › Zoom to Fit | `Home` | ❌ |
| View › Refresh | `F5` | ❌ |
| View › 3D Viewer | `Alt+3` | ❌ |
| Help › Help |  | ❌ |
| Help › Getting Started with KiCad |  | ❌ |
| Help › List Hotkeys... | `Ctrl+F1` | ❌ |
| Help › Get Involved |  | ❌ |
| Help › Donate |  | ❌ |
| Help › Report Bug |  | ❌ |
| Help › About KiCad |  | ❌ |

### 2.9 3D 檢視器

Phase 14、18；記錄：`kicad10/3d-viewer.md`。尚未有使用 KiCad 框架的 App，全部 ❌。

| 選單項目 | 鍵 | 狀態 |
|---|---|---|
| File › Export Image... |  | ❌ |
| File › Close | `Ctrl+W` | ❌ |
| Edit › Copy 3D image to clipboard |  | ❌ |
| View › Zoom In |  | ❌ |
| View › Zoom Out |  | ❌ |
| View › Zoom to Fit | `Home` | ❌ |
| View › Refresh | `F5` | ❌ |
| View › 3D Grid › No 3D Grid |  | ❌ |
| View › 3D Grid › 3D Grid 10mm |  | ❌ |
| View › 3D Grid › 3D Grid 5mm |  | ❌ |
| View › 3D Grid › 3D Grid 2.5mm |  | ❌ |
| View › 3D Grid › 3D Grid 1mm |  | ❌ |
| View › View Top | `Z` | ❌ |
| View › View Bottom | `Shift+Z` | ❌ |
| View › View Right | `X` | ❌ |
| View › View Left | `Shift+X` | ❌ |
| View › View Front | `Y` | ❌ |
| View › View Back | `Shift+Y` | ❌ |
| View › Rotate Board › Rotate X Clockwise |  | ❌ |
| View › Rotate Board › Rotate X Counterclockwise |  | ❌ |
| View › Rotate Board › Rotate Y Clockwise |  | ❌ |
| View › Rotate Board › Rotate Y Counterclockwise |  | ❌ |
| View › Rotate Board › Rotate Z Clockwise | `Shift+R` | ❌ |
| View › Rotate Board › Rotate Z Counterclockwise | `R` | ❌ |
| View › Flip Board | `F` | ❌ |
| View › Move Board › Move Board Left |  | ❌ |
| View › Move Board › Move Board Right |  | ❌ |
| View › Move Board › Move Board Up |  | ❌ |
| View › Move Board › Move Board Down |  | ❌ |
| View › Show Appearance Manager |  | ❌ |
| Preferences › Use raytracing |  | ❌ |
| Preferences › Preferences... | `Ctrl+,` | ❌ |
| Preferences › Reset to Default Settings |  | ❌ |
| Preferences › Set Language › Default |  | ❌ |
| Preferences › Set Language › العربية |  | ❌ |
| Preferences › Set Language › فارسی |  | ❌ |
| Preferences › Set Language › Bahasa Indonesia |  | ❌ |
| Preferences › Set Language › Български |  | ❌ |
| Preferences › Set Language › Català |  | ❌ |
| Preferences › Set Language › Čeština |  | ❌ |
| Preferences › Set Language › Dansk |  | ❌ |
| Preferences › Set Language › Deutsch |  | ❌ |
| Preferences › Set Language › Ελληνικά |  | ❌ |
| Preferences › Set Language › Eesti |  | ❌ |
| Preferences › Set Language › English |  | ❌ |
| Preferences › Set Language › Español |  | ❌ |
| Preferences › Set Language › Español (Latinoamericano) |  | ❌ |
| Preferences › Set Language › Français |  | ❌ |
| Preferences › Set Language › עברית |  | ❌ |
| Preferences › Set Language › हिन्दी |  | ❌ |
| Preferences › Set Language › Hrvatski |  | ❌ |
| Preferences › Set Language › 한국어 |  | ❌ |
| Preferences › Set Language › Italiano |  | ❌ |
| Preferences › Set Language › Latviešu |  | ❌ |
| Preferences › Set Language › Lietuvių |  | ❌ |
| Preferences › Set Language › Magyar |  | ❌ |
| Preferences › Set Language › Nederlands |  | ❌ |
| Preferences › Set Language › Norsk Bokmål |  | ❌ |
| Preferences › Set Language › 日本語 |  | ❌ |
| Preferences › Set Language › ქართული |  | ❌ |
| Preferences › Set Language › ภาษาไทย |  | ❌ |
| Preferences › Set Language › Polski |  | ❌ |
| Preferences › Set Language › Português |  | ❌ |
| Preferences › Set Language › Português (Brasil) |  | ❌ |
| Preferences › Set Language › Română |  | ❌ |
| Preferences › Set Language › Русский |  | ❌ |
| Preferences › Set Language › Српски |  | ❌ |
| Preferences › Set Language › Slovenčina |  | ❌ |
| Preferences › Set Language › Slovenščina |  | ❌ |
| Preferences › Set Language › Suomi |  | ❌ |
| Preferences › Set Language › Svenska |  | ❌ |
| Preferences › Set Language › Tiếng Việt |  | ❌ |
| Preferences › Set Language › தமிழ் |  | ❌ |
| Preferences › Set Language › తెలుగు |  | ❌ |
| Preferences › Set Language › Türkçe |  | ❌ |
| Preferences › Set Language › Українська |  | ❌ |
| Preferences › Set Language › 简体中文 |  | ❌ |
| Preferences › Set Language › 繁體中文 |  | ❌ |
| Help › Help |  | ❌ |
| Help › Getting Started with KiCad |  | ❌ |
| Help › List Hotkeys... | `Ctrl+F1` | ❌ |
| Help › Get Involved |  | ❌ |
| Help › Donate |  | ❌ |
| Help › Report Bug |  | ❌ |
| Help › About KiCad |  | ❌ |

### 2.10 PCB 編輯器

Phase 15、16；記錄：`kicad10/pcb-editor.md`。已遷移到 KiCad 框架（`apps/pcb-editor`）。

| 選單項目 | 鍵 | 狀態 | 動作名稱 | 備註 |
|---|---|---|---|---|
| File › New... | `Ctrl+N` | 🔶 | `common.Control.new` |  |
| File › Open... | `Ctrl+O` | 🔶 | `common.Control.open` |  |
| File › Append Board... |  | ❌ | `pcbnew.EditorControl.appendBoard` | 尚未實作 |
| File › Save | `Ctrl+S` | 🔶 | `common.Control.save` |  |
| File › Save As… | `Ctrl+Shift+S` | 🔶 | `common.Control.saveAs` |  |
| File › Revert |  | ❌ | `common.Control.revert` | 尚未實作 |
| File › Rescue |  | ❌ | `pcbnew.EditorControl.rescueAutosave` | 尚未實作 |
| File › Import › Netlist... |  | ❌ | `pcbnew.EditorControl.importNetlist` | 尚未實作 |
| File › Import › Specctra Session... |  | ❌ | `pcbnew.EditorControl.importSpecctraSession` | 尚未實作 |
| File › Import › Graphics... |  | ❌ | `pcbnew.InteractiveDrawing.placeImportedGraphics` | 尚未實作 |
| File › Import › Import Non-KiCad Board File… |  | ❌ | `pcbnew.EditorControl.openNonKicadBoard` | 尚未實作 |
| File › Export › Specctra DSN... |  | ❌ | `pcbnew.EditorControl.exportSpecctraDSN` | 尚未實作 |
| File › Export › GenCAD... |  | ❌ | `pcbnew.EditorControl.exportGenCAD` | 尚未實作 |
| File › Export › VRML... |  | ❌ | `pcbnew.EditorControl.exportVRML` | 尚未實作 |
| File › Export › IDFv3... |  | ❌ | `pcbnew.EditorControl.exportIDF` | 尚未實作 |
| File › Export › STEP/GLB/BREP/XAO/PLY/STL... |  | ❌ | `pcbnew.EditorControl.exportSTEP` | 尚未實作 |
| File › Export › Footprint Association (.cmp) File... |  | ❌ | `pcbnew.EditorControl.exportFootprintAssociations` | 尚未實作 |
| File › Export › Hyperlynx... |  | ❌ | `pcbnew.EditorControl.exportHyperlynx` | 尚未實作 |
| File › Export › Footprints... |  | ❌ | `pcbnew.EditorControl.exportFootprints` | 尚未實作 |
| File › Fabrication Outputs › Gerbers (.gbr)... |  | ❌ | `pcbnew.EditorControl.generateGerbers` | 尚未實作 |
| File › Fabrication Outputs › Drill Files (.drl)... |  | ❌ | `pcbnew.EditorControl.generateDrillFiles` | 尚未實作 |
| File › Fabrication Outputs › IPC-2581 File (.xml)... |  | ❌ | `pcbnew.EditorControl.generateIPC2581File` | 尚未實作 |
| File › Fabrication Outputs › ODB++ Output File... |  | ❌ | `pcbnew.EditorControl.generateODBPPFile` | 尚未實作 |
| File › Fabrication Outputs › Component Placement (.pos, .gbr)... |  | ❌ | `pcbnew.EditorControl.generatePosFile` | 尚未實作 |
| File › Fabrication Outputs › Footprint Report (.rpt)... |  | ❌ | `pcbnew.EditorControl.generateReportFile` | 尚未實作 |
| File › Fabrication Outputs › IPC-D-356 Netlist File… |  | ❌ | `pcbnew.EditorControl.generateD356File` | 尚未實作 |
| File › Fabrication Outputs › Bill of Materials... |  | ❌ | `pcbnew.EditorControl.generateBOM` | 尚未實作 |
| File › Board Setup... |  | 🔶 | `pcbnew.EditorControl.boardSetup` |  |
| File › Page Settings... |  | ❌ | `common.Control.pageSettings` | 尚未實作 |
| File › Print... | `Ctrl+P` | ❌ | `common.Control.print` | 尚未實作 |
| File › Plot... |  | ❌ | `common.Control.plot` | 尚未實作 |
| File › Quit | `Ctrl+Q` | 🔶 | `common.Control.quit` |  |
| Edit › Undo | `Ctrl+Z` | 🔶 | `common.Interactive.undo` |  |
| Edit › Redo | `Ctrl+Y` | 🔶 | `common.Interactive.redo` |  |
| Edit › Cut | `Ctrl+X` | ❌ | `common.Interactive.cut` | 尚未實作 |
| Edit › Copy | `Ctrl+C` | ❌ | `common.Interactive.copy` | 尚未實作 |
| Edit › Paste | `Ctrl+V` | ❌ | `common.Interactive.paste` | 尚未實作 |
| Edit › Paste Special... | `Ctrl+Shift+V` | ❌ | `common.Interactive.pasteSpecial` | 尚未實作 |
| Edit › Delete | `Del` | 🔶 | `common.Interactive.delete` |  |
| Edit › Select › Select All | `Ctrl+A` | 🔶 | `common.Interactive.selectAll` |  |
| Edit › Select › Unselect All | `Ctrl+Shift+A` | 🔶 | `common.Interactive.unselectAll` |  |
| Edit › Find | `Ctrl+F` | ❌ | `common.Interactive.find` | 尚未實作 |
| Edit › Edit Track & Via Properties... |  | ❌ | `pcbnew.GlobalEdit.editTracksAndVias` | 尚未實作 |
| Edit › Edit Text & Graphics Properties... |  | ❌ | `pcbnew.GlobalEdit.editTextAndGraphics` | 尚未實作 |
| Edit › Edit Teardrops... |  | 🔶 | `pcbnew.GlobalEdit.editTeardrops` |  |
| Edit › Change Footprints... |  | ❌ | `pcbnew.GlobalEdit.changeFootprints` | 尚未實作 |
| Edit › Swap Layers... |  | ❌ | `pcbnew.GlobalEdit.swapLayers` | 尚未實作 |
| Edit › Grid Origin... |  | ❌ | `common.Control.editGridOrigin` | 尚未實作 |
| Edit › Fill All Zones | `B` | 🔶 | `pcbnew.ZoneFiller.zoneFillAll` |  |
| Edit › Unfill All Zones | `Ctrl+B` | 🔶 | `pcbnew.ZoneFiller.zoneUnfillAll` |  |
| Edit › Update All Tuning Patterns |  | 🔶 | `pcbnew.Generator.regenerateAllTuning` |  |
| Edit › Interactive Delete Tool |  | ❌ | `common.Interactive.deleteTool` | 尚未實作 |
| Edit › Global Deletions... |  | ❌ | `pcbnew.GlobalEdit.globalDeletions` | 尚未實作 |
| View › Panels › Properties |  | 🔶 | `common.Control.showProperties` |  |
| View › Panels › Search | `Ctrl+G` | ❌ | `common.Interactive.search` | 尚未實作 |
| View › Panels › Appearance |  | 🔶 | `pcbnew.Control.showLayersManager` |  |
| View › Panels › Net Inspector |  | 🔶 | `pcbnew.Control.showNetInspector` |  |
| View › Panels › Design Blocks |  | 🔶 | `pcbnew.PcbDesignBlockControl.showDesignBlockPanel` |  |
| View › Footprint Library Browser |  | ❌ | `common.Control.showFootprintBrowser` | 尚未實作 |
| View › 3D Viewer | `Alt+3` | 🔶 | `common.Control.show3DViewer` |  |
| View › Zoom In |  | 🔶 | `common.Control.zoomInCenter` |  |
| View › Zoom Out |  | 🔶 | `common.Control.zoomOutCenter` |  |
| View › Zoom to Fit | `Home` | 🔶 | `common.Control.zoomFitScreen` |  |
| View › Zoom to All Objects | `Ctrl+Home` | 🔶 | `common.Control.zoomFitObjects` |  |
| View › Zoom to Selected Objects |  | ❌ | `common.Control.zoomFitSelection` | 尚未實作 |
| View › Zoom to Selection Area | `Ctrl+F5` | ❌ | `common.Control.zoomTool` | 尚未實作 |
| View › Refresh | `F5` | 🔶 | `common.Control.zoomRedraw` |  |
| View › Drawing Mode › Draw Zone Fills |  | 🔶 | `pcbnew.Control.zoneDisplayEnable` |  |
| View › Drawing Mode › Draw Zone Outlines |  | 🔶 | `pcbnew.Control.zoneDisplayDisable` |  |
| View › Drawing Mode › Sketch Pads |  | ❌ | `pcbnew.Control.padDisplayMode` | 尚未實作 |
| View › Drawing Mode › Sketch Vias |  | ❌ | `pcbnew.Control.viaDisplayMode` | 尚未實作 |
| View › Drawing Mode › Sketch Tracks | `K` | ❌ | `pcbnew.Control.trackDisplayMode` | 尚未實作 |
| View › Drawing Mode › Sketch Graphic Items |  | ❌ | `pcbnew.Control.graphicOutlines` | 尚未實作 |
| View › Drawing Mode › Sketch Text Items |  | ❌ | `pcbnew.Control.textOutlines` | 尚未實作 |
| View › Contrast Mode › Inactive Layer View Mode |  | 🔶 | `common.Control.highContrastMode` |  |
| View › Contrast Mode › Decrease Layer Opacity | `{` | 🔶 | `pcbnew.Control.layerAlphaDec` |  |
| View › Contrast Mode › Increase Layer Opacity | `}` | 🔶 | `pcbnew.Control.layerAlphaInc` |  |
| View › Flip Board View |  | 🔶 | `pcbnew.Control.flipBoard` |  |
| Place › Place Footprints | `A` | ❌ | `pcbnew.EditorControl.placeFootprint` | 尚未實作 |
| Place › Place Vias | `Ctrl+Shift+X` | 🔶 | `pcbnew.InteractiveDrawing.via` |  |
| Place › Draw Filled Zones | `Ctrl+Shift+Z` | 🔶 | `pcbnew.InteractiveDrawing.zone` |  |
| Place › Draw Rule Areas | `Ctrl+Shift+K` | 🔶 | `pcbnew.InteractiveDrawing.ruleArea` |  |
| Place › Draw Microwave Shapes › Draw Microwave Lines |  | ❌ | `pcbnew.MicrowaveTool.createLine` | 尚未實作 |
| Place › Draw Microwave Shapes › Draw Microwave Gaps |  | ❌ | `pcbnew.MicrowaveTool.createGap` | 尚未實作 |
| Place › Draw Microwave Shapes › Draw Microwave Stubs |  | ❌ | `pcbnew.MicrowaveTool.createStub` | 尚未實作 |
| Place › Draw Microwave Shapes › Draw Microwave Arc Stubs |  | ❌ | `pcbnew.MicrowaveTool.createStubArc` | 尚未實作 |
| Place › Draw Microwave Shapes › Draw Microwave Polygonal Shapes |  | ❌ | `pcbnew.MicrowaveTool.createFunctionShape` | 尚未實作 |
| Place › Draw Lines | `Ctrl+Shift+L` | 🔶 | `pcbnew.InteractiveDrawing.line` |  |
| Place › Draw Arcs | `Ctrl+Shift+A` | 🔶 | `pcbnew.InteractiveDrawing.arc` |  |
| Place › Draw Rectangles |  | 🔶 | `pcbnew.InteractiveDrawing.rectangle` |  |
| Place › Draw Circles | `Ctrl+Shift+C` | 🔶 | `pcbnew.InteractiveDrawing.circle` |  |
| Place › Draw Polygons | `Ctrl+Shift+P` | 🔶 | `pcbnew.InteractiveDrawing.graphicPolygon` |  |
| Place › Draw Bezier Curve | `Ctrl+Shift+B` | 🔶 | `pcbnew.InteractiveDrawing.bezier` |  |
| Place › Place Reference Images |  | ❌ | `pcbnew.InteractiveDrawing.placeReferenceImage` | 尚未實作 |
| Place › Draw Text | `Ctrl+Shift+T` | 🔶 | `pcbnew.InteractiveDrawing.text` |  |
| Place › Draw Text Boxes |  | 🔶 | `pcbnew.InteractiveDrawing.textbox` |  |
| Place › Draw Tables |  | 🔶 | `pcbnew.InteractiveDrawing.drawTable` |  |
| Place › Place Point |  | 🔶 | `pcbnew.InteractiveDrawing.placePoint` |  |
| Place › Add Barcode |  | 🔶 | `pcbnew.InteractiveDrawing.barcode` |  |
| Place › Draw Dimensions › Draw Orthogonal Dimensions | `Ctrl+Shift+H` | 🔶 | `pcbnew.InteractiveDrawing.orthogonalDimension` |  |
| Place › Draw Dimensions › Draw Aligned Dimensions |  | 🔶 | `pcbnew.InteractiveDrawing.alignedDimension` |  |
| Place › Draw Dimensions › Draw Center Dimensions |  | 🔶 | `pcbnew.InteractiveDrawing.centerDimension` |  |
| Place › Draw Dimensions › Draw Radial Dimensions |  | 🔶 | `pcbnew.InteractiveDrawing.radialDimension` |  |
| Place › Draw Dimensions › Draw Leaders |  | 🔶 | `pcbnew.InteractiveDrawing.leader` |  |
| Place › Add Board Characteristics |  | ❌ | `pcbnew.InteractiveDrawing.placeCharacteristics` | 尚未實作 |
| Place › Add Stackup Table |  | ❌ | `pcbnew.InteractiveDrawing.placeStackup` | 尚未實作 |
| Place › Drill/Place File Origin |  | ❌ | `pcbnew.EditorControl.drillOrigin` | 尚未實作 |
| Place › Reset Drill Origin |  | ❌ | `pcbnew.EditorControl.drillResetOrigin` | 尚未實作 |
| Place › Grid Origin |  | ❌ | `common.Control.gridSetOrigin` | 尚未實作 |
| Place › Reset Grid Origin |  | ❌ | `common.Control.gridResetOrigin` | 尚未實作 |
| Place › Auto-Place Footprints › Place Off-Board Footprints |  | ❌ | `pcbnew.Autoplacer.autoplaceOffboard` | 尚未實作 |
| Place › Auto-Place Footprints › Place Selected Footprints |  | ❌ | `pcbnew.Autoplacer.autoplaceSelected` | 尚未實作 |
| Route › Set Layer Pair... |  | 🔶 | `pcbnew.InteractiveRouter.SelectLayerPair` |  |
| Route › Route Single Track | `X` | 🔶 | `pcbnew.InteractiveRouter.SingleTrack` |  |
| Route › Route Differential Pair | `6` | 🔶 | `pcbnew.InteractiveRouter.DiffPair` |  |
| Route › Tune Length of a Single Track | `7` | 🔶 | `pcbnew.LengthTuner.TuneSingleTrack` |  |
| Route › Tune Length of a Differential Pair | `8` | 🔶 | `pcbnew.LengthTuner.TuneDiffPair` |  |
| Route › Tune Skew of a Differential Pair | `9` | 🔶 | `pcbnew.LengthTuner.TuneDiffPairSkew` |  |
| Route › Interactive Router Settings… | `Ctrl+<` | 🔶 | `pcbnew.InteractiveRouter.SettingsDialog` |  |
| Inspect › Show Board Statistics |  | ❌ | `pcbnew.InspectionTool.ShowBoardStatistics` | 尚未實作 |
| Inspect › Measure Tool | `Ctrl+Shift+M` | ❌ | `common.Interactive.measureTool` | 尚未實作 |
| Inspect › Design Rules Checker |  | 🔶 | `pcbnew.DRCTool.runDRC` |  |
| Inspect › Previous Marker |  | 🔶 | `common.Checker.prevMarker` |  |
| Inspect › Next Marker |  | 🔶 | `common.Checker.nextMarker` |  |
| Inspect › Exclude Marker |  | 🔶 | `common.Checker.excludeMarker` |  |
| Inspect › Clearance Resolution |  | ❌ | `pcbnew.InspectionTool.InspectClearance` | 尚未實作 |
| Inspect › Constraints Resolution |  | ❌ | `pcbnew.InspectionTool.InspectConstraints` | 尚未實作 |
| Inspect › Show Footprint Associations |  | ❌ | `pcbnew.InspectionTool.ShowFootprintAssociations` | 尚未實作 |
| Inspect › Compare Footprint with Library |  | ❌ | `pcbnew.InspectionTool.DiffFootprint` | 尚未實作 |
| Tools › Update PCB from Schematic… |  | ❌ | `common.Control.updatePcbFromSchematic` | 尚未實作 |
| Tools › Switch to Schematic Editor |  | ❌ | `pcbnew.EditorControl.showEeschema` | 尚未實作 |
| Tools › Calculator Tools |  | ❌ | `common.Control.showCalculatorTools` | 尚未實作 |
| Tools › DRC Rule Editor |  | ❌ | `pcbnew.DRETool.drcRuleEditor` | 尚未實作 |
| Tools › Footprint Editor |  | ❌ | `common.Control.showFootprintEditor` | 尚未實作 |
| Tools › Update Footprints from Library... |  | ❌ | `pcbnew.GlobalEdit.updateFootprints` | 尚未實作 |
| Tools › Migrate 3D Models... |  | ❌ | `pcbnew.GlobalEdit.migrate3DModels` | 尚未實作 |
| Tools › Zone Manager... |  | ❌ | `pcbnew.Control.zonesManager` | 尚未實作 |
| Tools › Cleanup Tracks & Vias... |  | 🔶 | `pcbnew.GlobalEdit.cleanupTracksAndVias` |  |
| Tools › Remove Unused Pads... |  | ❌ | `pcbnew.GlobalEdit.removeUnusedPads` | 尚未實作 |
| Tools › Cleanup Graphics... |  | ❌ | `pcbnew.GlobalEdit.cleanupGraphics` | 尚未實作 |
| Tools › Repair Board |  | ❌ | `pcbnew.Control.repairBoard` | 尚未實作 |
| Tools › Collect And Embed 3D Models |  | ❌ | `pcbnew.EditorControl.collect3DModels` | 尚未實作 |
| Tools › Geographical Reannotate... |  | ❌ | `pcbnew.ReannotateTool.ShowReannotateDialog` | 尚未實作 |
| Tools › Update Schematic from PCB... |  | ❌ | `common.Control.updateSchematicFromPCB` | 尚未實作 |
| Tools › Scripting Console |  | ❌ | `pcbnew.Control.showPythonConsole` | 尚未實作 |
| Tools › Multi-Channel › Generate Placement Rule Areas... |  | 🔶 | `pcbnew.Multichannel.generatePlacementRuleAreas` |  |
| Tools › Multi-Channel › Repeat Layout... |  | 🔶 | `pcbnew.Multichannel.repeatLayout` |  |
| Tools › External Plugins › Refresh Plugins |  | ❌ | `common.API.pluginsReload` | 尚未實作 |
| Tools › External Plugins › Open Plugin Directory |  | ❌ | `pcbnew.ScriptingTool.pluginsShowFolder` | 尚未實作 |
| Preferences › Configure Paths… |  | 🔶 | `common.SuiteControl.configurePaths` |  |
| Preferences › Manage Footprint Libraries... |  | 🔶 | `common.SuiteControl.showFootprintLibTable` |  |
| Preferences › Manage Design Block Libraries... |  | 🔶 | `common.SuiteControl.showDesignBLockLibTable` |  |
| Preferences › Preferences... | `Ctrl+,` | 🔶 | `common.SuiteControl.openPreferences` |  |
| Preferences › Set Language › Default |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › العربية |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › فارسی |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Bahasa Indonesia |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Български |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Català |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Čeština |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Dansk |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Deutsch |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Ελληνικά |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Eesti |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › English |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Español |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Español (Latinoamericano) |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Français |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › עברית |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › हिन्दी |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Hrvatski |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 한국어 |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Italiano |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Latviešu |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Lietuvių |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Magyar |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Nederlands |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Norsk Bokmål |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 日本語 |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › ქართული |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › ภาษาไทย |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Polski |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Português |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Português (Brasil) |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Română |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Русский |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Српски |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Slovenčina |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Slovenščina |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Suomi |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Svenska |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Tiếng Việt |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › தமிழ் |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › తెలుగు |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Türkçe |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › Українська |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 简体中文 |  | ❌ |  | 尚未對應動作 |
| Preferences › Set Language › 繁體中文 |  | ❌ |  | 尚未對應動作 |
| Help › Help |  | ❌ | `common.SuiteControl.help` | 尚未實作 |
| Help › Getting Started with KiCad |  | ❌ | `common.SuiteControl.gettingStarted` | 尚未實作 |
| Help › List Hotkeys... | `Ctrl+F1` | 🔶 | `common.SuiteControl.listHotKeys` |  |
| Help › Get Involved |  | ❌ | `common.SuiteControl.getInvolved` | 尚未實作 |
| Help › Donate |  | ❌ | `common.SuiteControl.donate` | 尚未實作 |
| Help › Report Bug |  | ❌ | `common.SuiteControl.reportBug` | 尚未實作 |
| Help › About KiCad |  | ❌ | `common.SuiteControl.about` | 尚未實作 |

### 2.11 PCB 編輯器右鍵選單（13 種選取的聯集）

Phase 15；記錄：`kicad10/pcbnew-context-*.md`。已遷移到 KiCad 框架（`apps/pcb-editor`）。

| 選單項目 | 鍵 | 狀態 | 動作名稱 | 備註 |
|---|---|---|---|---|
| Get and Move Footprint | `T` | ❌ | `pcbnew.InteractiveEdit.FindMove` | 尚未實作；1 種物件 |
| Paste | `Ctrl+V` | ❌ | `common.Interactive.paste` | 尚未實作；19 種物件 |
| Paste Special... | `Ctrl+Shift+V` | ❌ | `common.Interactive.pasteSpecial` | 尚未實作；19 種物件 |
| Select All | `Ctrl+A` | 🔶 | `common.Interactive.selectAll` | 19 種物件 |
| Unselect All | `Ctrl+Shift+A` | 🔶 | `common.Interactive.unselectAll` | 19 種物件 |
| Zoom › Zoom: 0.13 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 0.22 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 0.35 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 0.60 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 1.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 1.50 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 2.20 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 3.50 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 5.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 8.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 13.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 20.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 35.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 50.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 80.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 130.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 220.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Zoom › Zoom: 300.00 |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › Grid Origin... |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 25.4000 mm (1000.00 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 12.7000 mm (500.00 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 6.3500 mm (250.00 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 5.0800 mm (200.00 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 2.5400 mm (100.00 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 1.2700 mm (50.00 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 0.6350 mm (25.00 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 0.5080 mm (20.00 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 0.2540 mm (10.00 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 0.1270 mm (5.00 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 0.0508 mm (2.00 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 0.0254 mm (1.00 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 5.0000 mm (196.85 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 2.5000 mm (98.43 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 1.0000 mm (39.37 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 0.5000 mm (19.69 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 0.2500 mm (9.84 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 0.2000 mm (7.87 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 0.1000 mm (3.94 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 0.0500 mm (1.97 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 0.0250 mm (0.98 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Grid › 0.0100 mm (0.39 mils) |  | 🔶 |  | 依目前狀態產生；19 種物件 |
| Select › Filter Selected Items... |  | ❌ | `pcbnew.InteractiveSelection.FilterSelection` | 尚未實作；18 種物件 |
| Select › Select/Expand Connection | `U` | 🔶 | `pcbnew.InteractiveSelection.SelectConnection` | 18 種物件 |
| Select › Select All Tracks in Net |  | ❌ | `pcbnew.InteractiveSelection.SelectNet` | 尚未實作；18 種物件 |
| Select › Items in Same Hierarchical Sheet |  | ❌ | `pcbnew.InteractiveSelection.SelectSameSheet` | 尚未實作；18 種物件 |
| Select › Select on Schematic |  | ❌ | `pcbnew.InteractiveSelection.SelectOnSchematic` | 尚未實作；18 種物件 |
| Select › Select All Unconnected Footprints | `O` | ❌ | `pcbnew.InteractiveSelection.SelectUnconnected` | 尚未實作；18 種物件 |
| Select › Grab Nearest Unconnected Footprints | `Shift+O` | ❌ | `pcbnew.InteractiveSelection.GrabUnconnected` | 尚未實作；18 種物件 |
| Move | `M` | 🔶 | `pcbnew.InteractiveMove.move` | 18 種物件 |
| Move with Reference... |  | ❌ | `pcbnew.InteractiveMove.moveWithReference` | 尚未實作；18 種物件 |
| Route Selected | `Shift+X` | 🔶 | `pcbnew.InteractiveRouter.RouteSelected` | 12 種物件 |
| Route Selected From Other End | `Shift+E` | 🔶 | `pcbnew.InteractiveRouter.RouteSelectedFromEnd` | 12 種物件 |
| Unroute Selected |  | 🔶 | `pcbnew.InteractiveSelection.unrouteSelected` | 12 種物件 |
| Unroute Segment | `Back` | 🔶 | `pcbnew.InteractiveSelection.unrouteSegment` | 12 種物件 |
| Attempt Finish Selected (Autoroute) | `Shift+F` | 🔶 | `pcbnew.InteractiveRouter.Autoroute` | 12 種物件 |
| Drag 45 Degree Mode | `D` | 🔶 | `pcbnew.InteractiveRouter.Drag45Degree` | 4 種物件 |
| Rotate Counterclockwise | `R` | 🔶 | `pcbnew.InteractiveEdit.rotateCcw` | 18 種物件 |
| Rotate Clockwise | `Shift+R` | 🔶 | `pcbnew.InteractiveEdit.rotateCw` | 18 種物件 |
| Change Side / Flip | `F` | 🔶 | `pcbnew.InteractiveEdit.flip` | 18 種物件 |
| Properties… | `E` | 🔶 | `pcbnew.InteractiveEdit.properties` | 12 種物件 |
| Open in Footprint Editor | `Ctrl+E` | ❌ | `pcbnew.EditorControl.EditFpInFpEditor` | 尚未實作；2 種物件 |
| Update Footprint… |  | ❌ | `pcbnew.GlobalEdit.updateFootprint` | 尚未實作；2 種物件 |
| Change Footprint… |  | ❌ | `pcbnew.GlobalEdit.changeFootprint` | 尚未實作；2 種物件 |
| Attributes › Exclude from Bill of Materials |  | 🔶 |  | 依目前狀態產生；5 種物件 |
| Attributes › Exclude from Position Files |  | 🔶 |  | 依目前狀態產生；5 種物件 |
| Position › Move Exactly… | `Shift+M` | 🔶 | `pcbnew.InteractiveEdit.moveExact` | 18 種物件 |
| Position › Position Relative To… | `Shift+P` | 🔶 | `pcbnew.PositionRelative.positionRelative` | 18 種物件 |
| Position › Interactive Offset Tool |  | ❌ | `pcbnew.PositionRelative.interactiveOffsetTool` | 尚未實作；18 種物件 |
| Locking › Lock |  | 🔶 |  | 依目前狀態產生；18 種物件 |
| Locking › Toggle Lock | `L` | 🔶 | `pcbnew.EditorControl.toggleLock` | 18 種物件 |
| Create from Selection › Create Array… | `Ctrl+T` | 🔶 | `pcbnew.Array.createArray` | 18 種物件 |
| Grouping › Group Items |  | 🔶 | `common.Interactive.group` | 18 種物件 |
| Grouping › Ungroup Items |  | 🔶 | `common.Interactive.ungroup` | 18 種物件 |
| Grouping › Add Items |  | 🔶 | `common.Interactive.addToGroup` | 18 種物件 |
| Grouping › Remove Items |  | 🔶 | `common.Interactive.removeFromGroup` | 18 種物件 |
| Cut | `Ctrl+X` | ❌ | `common.Interactive.cut` | 尚未實作；18 種物件 |
| Copy | `Ctrl+C` | ❌ | `common.Interactive.copy` | 尚未實作；18 種物件 |
| Copy with Reference... |  | ❌ | `pcbnew.InteractiveMove.copyWithReference` | 尚未實作；18 種物件 |
| Duplicate | `Ctrl+D` | 🔶 | `common.Interactive.duplicate` | 18 種物件 |
| Delete | `Del` | 🔶 | `common.Interactive.delete` | 18 種物件 |
| Move Individually | `Ctrl+M` | ❌ | `pcbnew.InteractiveMove.moveIndividually` | 尚未實作；7 種物件 |
| Swap | `Alt+S` | 🔶 | `pcbnew.InteractiveEdit.swap` | 7 種物件 |
| Pack and Move Footprints | `P` | 🔶 | `pcbnew.InteractiveEdit.packAndMoveFootprints` | 5 種物件 |
| Clearance Resolution |  | ❌ | `pcbnew.InspectionTool.InspectClearance` | 尚未實作；6 種物件 |
| Update Footprints from Library... |  | ❌ | `pcbnew.GlobalEdit.updateFootprints` | 尚未實作；3 種物件 |
| Change Footprints... |  | ❌ | `pcbnew.GlobalEdit.changeFootprints` | 尚未實作；3 種物件 |
| Align/Distribute › Align to Left |  | 🔶 | `pcbnew.AlignAndDistribute.alignLeft` | 7 種物件 |
| Align/Distribute › Align to Horizontal Center |  | 🔶 | `pcbnew.AlignAndDistribute.alignCenterX` | 7 種物件 |
| Align/Distribute › Align to Right |  | 🔶 | `pcbnew.AlignAndDistribute.alignRight` | 7 種物件 |
| Align/Distribute › Align to Top |  | 🔶 | `pcbnew.AlignAndDistribute.alignTop` | 7 種物件 |
| Align/Distribute › Align to Vertical Center |  | 🔶 | `pcbnew.AlignAndDistribute.alignCenterY` | 7 種物件 |
| Align/Distribute › Align to Bottom |  | 🔶 | `pcbnew.AlignAndDistribute.alignBottom` | 7 種物件 |
| Align/Distribute › Distribute Horizontally by Centers |  | 🔶 | `pcbnew.AlignAndDistribute.distributeHorizontallyCenters` | 1 種物件 |
| Align/Distribute › Distribute Horizontally with Even Gaps |  | 🔶 | `pcbnew.AlignAndDistribute.distributeHorizontallyGaps` | 1 種物件 |
| Align/Distribute › Distribute Vertically by Centers |  | 🔶 | `pcbnew.AlignAndDistribute.distributeVerticallyCenters` | 1 種物件 |
| Align/Distribute › Distribute Vertically with Even Gaps |  | 🔶 | `pcbnew.AlignAndDistribute.distributeVerticallyGaps` | 1 種物件 |
| Assign Netclass... |  | ❌ | `pcbnew.EditorControl.assignNetclass` | 尚未實作；5 種物件 |
| Net Inspection Tools › Show Net in Ratsnest |  | ❌ | `pcbnew.EditorControl.showNet` | 尚未實作；5 種物件 |
| Net Inspection Tools › Hide Net in Ratsnest |  | ❌ | `pcbnew.EditorControl.hideNet` | 尚未實作；5 種物件 |
| Net Inspection Tools › Highlight Net |  | ❌ | `pcbnew.EditorControl.highlightNetSelection` | 尚未實作；5 種物件 |
| Net Inspection Tools › Clear Net Highlighting | `~` | 🔶 | `pcbnew.EditorControl.clearHighlight` | 5 種物件 |
| Create from Selection › Create Outsets from Selection... |  | ❌ | `pcbnew.Convert.outsetItems` | 尚未實作；2 種物件 |
| Copy Pad Properties to Default |  | ❌ | `pcbnew.PadTool.CopyPadSettings` | 尚未實作；1 種物件 |
| Paste Default Pad Properties to Selected |  | ❌ | `pcbnew.PadTool.ApplyPadSettings` | 尚未實作；3 種物件 |
| Push Pad Properties to Other Pads... |  | ❌ | `pcbnew.PadTool.PushPadSettings` | 尚未實作；1 種物件 |
| Mirror Horizontally |  | ❌ | `pcbnew.InteractiveEdit.mirrorHoriontally` | 尚未實作；9 種物件 |
| Mirror Vertically |  | ❌ | `pcbnew.InteractiveEdit.mirrorVertically` | 尚未實作；9 種物件 |
| Break Track |  | 🔶 | `pcbnew.InteractiveRouter.BreakTrack` | 2 種物件 |
| Drag Free Angle | `G` | 🔶 | `pcbnew.InteractiveRouter.DragFreeAngle` | 2 種物件 |
| Fillet Tracks |  | ❌ | `pcbnew.InteractiveEdit.filletTracks` | 尚未實作；3 種物件 |
| Create from Selection › Create Polygon from Selection... |  | ❌ | `pcbnew.Convert.convertToPoly` | 尚未實作；5 種物件 |
| Create from Selection › Create Zone from Selection... |  | ❌ | `pcbnew.Convert.convertToZone` | 尚未實作；5 種物件 |
| Create from Selection › Create Rule Area from Selection... |  | ❌ | `pcbnew.Convert.convertToKeepout` | 尚未實作；5 種物件 |
| Create from Selection › Create Arc from Selection |  | ❌ | `pcbnew.Convert.convertToArc` | 尚未實作；1 種物件 |
| Copy as Text | `Ctrl+Shift+C` | ❌ | `common.Interactive.copyAsText` | 尚未實作；1 種物件 |
| Enter Group |  | 🔶 | `common.Interactive.groupEnter` | 2 種物件 |
| Place Linked Design Block |  | 🔶 | `pcbnew.InteractiveDrawing.placeLinkedDesignBlock` | 2 種物件 |
| Save to Linked Design Block |  | 🔶 | `pcbnew.InteractiveDrawing.saveToLinkedDesignBlock` | 2 種物件 |
| Apply Design Block Layout |  | 🔶 | `pcbnew.InteractiveDrawing.applyDesignBlockLayout` | 1 種物件 |
| Leave Group |  | 🔶 | `common.Interactive.groupLeave` | 2 種物件 |
| Shape Modification › Simplify Polygons |  | ❌ | `pcbnew.InteractiveEdit.simplifyPolygons` | 尚未實作；1 種物件 |
| Shape Modification › Move Midpoint To... |  | ❌ | `pcbnew.InteractiveEdit.moveMidpoint` | 尚未實作；2 種物件 |
| Shape Modification › Create Corner | `Ins` | ❌ | `pcbnew.PointEditor.addCorner` | 尚未實作；1 種物件 |
| Shape Modification › Chamfer Corner |  | ❌ | `pcbnew.PointEditor.chamferCorner` | 尚未實作；1 種物件 |
| Shape Modification › Edit Corners... |  | ❌ | `pcbnew.InteractiveEdit.editVertices` | 尚未實作；1 種物件 |
| Zones › Draft Fill Selected Zone(s) |  | ❌ | `pcbnew.ZoneFiller.zoneFill` | 尚未實作；1 種物件 |
| Zones › Fill All Zones | `B` | 🔶 | `pcbnew.ZoneFiller.zoneFillAll` | 1 種物件 |
| Zones › Unfill Selected Zone(s) |  | ❌ | `pcbnew.ZoneFiller.zoneUnfill` | 尚未實作；1 種物件 |
| Zones › Unfill All Zones | `Ctrl+B` | 🔶 | `pcbnew.ZoneFiller.zoneUnfillAll` | 1 種物件 |
| Zones › Merge Zones |  | ❌ | `pcbnew.EditorControl.zoneMerge` | 尚未實作；1 種物件 |
| Zones › Duplicate Zone onto Layer… |  | ❌ | `pcbnew.EditorControl.zoneDuplicate` | 尚未實作；1 種物件 |
| Zones › Add a Zone Cutout | `Shift+C` | ❌ | `pcbnew.InteractiveDrawing.zoneCutout` | 尚未實作；1 種物件 |
| Zones › Add a Similar Zone | `Ctrl+Shift+.` | ❌ | `pcbnew.InteractiveDrawing.similarZone` | 尚未實作；1 種物件 |
| Zones › Zone Priority › Move to Top |  | ❌ | `pcbnew.EditorControl.zonePriorityMoveToTop` | 尚未實作；1 種物件 |
| Zones › Zone Priority › Raise |  | ❌ | `pcbnew.EditorControl.zonePriorityRaise` | 尚未實作；1 種物件 |
| Zones › Zone Priority › Lower |  | ❌ | `pcbnew.EditorControl.zonePriorityLower` | 尚未實作；1 種物件 |
| Zones › Zone Priority › Move to Bottom |  | ❌ | `pcbnew.EditorControl.zonePriorityMoveToBottom` | 尚未實作；1 種物件 |
| Zones › Zone Manager... |  | ❌ | `pcbnew.Control.zonesManager` | 尚未實作；1 種物件 |
| Create from Selection › Create Lines from Selection... |  | ❌ | `pcbnew.Convert.convertToLines` | 尚未實作；2 種物件 |
| Create from Selection › Create Tracks from Selection |  | ❌ | `pcbnew.Convert.convertToTracks` | 尚未實作；2 種物件 |
| Shape Modification › Fillet Lines... |  | ❌ | `pcbnew.InteractiveEdit.filletLines` | 尚未實作；1 種物件 |
| Shape Modification › Chamfer Lines... |  | ❌ | `pcbnew.InteractiveEdit.chamferLines` | 尚未實作；1 種物件 |
| Shape Modification › Dogbone Corners... |  | ❌ | `pcbnew.InteractiveEdit.dogboneCorners` | 尚未實作；1 種物件 |
| Update All Tuning Patterns |  | 🔶 | `pcbnew.Generator.regenerateAllTuning` | 1 種物件 |

### 2.12 Gerber 檢視器

Phase 18；記錄：`kicad10/gerber-viewer.md`。尚未有使用 KiCad 框架的 App，全部 ❌。

| 選單項目 | 鍵 | 狀態 |
|---|---|---|
| File › Open Autodetected File(s)... |  | ❌ |
| File › Open Gerber Plot File(s)... |  | ❌ |
| File › Open Excellon Drill File(s)... |  | ❌ |
| File › Open Gerber Job File... |  | ❌ |
| File › Open Zip Archive File... |  | ❌ |
| File › Clear All Layers |  | ❌ |
| File › Reload All Layers |  | ❌ |
| File › Export to PCB Editor... |  | ❌ |
| File › Print... | `Ctrl+P` | ❌ |
| File › Quit | `Ctrl+Q` | ❌ |
| View › Zoom In |  | ❌ |
| View › Zoom Out |  | ❌ |
| View › Zoom to Fit | `Home` | ❌ |
| View › Zoom to Selection Area | `Ctrl+F5` | ❌ |
| View › Refresh | `F5` | ❌ |
| View › Show Grid |  | ❌ |
| View › Polar Coordinates |  | ❌ |
| View › Units › Inches |  | ❌ |
| View › Units › Mils |  | ❌ |
| View › Units › Millimeters |  | ❌ |
| View › Sketch Flashed Items | `F` | ❌ |
| View › Sketch Lines | `L` | ❌ |
| View › Sketch Polygons | `P` | ❌ |
| View › Show DCodes | `D` | ❌ |
| View › Ghost Negative Objects |  | ❌ |
| View › Show with Forced Opacity Mode |  | ❌ |
| View › Show in XOR Mode |  | ❌ |
| View › Inactive Layer View Mode |  | ❌ |
| View › Flip Gerber View |  | ❌ |
| View › Show Layers Manager |  | ❌ |
| Tools › List DCodes... |  | ❌ |
| Tools › Show Source... |  | ❌ |
| Tools › Measure Tool | `Ctrl+Shift+M` | ❌ |
| Tools › Clear Current Layer... |  | ❌ |
| Preferences › Preferences... | `Ctrl+,` | ❌ |
| Preferences › Set Language › Default |  | ❌ |
| Preferences › Set Language › العربية |  | ❌ |
| Preferences › Set Language › فارسی |  | ❌ |
| Preferences › Set Language › Bahasa Indonesia |  | ❌ |
| Preferences › Set Language › Български |  | ❌ |
| Preferences › Set Language › Català |  | ❌ |
| Preferences › Set Language › Čeština |  | ❌ |
| Preferences › Set Language › Dansk |  | ❌ |
| Preferences › Set Language › Deutsch |  | ❌ |
| Preferences › Set Language › Ελληνικά |  | ❌ |
| Preferences › Set Language › Eesti |  | ❌ |
| Preferences › Set Language › English |  | ❌ |
| Preferences › Set Language › Español |  | ❌ |
| Preferences › Set Language › Español (Latinoamericano) |  | ❌ |
| Preferences › Set Language › Français |  | ❌ |
| Preferences › Set Language › עברית |  | ❌ |
| Preferences › Set Language › हिन्दी |  | ❌ |
| Preferences › Set Language › Hrvatski |  | ❌ |
| Preferences › Set Language › 한국어 |  | ❌ |
| Preferences › Set Language › Italiano |  | ❌ |
| Preferences › Set Language › Latviešu |  | ❌ |
| Preferences › Set Language › Lietuvių |  | ❌ |
| Preferences › Set Language › Magyar |  | ❌ |
| Preferences › Set Language › Nederlands |  | ❌ |
| Preferences › Set Language › Norsk Bokmål |  | ❌ |
| Preferences › Set Language › 日本語 |  | ❌ |
| Preferences › Set Language › ქართული |  | ❌ |
| Preferences › Set Language › ภาษาไทย |  | ❌ |
| Preferences › Set Language › Polski |  | ❌ |
| Preferences › Set Language › Português |  | ❌ |
| Preferences › Set Language › Português (Brasil) |  | ❌ |
| Preferences › Set Language › Română |  | ❌ |
| Preferences › Set Language › Русский |  | ❌ |
| Preferences › Set Language › Српски |  | ❌ |
| Preferences › Set Language › Slovenčina |  | ❌ |
| Preferences › Set Language › Slovenščina |  | ❌ |
| Preferences › Set Language › Suomi |  | ❌ |
| Preferences › Set Language › Svenska |  | ❌ |
| Preferences › Set Language › Tiếng Việt |  | ❌ |
| Preferences › Set Language › தமிழ் |  | ❌ |
| Preferences › Set Language › తెలుగు |  | ❌ |
| Preferences › Set Language › Türkçe |  | ❌ |
| Preferences › Set Language › Українська |  | ❌ |
| Preferences › Set Language › 简体中文 |  | ❌ |
| Preferences › Set Language › 繁體中文 |  | ❌ |
| Help › Help |  | ❌ |
| Help › Getting Started with KiCad |  | ❌ |
| Help › List Hotkeys... | `Ctrl+F1` | ❌ |
| Help › Get Involved |  | ❌ |
| Help › Donate |  | ❌ |
| Help › Report Bug |  | ❌ |
| Help › About KiCad |  | ❌ |

### 2.13 圖框編輯器

Phase 18A；記錄：`kicad10/drawing-sheet-editor.md`。尚未有使用 KiCad 框架的 App，全部 ❌。

| 選單項目 | 鍵 | 狀態 |
|---|---|---|
| File › New... | `Ctrl+N` | ❌ |
| File › Open... | `Ctrl+O` | ❌ |
| File › Save | `Ctrl+S` | ❌ |
| File › Save As… | `Ctrl+Shift+S` | ❌ |
| File › Print... | `Ctrl+P` | ❌ |
| File › Close | `Ctrl+W` | ❌ |
| File › Quit | `Ctrl+Q` | ❌ |
| Edit › Undo | `Ctrl+Z` | ❌ |
| Edit › Redo | `Ctrl+Y` | ❌ |
| Edit › Cut | `Ctrl+X` | ❌ |
| Edit › Copy | `Ctrl+C` | ❌ |
| Edit › Paste | `Ctrl+V` | ❌ |
| Edit › Delete | `Del` | ❌ |
| Edit › Select All | `Ctrl+A` | ❌ |
| Edit › Unselect All | `Ctrl+Shift+A` | ❌ |
| View › Zoom In |  | ❌ |
| View › Zoom Out |  | ❌ |
| View › Zoom to Fit | `Home` | ❌ |
| View › Zoom to Selection Area | `Ctrl+F5` | ❌ |
| View › Refresh | `F5` | ❌ |
| View › Page Preview Settings... |  | ❌ |
| Place › Draw Lines |  | ❌ |
| Place › Draw Rectangles |  | ❌ |
| Place › Draw Text |  | ❌ |
| Place › Place Bitmaps |  | ❌ |
| Place › Append Existing Drawing Sheet... |  | ❌ |
| Place › Reset Grid Origin |  | ❌ |
| Inspect › Show Design Inspector |  | ❌ |
| Preferences › Preferences... | `Ctrl+,` | ❌ |
| Preferences › Set Language › Default |  | ❌ |
| Preferences › Set Language › العربية |  | ❌ |
| Preferences › Set Language › فارسی |  | ❌ |
| Preferences › Set Language › Bahasa Indonesia |  | ❌ |
| Preferences › Set Language › Български |  | ❌ |
| Preferences › Set Language › Català |  | ❌ |
| Preferences › Set Language › Čeština |  | ❌ |
| Preferences › Set Language › Dansk |  | ❌ |
| Preferences › Set Language › Deutsch |  | ❌ |
| Preferences › Set Language › Ελληνικά |  | ❌ |
| Preferences › Set Language › Eesti |  | ❌ |
| Preferences › Set Language › English |  | ❌ |
| Preferences › Set Language › Español |  | ❌ |
| Preferences › Set Language › Español (Latinoamericano) |  | ❌ |
| Preferences › Set Language › Français |  | ❌ |
| Preferences › Set Language › עברית |  | ❌ |
| Preferences › Set Language › हिन्दी |  | ❌ |
| Preferences › Set Language › Hrvatski |  | ❌ |
| Preferences › Set Language › 한국어 |  | ❌ |
| Preferences › Set Language › Italiano |  | ❌ |
| Preferences › Set Language › Latviešu |  | ❌ |
| Preferences › Set Language › Lietuvių |  | ❌ |
| Preferences › Set Language › Magyar |  | ❌ |
| Preferences › Set Language › Nederlands |  | ❌ |
| Preferences › Set Language › Norsk Bokmål |  | ❌ |
| Preferences › Set Language › 日本語 |  | ❌ |
| Preferences › Set Language › ქართული |  | ❌ |
| Preferences › Set Language › ภาษาไทย |  | ❌ |
| Preferences › Set Language › Polski |  | ❌ |
| Preferences › Set Language › Português |  | ❌ |
| Preferences › Set Language › Português (Brasil) |  | ❌ |
| Preferences › Set Language › Română |  | ❌ |
| Preferences › Set Language › Русский |  | ❌ |
| Preferences › Set Language › Српски |  | ❌ |
| Preferences › Set Language › Slovenčina |  | ❌ |
| Preferences › Set Language › Slovenščina |  | ❌ |
| Preferences › Set Language › Suomi |  | ❌ |
| Preferences › Set Language › Svenska |  | ❌ |
| Preferences › Set Language › Tiếng Việt |  | ❌ |
| Preferences › Set Language › தமிழ் |  | ❌ |
| Preferences › Set Language › తెలుగు |  | ❌ |
| Preferences › Set Language › Türkçe |  | ❌ |
| Preferences › Set Language › Українська |  | ❌ |
| Preferences › Set Language › 简体中文 |  | ❌ |
| Preferences › Set Language › 繁體中文 |  | ❌ |
| Help › Help |  | ❌ |
| Help › Getting Started with KiCad |  | ❌ |
| Help › List Hotkeys... | `Ctrl+F1` | ❌ |
| Help › Get Involved |  | ❌ |
| Help › Donate |  | ❌ |
| Help › Report Bug |  | ❌ |
| Help › About KiCad |  | ❌ |

### 2.14 圖片轉換器

Phase 18A；記錄：`kicad10/image-converter.md`。尚未有使用 KiCad 框架的 App，全部 ❌。

| 選單項目 | 鍵 | 狀態 |
|---|---|---|
| File › Open... | `Ctrl+O` | ❌ |
| File › Quit | `Ctrl+Q` | ❌ |
| Preferences › Preferences... | `Ctrl+,` | ❌ |
| Preferences › Set Language › Default |  | ❌ |
| Preferences › Set Language › العربية |  | ❌ |
| Preferences › Set Language › فارسی |  | ❌ |
| Preferences › Set Language › Bahasa Indonesia |  | ❌ |
| Preferences › Set Language › Български |  | ❌ |
| Preferences › Set Language › Català |  | ❌ |
| Preferences › Set Language › Čeština |  | ❌ |
| Preferences › Set Language › Dansk |  | ❌ |
| Preferences › Set Language › Deutsch |  | ❌ |
| Preferences › Set Language › Ελληνικά |  | ❌ |
| Preferences › Set Language › Eesti |  | ❌ |
| Preferences › Set Language › English |  | ❌ |
| Preferences › Set Language › Español |  | ❌ |
| Preferences › Set Language › Español (Latinoamericano) |  | ❌ |
| Preferences › Set Language › Français |  | ❌ |
| Preferences › Set Language › עברית |  | ❌ |
| Preferences › Set Language › हिन्दी |  | ❌ |
| Preferences › Set Language › Hrvatski |  | ❌ |
| Preferences › Set Language › 한국어 |  | ❌ |
| Preferences › Set Language › Italiano |  | ❌ |
| Preferences › Set Language › Latviešu |  | ❌ |
| Preferences › Set Language › Lietuvių |  | ❌ |
| Preferences › Set Language › Magyar |  | ❌ |
| Preferences › Set Language › Nederlands |  | ❌ |
| Preferences › Set Language › Norsk Bokmål |  | ❌ |
| Preferences › Set Language › 日本語 |  | ❌ |
| Preferences › Set Language › ქართული |  | ❌ |
| Preferences › Set Language › ภาษาไทย |  | ❌ |
| Preferences › Set Language › Polski |  | ❌ |
| Preferences › Set Language › Português |  | ❌ |
| Preferences › Set Language › Português (Brasil) |  | ❌ |
| Preferences › Set Language › Română |  | ❌ |
| Preferences › Set Language › Русский |  | ❌ |
| Preferences › Set Language › Српски |  | ❌ |
| Preferences › Set Language › Slovenčina |  | ❌ |
| Preferences › Set Language › Slovenščina |  | ❌ |
| Preferences › Set Language › Suomi |  | ❌ |
| Preferences › Set Language › Svenska |  | ❌ |
| Preferences › Set Language › Tiếng Việt |  | ❌ |
| Preferences › Set Language › தமிழ் |  | ❌ |
| Preferences › Set Language › తెలుగు |  | ❌ |
| Preferences › Set Language › Türkçe |  | ❌ |
| Preferences › Set Language › Українська |  | ❌ |
| Preferences › Set Language › 简体中文 |  | ❌ |
| Preferences › Set Language › 繁體中文 |  | ❌ |
| Help › Help |  | ❌ |
| Help › Getting Started with KiCad |  | ❌ |
| Help › List Hotkeys... | `Ctrl+F1` | ❌ |
| Help › Get Involved |  | ❌ |
| Help › Donate |  | ❌ |
| Help › Report Bug |  | ❌ |
| Help › About KiCad |  | ❌ |

### 2.15 PCB 計算機

Phase 18A；記錄：`kicad10/pcb-calculator.md`。尚未有使用 KiCad 框架的 App，全部 ❌。

| 選單項目 | 鍵 | 狀態 |
|---|---|---|
| File › Close | `Ctrl+W` | ❌ |
| File › Quit | `Ctrl+Q` | ❌ |
| Preferences › Preferences... | `Ctrl+,` | ❌ |
| Preferences › Set Language › Default |  | ❌ |
| Preferences › Set Language › العربية |  | ❌ |
| Preferences › Set Language › فارسی |  | ❌ |
| Preferences › Set Language › Bahasa Indonesia |  | ❌ |
| Preferences › Set Language › Български |  | ❌ |
| Preferences › Set Language › Català |  | ❌ |
| Preferences › Set Language › Čeština |  | ❌ |
| Preferences › Set Language › Dansk |  | ❌ |
| Preferences › Set Language › Deutsch |  | ❌ |
| Preferences › Set Language › Ελληνικά |  | ❌ |
| Preferences › Set Language › Eesti |  | ❌ |
| Preferences › Set Language › English |  | ❌ |
| Preferences › Set Language › Español |  | ❌ |
| Preferences › Set Language › Español (Latinoamericano) |  | ❌ |
| Preferences › Set Language › Français |  | ❌ |
| Preferences › Set Language › עברית |  | ❌ |
| Preferences › Set Language › हिन्दी |  | ❌ |
| Preferences › Set Language › Hrvatski |  | ❌ |
| Preferences › Set Language › 한국어 |  | ❌ |
| Preferences › Set Language › Italiano |  | ❌ |
| Preferences › Set Language › Latviešu |  | ❌ |
| Preferences › Set Language › Lietuvių |  | ❌ |
| Preferences › Set Language › Magyar |  | ❌ |
| Preferences › Set Language › Nederlands |  | ❌ |
| Preferences › Set Language › Norsk Bokmål |  | ❌ |
| Preferences › Set Language › 日本語 |  | ❌ |
| Preferences › Set Language › ქართული |  | ❌ |
| Preferences › Set Language › ภาษาไทย |  | ❌ |
| Preferences › Set Language › Polski |  | ❌ |
| Preferences › Set Language › Português |  | ❌ |
| Preferences › Set Language › Português (Brasil) |  | ❌ |
| Preferences › Set Language › Română |  | ❌ |
| Preferences › Set Language › Русский |  | ❌ |
| Preferences › Set Language › Српски |  | ❌ |
| Preferences › Set Language › Slovenčina |  | ❌ |
| Preferences › Set Language › Slovenščina |  | ❌ |
| Preferences › Set Language › Suomi |  | ❌ |
| Preferences › Set Language › Svenska |  | ❌ |
| Preferences › Set Language › Tiếng Việt |  | ❌ |
| Preferences › Set Language › தமிழ் |  | ❌ |
| Preferences › Set Language › తెలుగు |  | ❌ |
| Preferences › Set Language › Türkçe |  | ❌ |
| Preferences › Set Language › Українська |  | ❌ |
| Preferences › Set Language › 简体中文 |  | ❌ |
| Preferences › Set Language › 繁體中文 |  | ❌ |
| Help › Help |  | ❌ |
| Help › Getting Started with KiCad |  | ❌ |
| Help › List Hotkeys... | `Ctrl+F1` | ❌ |
| Help › Get Involved |  | ❌ |
| Help › Donate |  | ❌ |
| Help › Report Bug |  | ❌ |
| Help › About KiCad |  | ❌ |

<!-- END GENERATED -->
