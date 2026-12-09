# KiCad 10.0.8 偏好設定 PCB Editor 各頁與效果（D15-29）

錄製腳本：`scripts/kicad10-ui/dialogs/rec-pcb2.sh`（六頁的控制項 → `pcb-*.txt`）、`rec-pcb46.sh`（下拉選項 → `pcb-*-choices.txt`，
第一次存的 `pcbnew.json` → `pcbnew-defaults.json`）、`rec-pcb47.sh`（格點樣式、游標、座標軸、Grid Settings 對話框 → `pcb-gridsettings.txt`）、
`rec-pcb48.sh`（Colors 清單捲到底）、`rec-pcb49.sh`（Colors 頁的主題下拉）。板子都是 `demos/pic_programmer`；截圖 1400×900，只用來量測，沒有存進來。

## 預設值（`pcbnew-defaults.json`）

- 格點：22 個（25.4 mm … 0.01 mm），`fast_grid_1` = 15（0.5000 mm）、`fast_grid_2` = 16（0.2500 mm），目前格點 0.5000 mm。
- 覆寫格點（全部關、`overrides_enabled` 開）：Footprints/pads 0.25、Tracks 0.05、Vias 0.1、Text 0.1、Graphics 0.5 mm。
- 格點顯示：粗細 1.0、最小間距 10 px、樣式 Dots、Snap to grid Always；游標 Small crosshairs、Always show crosshairs 開。
- 顯示：Net names 在 pads 與 tracks 都顯示、Show pad numbers、Show pad clearance 開，track clearance「Show when routing w/ via clearance at end」；
  Show page limits 開；顯示原點 Page origin、X 向右、Y 向下增加。
- 編輯：旋轉步進 90°、翻面 Left/right、`<ESC>` 清除網路高亮開、Ctrl 點擊是 Toggle selection；Show courtyard collisions 開、自動重填覆銅關。
- 色彩主題：`_builtin_default`（KiCad Default）。

## 畫布上的效果

| 項目 | 實測 |
| --- | --- |
| 格點 Lines | 1 px 線；從格點原點起每第 10 條是 3 px；顏色同 Dots（#848484） |
| 格點 Small crosses | 每個格點一個十字，臂長 6 px（水平 x−3…x+2、垂直 y−3…y+2）；每第 10 個不加粗 |
| 格點的位置 | 格點畫在最底下：板子區域的陰影、覆銅與絲印都蓋在上面。格線經過覆銅處是 (94,124,166)，即 (132,132,132) 被 α≈0.74 的覆銅蓋過；板子區域內是 (121,121,121) |
| Small crosshairs | 主題的 cursor 色、50% 透明；以吸附後的點為中心，水平 x−40…x+39、垂直 y−40…y+39（80 px） |
| Full window／45 degree crosshairs | 同色同透明度；水平與垂直線（或兩條 45° 斜線）橫跨整個畫布 |
| X 向左、Y 向上增加 | 狀態列 X、Y 與 dx、dy 都變號（`X -146.5000  Y -83.0000`、`dx -146.5000  dy -83.0000`），dist 不變 |

## 對話框

- **Grids 頁**：清單 240 px 寬，打開時選取目前的格點（0.5000 mm）；Fast Grid Switching 的下拉 255 px、Grid Overrides 的下拉 221 px 且左緣對齊，
  兩組的右緣相同（原理圖是 213／169 px，寬度取決於文字）。
- **Grid Settings**（＋／✎，`pcb-gridsettings.txt`）：外框 261×228、內容 259×207；Name [121×34]「(optional)」、X [121×34]「mm」、☑ Linked、
  Y（停用）「mm」；Cancel、OK 85×34。新增時 X、Y 預設是 0，游標在 Name。原理圖的 ＋／✎ 開同一個對話框、單位 mils
  （rec-pcb50 `sch-gridsettings-add.txt`／`-edit.txt`）；編輯 25 mils 時 X 顯示 25、勾著 Linked 的 Y 仍顯示停用的 0。
  格點清單一路延伸到頁底（原理圖 234,50～474,800），按鈕列在最下面，刪除鈕和 ＋ ✎ ↑ ↓ 隔開約 20 px。
