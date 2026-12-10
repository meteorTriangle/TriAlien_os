# KiCad 10.0.8 的手動佈線（15-I 起）：錄製與量測

錄製 rec-pcb52（基本操作、Place Vias、移動時的飛線、Interactive Router Settings）、rec-pcb53（滑鼠軌跡與姿態）、
rec-pcb54（網路類別、預定義尺寸、背面焊盤、走線中間開始、Backspace、PgDn）。板子由 `scripts/kicad10-ui/routedemo.py`
產生：U1（U4 封裝，SMD 焊盤 1–4 在 (93, 94/96/98/100)，網路 N1–N4）、J1（J3 封裝，通孔焊盤 1–3 在 (110, 94/100/103)，
N1、N2、N4）、B1（背面 SMD 焊盤在 (106,107)，N3）。`rules` 版的專案檔多了預定義線寬 0.5、過孔 0.8/0.4、
網路類別 Power（0.3/0.4/0.8/0.4，N1）。KiCad 存出的板子在 `web/packages/pcb-core/fixtures/route/`（實驗名稱.kicad_pcb）。
Interactive Router Settings 的元件樹在 `router-settings.txt`。Phase 16 的錄製（rec-pcb55 起）見最後幾節。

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
- 線頭靠近別的網路類別：rec-pcb55 clr／clr2（obst 板，P1 是 Power 0.3）一路滑到 P1 前面，Min Clearance 都是
  `0.2000 mm`／`(from netclass 'Default')`——但線頭的間距帶始終沒碰到 P1 的間距外框（walkaround 停在外面），所以
  rec-pcb54 bk-mid 的 0.3000 是不是「碰到別的類別」還沒有答案，留到 16-B 錄 walkaround 時再量。

## 畫面

- 佈線中其他物件的顏色 ×0.5（板子陰影也是），這條網路的物件往白色混 0.5（焊盤、走線、它們的間距外框、鍍通孔變灰
  (127,135,145)、孔環變淺黃）；焊盤編號不變。
- 這條網路的飛線維持佈線開始時的樣子、不重算（x3 fixed：固定一段後 U1.4→J1.3 還在），疊到背景後往白混 0.5、不透明，
  約 (128,163,173)（平常 (31,127,140)）。
- 線頭：層色的 HSV 飽和度 0.905、明度 0.885（F.Cu 實測 (222,21,24)）；外圍 rgba(81,81,81,0.8) 的間距帶；固定的段外圍
  rgba(101,101,101,0.5)。線頭到最近同網路目標的飛線約 (102,200,209)。
- 線頭上那條 1 px 的白線其實是小十字游標的水平臂（pcb55-head-z1～z3 放大後游標在線頭端點，左半臂疊在線頭上）。
  **KiCad 的游標在選取工具時是 50% 的白（pcbprefs3-default：疊在黃色上是 (249,246,208)），佈線與繪圖工具中是不透明的白**
  （pcb52-x1-mid、x1-end、x1-after 都是 (255,255,255)，Esc 兩次回到選取後的 x1-idle 不是；rec-pcb10 poly-first-after
  的多邊形工具也是）。我們原本一律畫 50%，16-A 改成相同（D16-1）。
- 格點與板子在佈線中變暗：我們已經相同（板子 (17,27,39)／KiCad (17,27,40)、格點 103／103），因為格點畫在板子陰影底下。

## Interactive Router Settings（Route › Interactive Router Settings…，Ctrl+<）

526×287。左邊 Mode 框 212×213：Highlight collisions（底下縮排 23 px 的 Free angle mode、Allow DRC violations）、Shove
（Shove vias、Jump over obstacles）、Walk around（預設）；沒選到的模式底下的勾選框停用。每列 21 px、間隔 3 px，三組之間
多 12 px。右邊 General Options 框 277×213，每列 28 px：Remove redundant tracks ✓、Optimize pad connections ✓、
Smooth dragged segments ✓、（隱藏的 Suggest track finish 仍佔一列）、Optimize entire track being dragged、
Use mouse path to set track posture ✓、Fix all segments on click ✓。兩框相隔 15 px。

## 移動封裝時的飛線（rats）

M 移動 J1 時，跟它相連的網路即時重算飛線（移動的部分和不動的部分之間），其他網路的飛線不變；Esc 取消後回到原本的飛線。

## Phase 16 的實驗板與重播（16-0）

`routedemo.py <目錄> [obst|quad|diff] [rules]` 多了三塊板（沒有種類時是上面的 closeup，輸出與之前逐位元組相同）：

