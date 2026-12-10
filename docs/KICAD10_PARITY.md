# KiCad 10 完整功能對齊規格（v3 需求）

> 【v3 新增，2026-12-04】使用者需求：**完整的 KiCad 功能；快捷鍵與介面和 KiCad 一樣；功能追到 KiCad 10。**
> 本文件是 Stage 2 EDA 部分（PLAN.md Phase 12A、13–18、18A）的**詳細規格與驗收依據**；PLAN.md 只寫 Phase 的範圍摘要並引用本文件。兩者衝突時以本文件為準。
> 正在開發中的 agent 先讀 `CHANGES.md` 的「v3」一節。

## 0. 對照基準與範圍

| 項目 | 決定 |
|---|---|
| 對照版本 | **KiCad 10.0.8**（與 `kicad/kicad:10.0.8` 映像、D12-1 的檔案格式版本一致）。KiCad 10.0.0 於 2026-03-20 發布 |
| 「完整」的定義 | KiCad 10.0.8 安裝後使用者能用到的所有 GUI 功能（專案管理器與其啟動的全部工具）＋ `kicad-cli` 的全部輸出，**扣掉 §6 列出的瀏覽器不可行項目**（每一項都要有使用者核准的替代方案） |
| 10.0.x 小版本 | 追蹤 10.0.x 的錯誤修正與行為變更；更新對照版本時重跑 oracle 與快捷鍵比對，結果記入 `DECISIONS.md` |
| KiCad 11 | **不追**（需要時另開需求） |
| 參考資料（依優先序） | ① KiCad 10.0.8 實際行為（GUI 與 `kicad-cli`，映像可在開發機執行）② KiCad 10.0 官方手冊 <https://docs.kicad.org/10.0/> ③ 發布公告 <https://www.kicad.org/blog/2026/03/Version-10.0.0-Released/> 與論壇的 v10 新功能串 ④ 檔案格式文件 <https://dev-docs.kicad.org/en/file-formats/> |

### 0.1 授權守則（延伸 PLAN §6）
1. KiCad 原始碼（GPLv3+）**不得閱讀後複製或改寫**；介面、行為、檔案格式、快捷鍵、選單結構、對話框欄位依「操作實際程式＋官方手冊」重新實作。介面配置與按鍵對應是功能性事實，不是程式碼。
2. **圖示：自繪相似圖示**（使用者 2026-12-04 決定）。KiCad 的 `resources/bitmaps_png` 沒有列為例外，屬 GPLv3+，**不得使用**。自繪圖示要讓 KiCad 使用者一眼認得（同樣的語意、配色方向、大小 16／24 px 兩套、深淺色），但不描摹原圖。
3. **語言**：KiCad 編輯器的選單、工具列提示與動作名稱一律用 KiCad 英文原名（選單與動作名稱是比對快捷鍵、手冊與教學的依據）。~~繁中翻譯檔~~：2026-12-04 使用者決定不做（D12A-10）。
4. KiCad 官方函式庫（CC-BY-SA 4.0＋設計例外）與 demo（CC-BY-SA 4.0）不放進 repo 與映像（PLAN §6-2）。官方函式庫在部署時由 `kicad-libs` 自動下載（部署者可關閉，D12A-25）；demo 維持使用者自行取得。
5. 需要引入的第三方元件（ngspice、Pyodide、條碼函式庫…）先查授權並寫入 `LICENSES.md`；GPL／AGPL 需使用者同意（PLAN 規則 9）。

## 1. 應用程式對照

KiCad 的每個工具在 WebOS 中是一個 App（獨立視窗，可同時開多個，彼此以 `BroadcastChannel` 做 cross-probing 與「更新 PCB／反向註解」）。

