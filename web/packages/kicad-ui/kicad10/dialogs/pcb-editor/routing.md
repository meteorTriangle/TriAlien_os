# KiCad 10.0.8 的手動佈線（15-I）：錄製與量測

錄製 rec-pcb52（基本操作、Place Vias、移動時的飛線、Interactive Router Settings）、rec-pcb53（滑鼠軌跡與姿態）、
rec-pcb54（網路類別、預定義尺寸、背面焊盤、走線中間開始、Backspace、PgDn）。板子由 `scripts/kicad10-ui/routedemo.py`
產生：U1（U4 封裝，SMD 焊盤 1–4 在 (93, 94/96/98/100)，網路 N1–N4）、J1（J3 封裝，通孔焊盤 1–3 在 (110, 94/100/103)，
N1、N2、N4）、B1（背面 SMD 焊盤在 (106,107)，N3）。`rules` 版的專案檔多了預定義線寬 0.5、過孔 0.8/0.4、
網路類別 Power（0.3/0.4/0.8/0.4，N1）。KiCad 存出的板子在 `web/packages/pcb-core/fixtures/route/`（實驗名稱.kicad_pcb）。
Interactive Router Settings 的元件樹在 `router-settings.txt`。

## 操作

- **X 在畫布上**：在游標處立刻開始佈線；從工具列或選單進入時等第一次點擊。狀態列右邊「Route Single Track」。
- **起點**：焊盤上 → 焊盤中心、它的網路；焊盤只在另一層（B1）→ 作用層換過去（bk）；空白處 → 沒有網路（`(net "")`），
  網路類別 Default；走線中間 → 在起點把走線切成兩段，線寬用那條走線的（mid，訊息面板「(from existing track)」）。
- **點一下**：固定到游標的所有段（Fix all segments on click 預設勾）。點在同網路的焊盤、過孔或走線上就完成這條線，
  回到工具的待命狀態（x1 after：狀態列仍是 Route Single Track）。
- **雙擊**：在游標處結束（x4：線頭懸空）。
- **Esc**：第一次丟掉還沒固定的段、留在工具（x5 esc1）；第二次離開工具（x5 esc2）。
- **V**（預設熱鍵表裡 `pcbnew.Control.layerToggle` 在 `InteractiveRouter.PlaceVia` 前面，佈線中是放過孔）：在線頭放過孔，
  點下去後才換層（x6：按 V 後作用層仍是 F.Cu，點擊後的段在 B.Cu）。
- **PgUp／PgDn**：還沒有固定的段而且起點不限層（空白處、通孔焊盤、過孔）→ 整條換層（lay）；否則在線頭放過孔（pg）。
  工具列的作用層兩種情況都立刻換。