- **Display Options**：Grid Display 的標籤一欄、控制項左緣對齊，Grid thickness 與 Minimum grid spacing 後面都有「pixels」。
- **Editing Options**：Magnetic Points 三列的標籤一欄、下拉左緣對齊。
- **Colors**：115 項（F.Cu 用板上的層名，例如 top_layer；In1–In30.Cu、B.Cu、18 個非銅層、User.1–45、20 個物件依名稱排序）；
  色票 48×21，半透明的色彩放在 6 px 深色棋盤格（#000／#252525）上；Selection highlight 沒有主題鍵，顯示「未指定」的淺色棋盤格。
  **主題下拉只有 KiCad Default (read-only)、---、New Theme...**：沒有 KiCad Classic（原理圖的 Colors 頁才有；它的 board 區和 Default 相同）。
- **Toolbars**：Left、Right、Top main、Top auxiliary 四條。

## 座標（rec-pcb50）

- 顯示原點改成 Drill/place file origin（pic_programmer 的 aux_axis_origin 62.23, 153.67）、X 向左、Y 向上之後，**Properties 面板**的
  Position X／Y 跟著換算：U1 (179.07, 109.22) 顯示 −116.84 mm／44.45 mm，過孔 (189.865, 110.49) 顯示 −127.635／43.18；
  預設（頁面原點、X 向右、Y 向下）時就是檔案座標。**Footprint Properties** 對話框的 Position X／Y 也一樣（`pcb50-fpprops-aux`）。
- 狀態列的 X／Y 換算相同，dx／dy 只變號（15-H4 已做）。長度、尺寸、半徑、偏移不換算。

## 封裝編輯器（rec-pcb51；頁面控制項樹在 `fp-*.txt`）

- 從封裝編輯器開 Preferences 時 Footprint Editor 展開：Display Options、Grids、Origins & Axes、Editing Options、Colors、Toolbars、
  Footprint Defaults、Graphics Defaults、User Layer Names。
- **Display Options**：單欄，Grid Display（同 PCB）、Cursor、Pads（Use via color…，預設關）、Clearance Outlines（Tracks 預設
  「Do not show clearances」、Show pad clearance 預設關）。
- **Grids**：清單同 PCB 的 22 個；Fast Grid 0.5／0.25 mm；覆寫只有 Pads 0.25、Text 0.1、Graphics 0.5，預設都沒勾。
- **Origins & Axes**：只有 X Axis、Y Axis（沒有 Display Origin，原點是封裝錨點）。改成 X 向左、Y 向上後，選著封裝時
  Properties 的 Position 是 0／0（錨點本身）；焊盤座標與狀態列的變號沒有錄到，推定和 PCB 編輯器相同。套用設定後畫面上的
  原點軸線不見了（`pcb51-axes.png`；原因不明，沒有照做）。
- **Colors**：主題下拉 KiCad Classic (read-only)、KiCad Default (read-only)、---、New Theme...（**有 Classic**，PCB 沒有）；
  色票只有 20 項、不捲動：F.Cu、Internal Layers、B.Cu、Anchors、Background、Board outline area、Courtyard collision shadow、
  Cursor、DRC errors、DRC exclusions、DRC warnings、Drawing sheet、Grid、Grid axes、Helper items、Locked item shadow、
  Non-plated holes、Page limits、Points、Ratsnest；右邊沒有預覽。
- **Toolbars**：Left、Right、Top main 三條。
- **User Layer Names**：「User layers:」下拉 0–9（預設 4，49×34），下面 User Layer Names 表格（Layer／Name 兩欄，Layer 欄 288 px，
  預設是空的），底下 ＋ 與刪除鈕。封裝編輯器的圖層清單到 User.4。