| KiCad 工具 | WebOS App | Phase | 現況（2026-12-04） |
|---|---|---|---|
| KiCad 專案管理器 | `kicad`（取代現在的 KiCanvas 檢視器入口） | 12A | 開啟 `.kicad_pro`、專案樹、啟動原理圖與符號編輯器、`kicad-cli` 匯出；KiCad 選單、範本、封存未做（`KICAD10_STATUS.md` §1.4） |
| 原理圖編輯器（Eeschema） | `schematic` | 13B | Phase 13 模型與工具大致完成；UI 未經瀏覽器實測 |
| 符號編輯器 | `symbol-editor` | 13B | Phase 13 完成（缺口見 PROGRESS） |
| 模擬器（ngspice） | `simulator` | 13C | 未開始 |
| PCB 編輯器（Pcbnew） | `pcb` | 15、16 | 未開始（`eda-core` 的 PCB 模型與連通性已完成） |
| 封裝編輯器 | `footprint-editor` | 14 | 未開始（3D 引擎完成） |
| 3D 檢視器 | `@webos/model3d` 擴充（PCB／封裝編輯器內的視窗） | 14、18 | 引擎完成 |
| 封裝指定工具（CvPcb）、符號／封裝選擇器 | 共用元件 | 13B、14 | 未開始 |
| Gerber 檢視器（GerbView） | `gerber-viewer` | 18 | 未開始 |
| 圖片轉換器（Bitmap2Component） | `image-converter` | 18A | 未開始 |
| PCB 計算機 | `pcb-calculator` | 18A | 未開始 |
| 圖框編輯器（Drawing Sheet Editor） | `drawing-sheet-editor` | 18A | 未開始 |
| 外掛與內容管理器（PCM） | `kicad` 內的對話框 | 18A | 未開始 |
| `kicad-cli`、Jobsets | `kicad` 的 Jobsets 面板＋前端輸出引擎；`kicad-cli` 只當 oracle | 18 | 只有 `kicad-cli` 匯出 |

## 2. 介面一致性

目標：**KiCad 使用者不看說明就能操作**。每個編輯器在「預設設定」下，與 KiCad 10.0.8（英文與繁中介面）並排比較時，下列項目一致。

### 2.1 視窗版面
- 由上到下：**選單列 → 上方主工具列 → 〔左工具列｜畫布｜右工具列〕→ 訊息面板（選取項目資訊）→ 狀態列**。狀態列欄位比照 KiCad：縮放、游標 X／Y、相對座標 dx／dy／dist、格點、單位、目前工具提示等。
- 可停靠面板與預設位置、預設開關狀態比照 KiCad：
  - 原理圖：屬性、選取過濾器（schematic selection filter）、階層導覽、搜尋、網路導覽、設計區塊（Design Blocks）。
  - 符號／封裝編輯器：函式庫樹、屬性、選取過濾器（封裝）、外觀（封裝）。
  - PCB：屬性、外觀（層／物件／網路三個分頁＋層預設與視圖）、選取過濾器、搜尋、網路檢查器（Net Inspector）、設計區塊。
- 面板可拖動、浮動、隱藏，版面依每個編輯器記憶（比照 KiCad 的視窗狀態保存）。
- 【v10】**工具列可自訂**（新增／移除／重排；設定存在使用者偏好）。
- WebOS 視窗的標題列格式比照 KiCad：`[*]<目前圖紙的檔名> [<根檔名>/<圖紙路徑>] — Schematic Editor`（根圖紙不加中括號）、`[*]<庫>:<符號> — Symbol Editor`、`<專案> — KiCad 10.0`，未存檔加 `*`，另有 `[Read Only]`、`[Unsaved]`。格式由 KiCad 10.0.8 實際讀出（`kicad10/titles.tsv`；2026-12-04 完成，D12A-33）。

### 2.2 選單、工具列、右鍵選單
- **選單樹（名稱、順序、分隔線、子選單、勾選狀態、顯示的快捷鍵）與 KiCad 10.0.8 完全相同**。Phase 12A 的第一步：在 KiCad 10.0.8 實際操作，把每個工具的選單樹、三條工具列的按鈕順序、主要右鍵選單逐項記錄成 `web/packages/kicad-ui/kicad10/<工具>.md`（附截圖，截圖不入 repo 也可，但清單要入 repo），之後的實作與驗收都以這份清單為準。
- 選單中暫時未實作的項目**照樣列出但停用**，滑鼠提示「尚未支援（Phase N）」，不可省略——讓位置記憶一致。
- 右鍵選單依選取內容變化（比照 KiCad：選取工具、各子選單如「Select」「Grid」「Zoom」等）。原理圖編輯器已依 KiCad 10.0.8 的記錄實作（`kicad10/schematic-context-*.md`，D12A-20～D12A-24）。

### 2.3 對話框
- 每個對話框的分頁、欄位、欄位順序、預設值、單位顯示與 KiCad 10 相同；欄位允許輸入算式（KiCad 的數值欄位支援 `1.27*2`、單位後綴 `mm`／`mil`／`in`）。
- 屬性對話框與屬性面板的多選編輯（不同值顯示 `<...>`）、「套用到其他相同物件」行為比照 KiCad。
- 【v10】**對話框內可復原／重做**（關閉前）。
- 設定階層比照 KiCad：偏好設定（使用者層級）／專案設定（Schematic Setup、Board Setup，存在 `.kicad_pro`）／文件設定，分頁與 KiCad 相同。