- **Backspace**（`deleteLastPoint` 在 `UndoLastSegment`、`unrouteSegment` 前面，佈線中退一段）：拿掉最後固定的一段（bs）。
- **/**（`arcPosture` 在 `SwitchPosture` 前面）：佈線中切換 45° 姿態（x2p）。
- **Remove redundant tracks**（預設勾）：同方向相接的段合併（x3：(94,100)→(100,106) 與之前固定的段）。
- **Place Vias（Ctrl+Shift+X）**：網路取游標下的物件，空白處沒有網路（via1）；在走線上時過孔放在中心線上並把走線切成兩段
  （via2）；尺寸用網路類別或 Via 下拉。放完留在工具；狀態列「Place Vias」。

## 姿態（Use mouse path to set track posture，預設勾）

14 個實驗歸納出的規則（推定，所有錄到的情況都符合）：

- 游標第一次離開這一段的起點 ≥ 半徑（約 50 px；Zoom 7.91 時 ≈ 1.77 mm）時看方向：離水平／垂直 10° 以內 → 先直線；
  離 45° 10° 以內 → 先斜線；其他角度維持預設。
- 預設：起點先直線；點一下之後跟著最後固定的那段（直線結尾 → 先直線，斜線結尾 → 先斜線）。
- 從焊盤出發時不看軌跡（p1、p2 都是先直線）。
- 回到半徑的一半以內重新判斷。`/` 手動切換。

| 實驗 | 軌跡 | KiCad 的結果 |
|---|---|---|
| x2 | 直接斜向 (93,96)→(110,100) | 先直線 (93,96)-(106,96)-(110,100) |
| x2p | 同上再按 / | 先斜線 (93,96)-(97,100)-(110,100) |
| x2t | 先往下 4 mm 再往右 | 三段（walkaround 繞開 U1.3，Phase 16） |
| f1 | 空白處 (96,106) 斜向到 (104,110) | 先直線 |
| f2 | 先 45° 到 (99,109) 再到 (104,110) | 先斜線 |
| f3 | 先水平到 (99,106) 再到 (104,110) | 先直線 |
| f4 | 先往下 2 mm 再到 (104,110) | 先直線（下 2 mm 時還在半徑內，推定） |
| f5 | (96,104) 斜向到 (103,110) | 先斜線 (96,104)-(102,110)-(103,110) |
| c1 | 點在 (100,107)（斜線結尾）後到 (108,105) | 先斜線 |
| c2 | 同 c1，中途先水平到 (103,107) | 先直線 |
| c3 | 點在 (100,103)（直線結尾）後到 (108,107) | 先直線 |
| p1／p2 | 從焊盤出發，先斜／先往下 | 都先直線 |

## 訊息面板（佈線中）

`Routing Track: N1`／`Resolved Netclass: Default`、`Corner Style`／`45-degree`、`Mode`／`Walk around`、
`Track Width: 0.2000 mm`／來源、`Min Clearance: 0.2000 mm`／來源。

- 線寬來源：`(from netclass 'X')`、`(from user choice)`（Track 下拉選了預定義線寬，tw）、`(from existing track)`（mid）。
- 間距來源：專案檔有定義那個網路類別時 `(from netclass 'X')`（pw），沒有時 `(from )`（x1：Default 只是內建）；
  沒有網路時 `0.0000 mm`／`(from board minimum clearance)`（free）。

## 畫面

- 佈線中其他物件的顏色 ×0.5（板子陰影也是），這條網路的物件往白色混 0.5（焊盤、走線、它們的間距外框、鍍通孔變灰
  (127,135,145)、孔環變淺黃）；焊盤編號不變。
- 這條網路的飛線維持佈線開始時的樣子、不重算（x3 fixed：固定一段後 U1.4→J1.3 還在），疊到背景後往白混 0.5、不透明，
  約 (128,163,173)（平常 (31,127,140)）。
- 線頭：層色的 HSV 飽和度 0.905、明度 0.885（F.Cu 實測 (222,21,24)）；外圍 rgba(81,81,81,0.8) 的間距帶；固定的段外圍
  rgba(101,101,101,0.5)。線頭到最近同網路目標的飛線約 (102,200,209)。
- 線頭中間 1 px 的白色中心線、格點在佈線中變暗沒有照做。

## Interactive Router Settings（Route › Interactive Router Settings…，Ctrl+<）

526×287。左邊 Mode 框 212×213：Highlight collisions（底下縮排 23 px 的 Free angle mode、Allow DRC violations）、Shove
（Shove vias、Jump over obstacles）、Walk around（預設）；沒選到的模式底下的勾選框停用。每列 21 px、間隔 3 px，三組之間
多 12 px。右邊 General Options 框 277×213，每列 28 px：Remove redundant tracks ✓、Optimize pad connections ✓、
Smooth dragged segments ✓、（隱藏的 Suggest track finish 仍佔一列）、Optimize entire track being dragged、
Use mouse path to set track posture ✓、Fix all segments on click ✓。兩框相隔 15 px。

## 移動封裝時的飛線（rats）

M 移動 J1 時，跟它相連的網路即時重算飛線（移動的部分和不動的部分之間），其他網路的飛線不變；Esc 取消後回到原本的飛線。