- **obst**：三條水平 lane，起點 S1／S2／S3 在 x=92.5、目標 T1／T2／T3 在 x=112.5（y 93／102／108，網路 A／B／C）。
  lane 1 中間是通孔 P1（(102.5,93)，網路 X1，`rules` 版是 Power 0.3）；lane 2 中間是 U2 一排 6 個 1.5×0.9 的 SMD
  （x=102.5，y 98.825～105.175，間距 1.27，X2～X7）；lane 3 中間有一段 Y 網路的走線 (100,106.5)–(100,110.5) 與 Z 網路的過孔 (106,108)。
- **quad**：四層（In1.Cu、In2.Cu；沒有 stackup），V1 從 F 層 SMD 到 B 層 SMD、V2／V3 從 F 層 SMD 到通孔，H1 通孔 (102.5,108)。
- **diff**：S4／T4 一對 D_P／D_N（y 96／97）、S5／T5 一對 E+／E−（y 103／104，`rules` 版是 HS 類別：差分線寬 0.15、間距 0.2），
  中間 P8 (102.5,103.5) 網路 X8。

rec-pcb55 存了三塊板的原樣（`fixtures/route/base-{obst,quad,diff}.kicad_pcb`、`rules-*.kicad_pro`）、線頭放大
（head、head-z1～z3）、Min Clearance（clr、clr2）。錄製腳本共用 `pcbdraw-lib.sh` 的 `glide`／`start`／`frame`、右鍵選單
`ctx`／`ctxdo`；run 結束時若已經有同名截圖（例如對話框）就存成 `-final`，不再蓋掉。

**重播**：`apps/pcb-editor/testing/route-replay.ts` 直接讀錄製腳本（`PREP`、`board`、每個 `run` 的步驟），用
`RouteReplay` 照同樣的 start／move／glide／click／dclick／key 操作路由工具，`route.oracle.test.ts` 把 rec-pcb52～54
全部實驗的結果與 KiCad 存的檔比對（x2t、rats、settings 跳過：x2t 是 walkaround）。Chromium 版是 scratchpad 的
`cap/replay.cjs`，同一份腳本在瀏覽器裡操作、存檔後比對：rec-pcb52～54 可重播的 28 個實驗全部與 KiCad 相同（x2t 是
walkaround，rats、settings 有工具不支援的步驟）。第一次跑時 tw、vw 不同——W／Shift+W、'／\ 在瀏覽器裡沒有接上 Track／Via
下拉（單元測試的重播是自己換尺寸，沒抓到），補上 trackWidthInc／Dec、viaSizeInc／Dec 後相同。之後每段的實驗都照這個方式
加進來，不再手寫步驟。

## Highlight collisions 與碰撞（16-A，rec-pcb56）

obst 板（`rules` 版），每個實驗先在 Interactive Router Settings 選模式再佈線（腳本的 `mode '…'`；設定後的元件樹在
`pcb56-<實驗>-set.txt`）。

- **碰到別的網路**（hlpad 穿過 P1、hltrk 穿過 Y 的走線）：被碰到的物件整個畫成 (0,255,0)，外圍一圈要求的間距
  （P1 是 Power 的 0.3、Y 是 0.2），顏色 rgba(101,101,101,0.5)＝固定段的外框。疊放順序：物件的間距外框 → 線頭的間距外框
  → 綠色本體 → 線頭本體；兩種外框重疊處只看得到線頭的（(68,70,73)，沒有疊色，像深度遮擋）。
- **點擊**：碰撞中點擊不固定，存檔沒有新走線，線頭留在原處（hlpad-click、hltrk-click）。往前拉離開碰撞後（hltrk-via）
  那條走線仍在線頭路徑上、仍是綠色。
- **沒碰到就不標示**：hlnear 在 U2 的 3、4 號焊盤之間的間隙（0.37）停在 101.5，線頭到焊盤角 0.211 > 0.2，不算碰撞，點擊照常固定。
- **Allow DRC violations**：佈線中照樣標綠（hlallow-mid），點擊照樣固定（存檔有穿過 P1 的走線）。
- **Free angle mode**：線頭是起點到游標的一條直線（hlfree：(92.5,93)→(97,91.5)），訊息面板 Corner Style 是 `Free-angle`。
- **訊息面板**：Mode 是 `Highlight collisions`；Min Clearance 仍是自己的網路類別（穿過 Power 的 P1 時也是
  `0.2000 mm`／`(from netclass 'Default')`），所以 rec-pcb54 bk-mid 的 0.3000 不是碰撞造成的，原因還不清楚。

我們的做法（D16-1）：`pcb-core/route-world.ts` 把別的網路的焊盤、走線、過孔、覆銅填充、銅層圖形、板框、禁止區加上要求的
間距放進分格索引，線頭每一段與帶著的過孔都查一次；在還沒有繞行與推擠的 Walk around／Shove 模式下也照 Highlight
collisions 標示、不給放（過渡，16-B、16-I 換掉）。瀏覽器重播 5 個實驗的存檔都和 KiCad 相同，顏色與疊放（含外框重疊處）相同。