### 2.4 滑鼠、觸控板、選取
- 預設：滾輪縮放、中鍵拖曳平移、右鍵拖曳平移（可設定）、`Ctrl`／`Shift`＋滾輪平移；觸控板手勢；**完全比照 KiCad「偏好設定 → 滑鼠與觸控板」的所有選項**（縮放置中、自動平移、拖曳動作、修飾鍵對應）。
- 選取：點選、`Shift` 加選、`Ctrl`＋`Shift` 減選（依 KiCad 平台慣例）、左→右框選（完全包含）／右→左框選（相交）、【v10】**套索選取**、`Alt`／長按的「釐清選取」選單、選取過濾器、雙擊開屬性。
- 格點：使用者格點清單、快速格點 1／2（`Alt+1`／`Alt+2`）、格點覆寫（`Ctrl+Shift+G`，依物件類型）、格點原點、吸附（格點／物件，`Shift+S` 切換作用層吸附）。
- 單位：mm／mil／inch 切換（`Ctrl+U`），極座標顯示，相對原點（`Space`）。
- 點編輯器（拖曳頂點、中點、圓心半徑）、【v10】多邊形的**精確點編輯**、弧編輯模式（`Ctrl+Space`）、測量工具（`Ctrl+Shift+M`）。

### 2.5 外觀
- **色彩主題**：內建 KiCad 預設與 KiCad Classic 主題；可匯入／匯出 KiCad 的色彩主題 JSON（`colors/*.json`，格式相同），PCM 下載的主題直接可用。
- 介面深淺色跟隨 WebOS（PLAN 規則 11）；畫布配色由色彩主題決定（與 KiCad 相同的分離）。
- 字型：KiCad stroke font（自行依公開格式實作或使用可散佈的等效字形資料，授權先查）＋ TrueType／OpenType（含 CJK、使用者字型、嵌入字型）。
- 顯示選項（高對比、非作用層模式 `H` 三態、網路著色、飛線模式、填充顯示、草圖模式、跳線顯示…）的選項與預設值與 KiCad 相同。

### 2.6 跨工具行為
- Cross-probing（點原理圖選 PCB、反之亦然；網路高亮同步）、`F8` 從原理圖更新 PCB、從 PCB 反向註解、在符號／封裝編輯器中開啟（`Ctrl+E`）、編輯函式庫項目（`Ctrl+Shift+E`）、3D 檢視器（`Alt+3`）、資料手冊（`D`）。
- 多個 App 編輯同一專案時以 `.kicad_pro` 為中心同步；外部（另一個視窗、Git 拉取）改動檔案時比照 KiCad 提示重新載入，並沿用 WebOS 的 ETag 衝突偵測。
- 自動儲存與備份：比照 KiCad 的「備份到 `<專案>-backups/`」設定（數量、間隔、總量上限），加上 WebOS 的自動儲存（PLAN 規則 11）；兩者的關係寫入 `DECISIONS.md`。

## 3. 快捷鍵

### 3.1 預設快捷鍵
- **與 KiCad 10 的預設快捷鍵完全相同**：對照表見 [`KICAD10_HOTKEYS.md`](./KICAD10_HOTKEYS.md)（取自官方手冊「Actions reference」，239 個綁定）。沒有預設鍵的動作也要存在（原理圖手冊 382 個、PCB 536 個），使用者可自行指定。
- 同一個鍵依目前工具與焦點分派（例如互動式路由中 `V` 是換層打孔、`/` 是切換姿態、`Back` 是撤銷上一段），比照 KiCad 的「工具內快捷鍵優先於全域」。
- 單鍵快捷鍵在文字輸入欄位中不觸發（現有 `isTextInput` 規則）；IME 組字中不觸發。
- macOS：`Ctrl` 顯示與運作為 `Cmd`，與 KiCad macOS 版相同。

### 3.2 自訂
- 「偏好設定 → 快捷鍵」頁面與 KiCad 相同：依工具分組、搜尋、指定、衝突提示、還原預設（2026-12-05 完成，D12A-35；名稱、說明、區段與右鍵選單取自 KiCad 10.0.8 本身）。
- **匯入／匯出 KiCad 的 `user.hotkeys` 檔**（格式相同：每行「動作名稱 TAB 按鍵」），使用者可直接搬用自己在 KiCad 的設定。`Ctrl+F1` 顯示快捷鍵清單。匯入在快捷鍵頁的 Import Hotkeys...；KiCad 10 的快捷鍵頁沒有匯出按鈕（按 OK 時寫出設定資料夾中的 `user.hotkeys`），WebOS 的自訂值存在使用者設定，匯出方式待定（例如讓 Open Preferences Directory 對應到使用者的設定資料夾）。
- 現有 `@webos/settings` 的 `Shortcuts` 要擴充：動作 ID 用 KiCad 的動作名稱（例如 `eeschema.InteractiveDrawing.drawWire`，Phase 12A 在 KiCad 匯出的 `user.hotkeys` 確認實際名稱）、工具／上下文範圍、替代鍵（KiCad 每個動作可有兩個鍵）。

### 3.3 瀏覽器保留鍵
一般視窗模式下，`Ctrl+N`、`Ctrl+T`、`Ctrl+W`、`Ctrl+Shift+N`、`Ctrl+Shift+T`、`Ctrl+Shift+W` 等鍵瀏覽器不讓網頁攔截（`KICAD10_HOTKEYS.md` 標為「保留」）。處理方式：
1. **全螢幕＋Keyboard Lock**（Chromium：`navigator.keyboard.lock()`，須由 WebOS 頂層視窗呼叫，再把按鍵轉給 App 的 iframe）：與 KiCad 完全相同。WebOS 提供「EDA 全螢幕模式」開關，預設提示使用者（2026-12-04 完成，D12A-34：標題列 ⛶ 與視窗選單，第一次開啟 EDA App 時提示；以真實按鍵在 Chromium 與 Firefox 驗收，見 `KICAD10_HOTKEYS.md` §5.1）。
2. **一般模式**：保留鍵自動加上替代鍵（規則固定：`Ctrl` → `Ctrl+Alt`，例如 `Ctrl+W` → `Ctrl+Alt+W`；若與其他預設鍵衝突，改用 `Alt+Shift`），選單與快捷鍵清單顯示替代鍵，並標示「瀏覽器保留」。
3. 標為「攔截」的鍵（`F1`、`F3`、`F5`、`Ctrl+L`、`Ctrl+P`、`PgUp`、`Space`…）一律 `preventDefault()`，Phase 12A 以 Playwright 在 Chromium 與 Firefox 實測每一個鍵，結果回寫 `KICAD10_HOTKEYS.md`（2026-12-04 完成，見該檔 §5）。
4. WebOS 殼層自己的快捷鍵在 EDA App 取得焦點時讓位（不得吃掉 KiCad 的鍵）；殼層需要的鍵改用 `Super` 或殼層選單。

### 3.4 驗收
- 自動化測試讀 `KICAD10_HOTKEYS.md` 的表格，逐列確認：動作存在、預設鍵相同（或在保留鍵規則下有替代鍵）、範圍正確。
- 匯入一份 KiCad 10.0.8 匯出的 `user.hotkeys`（含自訂值），匯出後內容相同。
- 瀏覽器實測：Chromium 與 Firefox，每個「攔截」鍵都能觸發 App 動作而沒有瀏覽器副作用。

## 4. 功能清單

標示：**【v9】**／**【v10】** 是對照官方 9.0／10.0 發布公告確認過、在該版新增的功能（容易漏掉）；沒標示的不代表一定是舊功能。清單以 KiCad 10.0.8 實際程式為準：Phase 開工時若發現 10.0.8 有本清單沒列的功能，補進來；列了但 10.0.8 沒有的，刪掉並記錄。括號內是負責的 Phase。每一項都要進入 §5 的狀態表。

### 4.1 共用（12A）
- 動作系統（每個選單項目、工具列按鈕、快捷鍵都對應同一個動作物件，含啟用條件與勾選狀態）、工具框架（互動工具的狀態機、`Esc` 取消、`End`／`Return` 完成、重複上一個物件 `Ins`）。
- 復原／重做（含工具中途）、剪下／複製／貼上（含 `Copy as Text`、`Paste Special`）、與 KiCad 桌面版之間的剪貼簿互通（KiCad 以 S-expression 文字放剪貼簿）。
- 尋找（`Ctrl+F`）、尋找取代（`Ctrl+Alt+F`）、搜尋面板（`Ctrl+G`）、標記導覽（`Ctrl+Shift+F3`）。
- 列印（產生 PDF 後交給 PDF 檢視器列印，見 §6）、頁面設定、圖框與標題欄（`.kicad_wks`）、文字變數（`${…}`，專案與系統變數）。
- 偏好設定（共用：路徑與環境變數 `KICAD10_*`、字型、滑鼠觸控板、快捷鍵、備份、語言）；函式庫表管理（全域／專案的 `sym-lib-table`、`fp-lib-table`、`design-block-lib-table`）。
- 專案管理器：專案樹、從範本新建、開啟／最近、封存／解封存（zip）、檔案啟動器、`.kicad_pro`／`.kicad_prl` 讀寫、專案 Git 整合（範圍以 KiCad 10.0.8 實際功能為準；後端沿用 git-service）、【v9】Jobsets 面板（18）、匯入非 KiCad 專案（17）、PCM 入口（18A）。
- 【v9】嵌入檔案（字型、資料手冊、3D 模型嵌入 `.kicad_sch`／`.kicad_pcb`／函式庫）。

### 4.2 原理圖編輯器（13B）
- 放置：符號（選擇器：搜尋、預覽、封裝預覽、最近使用、單元與 body style 選擇）、電源符號（全域與【v10】**本地電源符號**）、導線、匯流排、匯流排入口、從匯流排展開（`C`）、網路標籤、全域標籤、階層標籤、指示標籤（net class directive）、文字、文字方塊、表格、線／矩形／圓／弧／Bezier、圖片（【v10】**拖放圖片**）、階層圖紙與圖紙接腳（從子圖紙匯入接腳）、junction、no-connect、【v9】規則區域、【v9】設計區塊（【v10】功能擴充）。
- 【v10】**群組**（比照 PCB 的群組：建立、解散、進入群組、鎖定）。
- 【v10】**交叉跳線顯示（hop-over）**：未連接的導線交叉顯示為跳弧（顯示選項）。
- 【v10】拖曳時**即時更新 junction**，以及拖曳會造成短路時的**警告與連通預覽**。
- 線段模式（自由／90°／45°，`Shift+Space`）、姿態切換（`/`）、拖曳（`G`，保持連線）與移動（`M`）、旋轉、鏡射、自動放置欄位（`O`）、對齊格點、清理。
- 編輯：屬性面板、欄位編輯（`U`／`V`／`F`）、**符號欄位表**（大量編輯＋BOM 匯出預設）、大量編輯文字與圖形屬性、變更符號／從函式庫更新、交換（`Alt+S`）、【v10】**腳位與閘交換（pin／gate swap）**，雙向註解到 PCB。
- 階層：階層導覽（`Ctrl+H`）、上一頁／下一頁（`PgUp`／`PgDn`）、返回／前進／上層（`Alt+←／→／↑`）、多實例圖紙、頁碼。
- 標註（排序與編號選項、依圖紙編號、重設）、反向註解、從 PCB 反向註解。
- ERC：KiCad 10 的**全部**規則類型（含目前缺的 bus 類規則、`lib_symbol_mismatch`、封裝連結、模擬模型問題）、腳位衝突矩陣編輯器、嚴重度、排除（含註解）、標記導覽。
- 網路類別與指定（模式、指示標籤）、匯流排別名、【v9】元件類別（component classes）、【v10】**變體（variants）**：同一張原理圖的多個版本（屬性差異、不同 BOM），變體選擇器影響 BOM、輸出與 PCB。
- 【v10】**跳線（jumpers）**：符號腳位／封裝焊盤的內部相連組，同網路、PCB 不顯示飛線。
- DNP、不放入 BOM、不放入電路板、不參與模擬旗標；網路高亮（`` ` ``）、網路導覽、下一個／上一個網路項目（`Tab`）、選取連線（`Ctrl+4`）、選取節點（`Alt+3`）。
- 輸出：網表（KiCad、OrcadPCB2、Allegro、PADS、CADSTAR、SPICE、SPICE 模型）、BOM（產生器＋欄位表）、繪圖輸出 PDF／SVG／DXF／PostScript、列印、Update PCB（`F8`）。
- 函式庫：KiCad 格式、舊版 `.lib` 匯入與救援、資料庫函式庫（見 §6）、HTTP 函式庫、封裝指定工具（CvPcb：過濾、預覽、關聯檔）。

### 4.3 模擬器（13C）
- ngspice（WASM，在 Worker；授權先查）；分析：OP、DC、AC、TRAN、Noise、S-參數、極零點、FFT 等 KiCad 10 提供的全部分析；探針（`Shift+P`）、調整器（`Shift+T`）、量測、游標、多分頁圖表、工作簿 `.wbk`、模型指定對話框（內建模型、函式庫模型、原始 SPICE）、【v10】繪圖工具的改進（比照 10.0.8）。
- 驗收：KiCad demo 中的模擬範例結果與 KiCad 10.0.8（ngspice 同版本）數值誤差 < 0.1%。

### 4.4 符號編輯器（13B）
- 現有功能（Phase 13）＋：【v10】**多個替代 body style**（不只 De Morgan）、【v10】**腳位表 CSV 匯入／匯出**、【v10】跳線腳位組、符號檢查器、圖形頂點拖曳（目前缺）、匯入圖形（DXF／SVG）、電源符號（全域／本地）、嵌入字型、與原理圖的「從函式庫更新」雙向流程。

### 4.5 封裝編輯器（14）
- 原 Phase 14 的全部內容（焊盤、陣列、圖形、courtyard、封裝精靈、3D 模型管理與預覽）＋：
- **padstack**（各層不同的焊盤形狀與尺寸）、自訂焊盤（以圖形編輯焊盤 `Ctrl+E`）、net tie、私有層、【v10】**內層物件**（圖形、keepout 等可放在內層）、【v10】跳線焊盤組、封裝檢查器、與函式庫比較、錨點（`Ctrl+Shift+N`）、封裝選擇器（含 3D 預覽）。

### 4.6 PCB 編輯器（15）
- 電路板設定（Board Setup 全部分頁）：實體疊層（含介電資料、阻抗資訊）、板面處理、阻焊／錫膏、文字與圖形預設、格式、設計規則約束、預設尺寸（線寬、via、差分對）、teardrop、長度調校樣式、【v10】**調校設定檔（tuning profiles，各層佈線參數）**、網路類別、【v9】元件類別、自訂規則（custom rules 完整語法）、【v10】**圖形化規則編輯器**（與自訂規則語言互通）、違規嚴重度、文字變數、嵌入檔案。
- 放置：封裝（`A`、取得並移動 `T`）、從原理圖更新、打包並移動（`P`）、排列、對齊／分佈、陣列（`Ctrl+T`）、相對定位（`Shift+P`）、精確移動（`Shift+M`）、翻面（`F`）、鎖定（`L`）、群組、【v10】**PCB 設計區塊**（建立與管理板面佈局庫）、【v9】多通道（依規則區域重複佈局）、規則區域／keepout、變更封裝、從函式庫更新、【v10】腳位／閘交換。
- 繪圖：線、弧、矩形（【v10】**原生圓角矩形**）、圓、多邊形、Bezier、文字、文字方塊、表格、尺寸標註（對齊、正交、中心、半徑、引線）、【v10】**條碼**、參考圖片、匯入圖形（DXF／SVG，`Ctrl+Shift+F`）、【v10】**圖形的網紋（hatched）填充**、【v10】多邊形精確點編輯、建立轉角（`Ins`）。
- 覆銅：實心／網格填充、優先級、熱釋放（含各焊盤覆寫）、孤島移除、【v9】覆銅管理器、挖空（`Shift+C`）、相似覆銅（`Ctrl+Shift+.`）、合併、填充全部（`B`）／清除填充（`Ctrl+B`）、增量填充。
- 檢查：DRC（KiCad 10 的**全部**檢查：間距、孔、環寬、courtyard、絲印、板邊、阻焊橋接、【v9】爬電距離（creepage）、長度／偏移／【v10】時間、差分對間隙、via 數量、實體間距、與函式庫一致、與原理圖一致…）、【v10】**DRC 錯誤的建議修正動作**、標記與排除、網路檢查器、間距與約束解析檢查器、電路板統計、測量、與函式庫比較封裝、搜尋面板。
- 顯示：外觀面板（層、物件、網路與網路類別顏色、層預設、視圖）、層透明度（`{`／`}`）、高對比、非作用層模式（`H`）、網路著色、飛線模式、翻轉視角、草圖走線（`K`）、3D 檢視器（`Alt+3`）。
- Teardrop（自動與手動、各類型參數）。

### 4.7 互動式佈線與調校（16）
- 單線（`X`）、差分對（`6`）、佈線選取項目（`Shift+X`／`Shift+E`）、從另一端（`Ctrl+E`）、嘗試完成（`F`／`Shift+F`）、模式：高亮衝突／繞行（walkaround）／推擠（shove）、姿態（`/`）、轉角模式 45／90／弧 45／弧 90（`Ctrl+W` 等）、弧形走線。
- 過孔：通孔（`V`）、盲埋孔（`Alt+Shift+V`）、微孔（`Ctrl+V`）、選層打孔（`<`、`Alt+<`）、換層（`PgUp`／`PgDn`／`+`／`-`、層對預設 `Shift+V`）、via 尺寸（`'`／`\`）、線寬（`W`／`Shift+W`）、自訂尺寸（`Q`）。
- 拖曳（`D` 45°、`G` 自由）、取消佈線（`Back`）、刪除整條（`Shift+Del`）、清理走線與過孔、選取連線（`U`）。
- 長度調校：單線（`7`）、差分對長度（`8`）、差分對偏移（`9`）、調校中調整振幅與間距（`1`–`4`）；【v10】**時域調校**（以延遲而非長度為約束、與 DRC 一致的演算法）、【v10】調校設定檔。
- 4–32 層與盲埋孔、微孔（KiCad 支援的層數上限）。
- ~~選配：Freerouting（DSN／SES，docker 驅動、預設關閉）~~【使用者 2026-12-10】先移除（見 PLAN Phase 16）；Specctra DSN 匯出與 SES 匯入仍在 §4.9、§4.11。

### 4.8 3D 檢視器（14、18）
- 板子疊層（板厚、銅、阻焊、絲印、表面處理）＋元件模型；OpenGL 等效的即時模式＋**光線追蹤模式**（WebGL path tracer 或 Worker 計算，品質近似即可，記入 DECISIONS）。
- 視角快捷鍵（`Z`／`Shift+Z`／`Y`／`Shift+Y`／`X`／`Shift+X`、`R`／`Shift+R`、`F` 翻面、`Home`、`Space` 設樞軸、方向鍵）；依類型顯示／隱藏模型（`T` 通孔、`S` SMD、`V` 未指定、`P` 不在 POS、`D` DNP）、板色預設、材質模式、匯出圖片、與 PCB 的 cross-probing。

### 4.9 製造輸出與 Jobsets（18）
- 繪圖輸出：Gerber（X2、Protel 副檔名、減去阻焊、使用鑽孔原點…KiCad 繪圖對話框全部選項）、PDF、SVG、DXF、PostScript。
- 鑽孔（Excellon、Gerber X2、鑽孔圖）、元件位置（CSV／ASCII／Gerber）、BOM、IPC-D-356、IPC-2581、ODB++、GenCAD、IDF、VRML、Specctra DSN、Hyperlynx、STEP／STEPZ／BREP／XAO／GLB／PLY／STL／U3D、【v10】**3D PDF**、輸出渲染圖、匯出封裝到函式庫。
- 【v9】**Jobsets**（`.kicad_jobset`）：定義多個輸出工作與目的地（資料夾、壓縮檔），一鍵執行；與 `kicad-cli jobset run` 結果相同。
- JLCPCB／PCBWay 等 profile 維持原計畫（附加功能，不在 KiCad 內）。
- 驗收：全部輸出與 `kicad-cli` 10.0.8 差分比對（Gerber 以影像與 X2 屬性比對、文字輸出以正規化後的文字比對）。

### 4.10 Gerber 檢視器（18）
- 原 Phase 18 Viewer 的全部內容＋ KiCad GerbView 的功能：Gerber 工作檔（`.gbrjob`）、D-code 列表與顯示、X2 屬性顯示、各層排序、「匯出到 PCB 編輯器」、層對應、清除層、多種顯示模式。

### 4.11 匯入（17）
- 原 Phase 17 的 EasyEDA（Std／Pro／LCSC）全部保留，另加 KiCad 10 的所有匯入器：Altium（Designer／CircuitStudio／CircuitMaker 的原理圖、PCB、函式庫）、CADSTAR、EAGLE（原理圖、PCB、函式庫）、Fabmaster、【v10】**Allegro**、【v10】**PADS**、【v10】**gEDA／Lepton PCB**、LTspice 原理圖、舊版 KiCad（`.sch`／`.lib`／舊 `.kicad_pcb`／`.mod`）、Specctra SES、網表匯入、DXF／SVG 圖形匯入。
- 全部走 `Reader → EdaIR → Writer` 架構與匯入報告（原 Phase 17）。
- 驗收：每種格式至少 3 個真實檔案，匯入結果與 KiCad 10.0.8 匯入同一檔案後的結果比對（元件數、焊盤數、網路、座標誤差 < 0.01 mm）。

### 4.12 其他工具（18A）
- **PCB 計算機**：KiCad 10 的全部分頁（穩壓器、衰減器、E 系列、色碼、傳輸線、via 尺寸、線寬、電氣間距、板級分類、電化學腐蝕、熔斷電流…，以 10.0.8 實際分頁為準）。
- **圖片轉換器**：點陣圖 → 符號／封裝／圖框／PostScript，臨界值、反相、尺寸與 DPI；向量化演算法自行實作（KiCad 用的 potrace 是 GPLv2，**不得使用**，可評估非 GPL 的替代品並記錄授權）。
- **圖框編輯器**：`.kicad_wks` 的完整編輯（文字、線、矩形、圖片、重複、頁面條件）。
- **PCM**：瀏覽 KiCad 官方與自訂套件庫、安裝函式庫／色彩主題／外掛；下載經 eda-service 代理（快取、限速、admin 可關閉）；套件安裝在使用者的 VFS 目錄。
- **腳本與外掛**：以 KiCad 的 IPC API（KiCad 9 起的 protobuf API）為對外介面；Python 外掛以 Pyodide 在 Worker 執行並提供 `kicad-python`（kipy）相容層（授權與記憶體先評估，結果記入 DECISIONS；不可行時列入 §6）。舊的 SWIG `pcbnew` 模組不支援。

## 5. 狀態追蹤與整體驗收

- Phase 12A 開工時建立 `docs/KICAD10_STATUS.md`：把 §4 每一個項目（再細分到選單項目層級，以 `web/packages/kicad-ui/kicad10/` 的清單為準）列成一列：`功能 | Phase | 狀態（✅／🔶／❌／🚫） | 驗收證據 | 備註`。每個 Phase 結束時更新。
- 每個 Phase 的驗收除了 PLAN.md 該 Phase 的條件，還要：
  1. 該 Phase 負責的 §4 項目全部 ✅（或 🚫 且使用者已核准替代方案）。
  2. 該工具的選單樹、工具列、快捷鍵與 `web/packages/kicad-ui/kicad10/`、`KICAD10_HOTKEYS.md` 自動比對 100% 一致。
  3. 與 KiCad 10.0.8 並排的截圖比對（預設設定、深淺色各一）交給使用者確認。
  4. 檔案往返：本系統存的檔案以 KiCad 10.0.8 開啟無警告、無變更提示；KiCad 10 存的檔案在本系統開啟後不損失任何資料（未知欄位保留，PLAN 規則 7）。
  5. 有 `kicad-cli` 對應功能者做差分測試（ERC、DRC、網表、BOM、所有輸出）。
- **整體完成（KiCad 10 parity）**：`KICAD10_STATUS.md` 沒有 ❌；並以 KiCad 官方 demo 全部專案完成「開啟 → 編輯 → ERC／DRC → 全部輸出 → 存檔 → KiCad 10.0.8 開啟」的端到端流程。

## 6. 瀏覽器不可行項目與替代方案（需使用者核准）

| KiCad 功能 | 限制 | 預定替代 |
|---|---|---|
| 原生檔案對話框 | 瀏覽器沒有 | WebOS VFS 檔案對話框，版面比照 KiCad 對話框的選項 |
| 直接列印 | App 在 iframe 中（見 Phase 11A） | 產生 PDF 後用 PDF 檢視器下載／列印 |
| 資料庫函式庫（ODBC） | 瀏覽器無 ODBC | eda-service 提供 SQLite 來源；或改用 HTTP 函式庫 |
| SWIG Python（`pcbnew` 模組）、外掛的原生執行 | 無本機 Python | IPC API＋Pyodide（§4.12）；需要原生套件的外掛不支援 |
| 3Dconnexion SpaceMouse | — | WebHID（選配，Chromium only） |
| 瀏覽器保留快捷鍵 | 見 §3.3 | 全螢幕 Keyboard Lock 或替代鍵 |
| 超大 STEP（> 約 10 MB） | OCCT WASM 堆積上限（PROGRESS Phase 14） | 維持現況的明確錯誤；另評估分段或 eda-service 端轉換（RPi4 記憶體限制） |

## 7. 已確認的決定

| 日期 | 決定 |
|---|---|
| 2026-12-04 | 目標：完整 KiCad 10（10.0.8 為基準）功能、介面與快捷鍵一致 |
| 2026-12-04 | 圖示自繪相似圖示，不使用 KiCad 的 GPL 圖示 |
| 2026-12-04 | 開發順序：先做共用 KiCad 介面框架（12A），再依原理圖（13B）→ 封裝（14）→ PCB（15）→ 佈線（16）→ 製造輸出（18），之後匯入（17）、模擬器（13C）、其他工具（18A） |
