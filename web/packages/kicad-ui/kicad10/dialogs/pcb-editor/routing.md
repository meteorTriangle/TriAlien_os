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

我們的做法（D16-1）：`pcb-core/route-world.ts` 把別的網路的焊盤、走線、過孔、銅層圖形、板框、禁止區加上要求的
間距放進分格索引，線頭每一段與帶著的過孔都查一次；在還沒有繞行與推擠的 Walk around／Shove 模式下也照 Highlight
collisions 標示、不給放（過渡；Walk around 在 16-B 換掉，Shove 在 16-I）。瀏覽器重播 5 個實驗的存檔都和 KiCad 相同，顏色與疊放（含外框重疊處）相同。

## Walk around（16-B，rec-pcb57、58）

obst 板（`rules` 版，A 碰 P1 是 Power 的 0.3，其他 0.2；線寬 0.2），預設的 Walk around 模式。存下來的新走線：

| 實驗 | 游標 | KiCad 的點 |
|---|---|---|
| wpad（57） | S1 → (106,93) | (92.5,93) (93.7,91.8) (104.8,91.8) (106,93) |
| wpadin | → (102.5,93)，P1 中心 | (92.5,93) (101.3,93) |
| wdiag | → (106,96.5)，先斜 | (92.5,93) (96,96.5) (106,96.5) |
| wrow | S2 → (106,102) | (92.5,102) (96.425,98.075) (103.55,98.075) (106,100.525) (106,102) |
| wtrk | S3 → (103,108) | (92.5,108) (94.4,106.1) (101.1,106.1) (103,108) |
| wvia | S3 → (109,108) | (92.5,108) (94.4,106.1) (107.1,106.1) (109,108) |
| wback（58） | 拉到 (106,93) 再拉回 (99,93) | (92.5,93) (99,93) |
| woffd | → (106,93.5) | (92.5,93) (93.7,94.2) (105.3,94.2) (106,93.5) |
| woffu | → (106,92.5) | (92.5,93) (93.7,91.8) (105.3,91.8) (106,92.5) |
| wedge | → (92.5,89)，板外 | (92.5,93) (92.5,90.6) |
| wedge2 | → (97,90)，板框的間距裡 | (92.5,93) (94.6,93) (97,90.6) |
| wdead | S2 → (102.5,102)，U2 中間 | (92.5,102) (101.45,102) |
| whist | S2 經 (102.5,99.5) → (108,102) | (92.5,102) (96.425,98.075) (104.075,98.075) (108,102) |

觀察：

- **形狀**：離障礙物「間距＋線寬一半」：P1 的上緣 93−(0.8+0.3+0.1)=91.8；U2 外擴 0.3 的角正好是 (103.55, 98.075)
  （矩形焊盤外擴成直角，斜線從角點出發）；Y 走線的端點上方 106.5−0.4=106.1。路徑是「斜上去 → 沿著切線直走 → 斜下來」，
  不貼著障礙物多轉一次（wrow 從角點先斜、最後才直下）。
- **一排焊盤**：U2 焊盤之間的間隙 0.37 過不去（< 2×0.3），整排一起繞（wrow、whist 都從整排的上緣 98.075 過去）。
- **選邊**：游標正對障礙物的中心時從上面繞（wpad、wrow、wtrk、wvia、whist，從左往右）；游標偏下 0.5 就從下面繞（woffd），
  偏上從上面（woffu）＝整條路徑短的那一邊。
- **游標在障礙物裡**：終點移到離游標最近、不在障礙物裡的點，線頭用同一個姿態畫過去：wpadin 停在 P1 的左緣 101.3、wdead 停在
  U2 的左緣 101.45（左右一樣遠，取線頭進來的那一邊）、wedge2 停在 (97, 90.6)（游標正下方的板框間距上，前面的直段因此變長
  成 2.1）。游標在板外（wedge）時停在板框的間距前面 90.6。
- **記憶**：拉回來（wback）只看現在的游標，沒有留下剛剛繞的形狀；whist 經過上方再到右邊，和直接過去的結果一樣（從上面）。

我們的做法（16-B3，`pcb-core/walkaround.ts`，D16-2）：每個障礙物外擴成 0°／45°…的八角形（圓、走線外切；多邊形直角），
互相重疊的合成一個；沿著線頭碰到時沿八角形的邊繞到離開點，順時針、逆時針、每個取短的各做一次，整理（從每個轉角往後找最遠、
兩段 45° 接得過去的點；兩種姿態都可以時取貼著邊最短的）後取「到得了游標 → 離游標近 → 短 → 先順時針」。上面 13 個實驗
逐點相同（`walkaround.test.ts`）。

**覆銅填充不是障礙物**（rec-pcb59，obst 板加一塊網路 GND 的 F.Cu 覆銅 (95,91)–(99,95)）：zhl（Highlight collisions）穿過它
不標綠、點擊照放；zwalk（Walk around）直直穿過；zin 游標停在覆銅中間也照放到 (97,93)。存檔後覆銅的填充沒有變（不會自己重新填）。
16-A 原本把覆銅填充當障礙（推定錯了），在 CM5 上 60 條隨機的線有 35 條因此繞不出去；16-B4 拿掉，禁止區照舊。

**接上佈線工具（16-B4）**：Walk around 模式下線頭每次移動都繞一次（`RouteTool.path` → `Walker.walkHead`），點擊固定繞好的
路徑；同一段裡重複用同一個 `Walker`（八角形與合成的快取），換層、換線寬、固定後換新的。耗時（這台主機，CM5／jetson 各 60 條
從隨機焊盤到 6 mm 內隨機點、每條 20 步）：

| 板子 | 平均 | p50 | p95 | 最大 | 停在前面 |
|---|---|---|---|---|---|
| CM5（341 個焊盤） | 4.6 ms | 0.38 | 23 | 35 | 15／60 |
| jetson（2793 個焊盤） | 9.4 ms | 0.36 | 30 | 33 | 31／60 |

調整過程：一開始最大 1.4 s——覆銅填充的外包八角形蓋住半塊板、合成時把整片都連起來；拿掉覆銅後仍有 130 ms，是密集的地方
一串零件彼此都過不去、連成很大的一片。改成：只有線頭真的碰到時才去合成；合成最多 48 個，超過就不合、改成一個一個繞（最多
24 輪）；找第一個碰到的障礙物時一段一段往前找；每次繞行最多 30 ms（推定，KiCad 也有次數上限），時間到就停在第一個障礙物前面。
結束時的路徑都和 DRC 的檢查一樣沒有碰撞。

**x2t 與 Optimize pad connections**（rec-pcb60，closeup 板）：x2t（rec-pcb52）是從 U1.2 (93,96) 先往下滑到 U1.4、再往右滑到
J1.2 (110,100)，KiCad 留下 (93,96)→(95.5,96)→(99.5,100)→(110,100)。

| 實驗 | 操作 | KiCad 的點 |
|---|---|---|
| x2s97／x2s99／x2s100／x2s103 | 同 x2t，往右停在 x＝97／99／100／103 | 兩段先直：(93,96)→(x−4,96)→(x,100)（97 時是一條斜線） |
| x2dir | 直接從 U1.2 斜滑到 (103,100) | (93,96)→(99,96)→(103,100) |
| x2hl | 同 x2t，Highlight collisions | (93,96)→(97,100)→(110,100)：先斜 |
| x2off | 同 x2t，Optimize pad connections 關掉 | (93,96)→(106,96)→(110,100)：先直 |
| x3off | 同 x3（斜著往 (100,106)），Optimize pad connections 關掉 | (93,100)→(99,106)→(100,106)：照軌跡先斜（打開時 x3 是先直） |

- 「從焊盤出發的第一段不看滑鼠軌跡」是 **Optimize pad connections** 的效果（x3 對 x3off）；我們改成只有勾選時才不看。
- x2t 的三段只在 Walk around、Optimize pad connections 打開、游標往右走得比較遠（103 時仍是兩段）時出現；Highlight collisions
  時是先斜（x2hl）。三種結果長度都一樣，KiCad 選哪一種的規則還看不出來，列為差異（D16-2），x2t、x2hl 在重播裡跳過。

**驗證（16-B7）**：`route.oracle.test.ts` 照錄製腳本重播 rec-pcb57～60（6＋7＋3＋6 個實驗）的存檔都和 KiCad 相同；Chromium
`replay.cjs` 同樣 23 個相同（x2hl 不同，如上）。截圖對照（wrow-b、woffd-mid）：繞行的線頭形狀、其他物件變暗、線頭到目標的
飛線和 KiCad 相同；線頭停在障礙物前面時 KiCad 不標綠（wdead-mid、wedge2-mid），我們也是。


## 轉角模式與弧形走線（16-C，rec-pcb61）

closeup 板（線寬 0.2）的空白處與 obst 板（rules）。熱鍵：Ctrl+W（Track Corner Mode 45）、Ctrl+Alt+W（90）、Ctrl+Shift+W
（Arc 45）、Alt+W（Arc 90）、Ctrl+/（Track Corner Mode Switch）。訊息面板 Corner Style：`45-degree`、`45-degree rounded`、
`90-degree`、`90-degree rounded`；Ctrl+/ 依這個順序循環（cyc-0～5）。選取工具時按 Ctrl+Alt+W 沒有作用（pre），在佈線工具裡
改了之後離開工具再進來仍保留（keep）。

| 實驗 | 操作 | KiCad 存下來的 |
|---|---|---|
| m90p | 90°，(96,106)→(104,110)，按 / | (96,106)→(96,110)→(104,110)：先垂直（m90-mid 沒按 / 是先水平；m90 那次沒存到檔） |
| m90t | 90°，先往下 2 mm 再滑到 (104,110) | 先垂直 |
| a45／a45p／a45b | 弧 45，先按鍵再滑；dx/dy 8/4、7/6 | 起點一段 0.047 mm 的連接線 (96,106)→(96.04741,106.000454)，弧的切線長 3.953（見下） |
| a45c | 弧 45，(96,103)→(104,104) | 直 (96,103)→(101.585786,103)，弧 → (104,104)，mid (102.892349,103.259892) |
| a90 | 弧 90，(96,106)→(104,110) | 直 (96,106)→(100,106)，弧 R 4 → (104,110)，mid (102.828427,107.171573) |
| a90b | 弧 90，(96,104)→(99,110) | 先垂直；起點一段 0.033 mm 的連接線，整條往右偏 0.000535 |
| a90c | 弧 90，(96,103)→(104,104) | 直到 (103,103)，弧 R 1，mid (103.707107,103.292893) |
| acl | 弧 45，斜到 (100,107) 點擊，再滑到 (108,105) | (100,107)→(101,107) 1 mm 的直段，再從 (101,107) 先斜的弧 R 6.828 → (105.828427,105) → (108,105) |
| apad | 弧 45，U1.2 → J1.2 | 直 (93,96)→(100.343146,96)，弧結束在 J1.2，mid (105.569397,97.039566) |
| cyc | 45° 滑到 (104,110) 之後才按 Ctrl+/ 換成弧 45 | 弧 (96,106)→(102.828427,108.828427)，mid (99.695518,106.735084)，再直到 (104,110) |
| warc | 弧 45，Walk around 繞 P1 | 貼著 P1 的八角形走：(101.3,93)→(101.3,92.502943)→(102.002943,91.8)→(102.997057,91.8)→(103.7,92.502943)→(103.7,93)，沒有弧、沒有整理 |
| w90／warc90 | 90°／弧 90，Walk around 繞 P1 | 沒有線頭（畫面上只有起點），點擊不放任何東西 |

觀察：

- **兩段**：45° 照 15-I 的姿態；90° 是水平與垂直兩段，預設先走比較長的那個軸（a90 8/4 先水平、a90b 3/6 先垂直），/ 換成
  另一個（m90p），滑鼠先往哪個軸走就先走那個（m90t）。
- **弧**：轉角換成和兩段都相切的弧，切線長取兩段中較短的那段（cyc、a45c、apad、a90、a90c）：45° 轉角 R＝T／tan 22.5°，
  90° 轉角 R＝T。弧的起點、終點、圓心都是整數 nm，中點在兩端角度的一半（9 個弧有 8 個逐 nm 相同，apad 差 1 nm）。
- **一邊滑一邊算**（a45、a45b、a90b、acl）：和直接算出來的不一樣，KiCad 留下起點附近的一小段（0.03～0.05 mm，或 acl 的 1 mm，
  正好是第一步游標的位置），弧從那裡開始。cyc 先滑到終點、最後才換模式時就是乾淨的弧。看起來是 KiCad 把線頭的一部分先
  收進已確定的部分（45° 模式之後會再整理成同樣的形狀，弧形模式不整理），規則還推不出來。
- **/**：弧 45 按 / 之後存下來的和沒按一樣（a45p）。
- **Walk around**：弧形模式繞過障礙物時路徑貼著八角形走、不整理、不加弧（warc；45° 模式會整理成 wpad 那樣）。
  八角形的倒角長是整數 nm（P1：1.2×(2−√2)＝0.7029437 → 0.702943）。90° 模式繞不過去（八角形的斜邊走不了），沒有線頭。
- **沒有網路的線**：keep 的第二條沒有網路的線穿過第一條沒有網路的線照樣放下，沒有網路的走線、過孔彼此不算障礙物。

我們的做法（16-C2、C3，`pcb-core/corner.ts`，D16-3）：線頭先照模式算兩段，弧形模式每個轉角換成相切的弧（切線長取較短的段，
整數 nm 的取法同上），點擊時存成 `(arc (start) (mid) (end) …)`；Walk around 時弧形模式不整理、繞過的路徑不加弧，90° 模式碰到
障礙物時沒有線頭。`route.oracle.test.ts` 照錄製腳本重播 rec-pcb61 的 12 個實驗存檔相同（數字容許 1 nm）；Chromium `replay.cjs`
同樣 12 個相同，a45、a45p、a45b、a90b、acl 是上面「一邊滑一邊算」的差異。截圖對照（cyc-1、warc-mid）：弧形線頭與繞行的形狀相同。

## 線寬、過孔尺寸與佈線中的右鍵選單（16-D，rec-pcb62）

routedemo 板的 `rules sizes` 版：專案檔的預定義線寬 0.25／0.5／0.8、過孔 0.8/0.4、1.0/0.5（第 0 筆是「use netclass」），
N1 是 Power 類別（線寬 0.4）。frame 讀 Track／Via 下拉的文字，存檔看線寬。

| 實驗 | 操作 | KiCad |
|---|---|---|
| wcyc／wback | 選取工具時 W 四次、Shift+W；Shift+W 兩次 | 0.25 → 0.5 → 0.8 → netclass → 0.8；netclass → 0.8 → 0.5（到頭繞回），之後佈的線用選到的寬度 |
| vcyc | ' 三次、\ 一次 | 0.8/0.4 → 1.0/0.5 → netclass → 1.0/0.5；V 放的過孔 1.0/0.5 |
| wroute | U1.2 出發，佈線中 W、W，點擊，Shift+W，雙擊 | 第一下 W 下拉不動（還是 netclass 0.2），第二下才 0.25；已固定的段 0.25，Shift+W 之後的兩段 0.2 |
| wpow | N1（Power）出發後按 W 一次 | 下拉不動，線 0.4 (from netclass 'Power') |
| wr3／wrsw | 佈線中 W 三次；Shift+W 兩次 | netclass、0.25、0.5（結束後再按 W 是 0.8）；netclass、0.8 |
| wrpre | 先在待命時按 W（0.25），佈線中再按 W | 還是 0.25：佈線中第一下 W／Shift+W 一律不換 |
| wtwice | 第一條佈完，第二條佈線中按 W | 第二條的第一下也不換（每次佈線都一樣） |
| vr | 佈線中 ' 兩次 | 第一下就換（0.8/0.4、1.0/0.5）：過孔沒有這回事 |
| wauto | 先佈一條 0.25 的線，選 0.5，從它的端點接著佈 | `Track Width: 0.2500 mm (from existing track)`，存成一條 0.25 的線（和前一條合併）；沒有網路但 Min Clearance 是 `0.2000 mm (from netclass 'Default')` |
| wnoauto | 同上，先關掉工具列的 Automatically select track width | `0.5000 mm (from user choice)`，接著的段 0.5 |
| qdlg | 佈線中按 Q | 「Track and Via Dimensions」274×223：Track width: 0.2、Via diameter: 0.5、Via hole: 0.3（mm），分隔線下 Cancel、OK；Esc 之後照常佈線 |
| qset | Q，打 0.33，Enter | 兩個下拉都變空白，`Track Width: 0.3300 mm (from user choice)`，線 0.33 |
| qpow／qidle | Power 網路佈線中按 Q；待命時選了 0.5 與過孔再按 Q | 都是 0.2／0.5／0.3：初值和目前的線寬、下拉無關 |
| qvia | Q 設 0.33、0.9、0.45（Tab 換欄），V，再按 Q | 過孔 0.9/0.45、兩邊的線 0.33；第二次 Q 顯示 0.33／0.9／0.45（記住上次的值） |
| qw | Q 設 0.33 之後按 W | 第一下就換到 0.25（從原本的 netclass 往下一個），Via 下拉回到原本的 netclass |
| ctxr／ctxi | 佈線中／工具待命時按右鍵 | 見下 |
| ctxw／ctxv | 佈線中右鍵 › Select Track/Via Width › Track 0.8000 mm；Via 1.0000 mm, hole 0.5000 mm | 直接換（不會像 W 那樣吃掉第一下），Track／Via 下拉跟著變；線 0.8、過孔 1.0/0.5 |
| ctxww | 選單選 0.8 之後按 W | 第一下就換（0.8 → netclass）：選單選過之後 W 不再被吃掉 |
| ctxnc | 選了 0.5 之後，Power 網路佈線中選 Use Net Class Values | 兩個下拉回到 netclass，工具列的 Automatically select track width 按鈕彈起，線 0.4 |
| ctxcu | Use Custom Values… | 開同一個 Track and Via Dimensions（0.2／0.5／0.3），打 0.44 Enter 後線 0.44 |
| ctxst | Use Starting Track Width（本來就勾著） | 還是勾著（單選，不是切換） |
| ctxw2 | 待命時 W、佈線中再 W，各讀一次選單 | 兩次都只勾 Use Starting Track Width |

**右鍵選單**（`kicad10/pcbnew-context-router.md`、`-router-idle.md`）：Cancel、Finish `End`、Undo Last Segment `Back`、
Place Through Via `V`、Place Blind/Buried Via、Place Microvia、Select Layer and Place Through／Blind/Buried／Micro Via…、
Switch Track Posture `/`、**Track Corner Mode**（Switch 與四種模式，勾目前的）、**Select Track/Via Width**、
Interactive Router Settings…、Update All Tuning Patterns、Zoom、Grid。工具待命時（ctxi）多了 Route Single Track、
Route Differential Pair、Break Track、Drag 45 Degree Mode、Drag Free Angle。沒有項目是停用的（還沒佈線時 Finish、
Undo Last Segment 也能按）。

**Select Track/Via Width 的勾選**：前三項是單選——Use Starting Track Width 就是工具列的 Automatically select track width
按鈕；Use Net Class Values 把兩個下拉設回 netclass 並把那個按鈕彈起；Use Custom Values… 開 Q 的對話框，OK 後只勾它
（工具列按鈕還按著）。按鈕按著時下面的線寬、過孔一個都不勾（選了 0.8 也不勾，ctxw-2）；按鈕彈起時勾目前的線寬與過孔
（ctxnc-2：Track netclass width、Via netclass values）。

觀察：

- **循環**：W／Shift+W、'／\ 到頭繞回，第 0 項是 netclass（選取工具、佈線中都一樣）。佈線中換了，線頭跟著變，已固定的段不變。
- **佈線中第一下 W**：每次佈線的第一下 W／Shift+W 不換下拉（不管之前選了什麼），第二下才開始換；過孔的 '／\ 沒有；用著自訂
  尺寸（qw）或這次佈線已經從選單選過線寬（ctxww）時第一下就換。看起來是 KiCad 把第一下當成「改用下拉的線寬、不再沿用
  起點走線的寬度」，錄到的都是自動線寬按鈕按著的時候。
- **自動線寬**：從既有走線開始時，按鈕按著就用那條走線的寬度（下拉選了別的也一樣，`(from existing track)`），彈起時用下拉的
  （`(from user choice)`）；接著佈的段和那條走線共線同寬時合併成一條（wauto）。沒有網路但從走線開始時，Min Clearance 是
  Default 類別的 0.2000（不是 board minimum clearance）。
- **Q**：對話框的三個值是上次設的自訂值（一開始 0.2、0.5、0.3，和目前的線寬、下拉無關），OK 後線寬與過孔都用自訂的、
  兩個下拉變空白；之後按 W 從原本的位置往下一個，Via 下拉回到原本的選項。

我們的做法（16-D2、D3，D16-4）：`main.ts` 記 trackIdx／viaIdx、自訂尺寸與自動線寬按鈕，下拉只是顯示（自訂時空白）；
佈線中第一下 W 照上面的條件吃掉（`widthKeySwallowed`，並讓這次佈線不再沿用起點走線的寬度）；`route-tool.ts` 的
`trackViaSizeDialog` 是 Q 的對話框，`widthOf` 照自動線寬按鈕決定起點走線的寬度；佈線工具的右鍵選單照錄製（Select
Track/Via Width 的項目照專案的預定義尺寸產生，勾選如上），Finish（End）推定是固定到游標後結束（沒錄到）。
`route.oracle.test.ts` 照錄製腳本重播 rec-pcb62 的 27 個實驗存檔相同（5 個 KiCad 也沒放東西的比對同樣是空的）；
Chromium `replay.cjs` 27 個相同（含右鍵選單點選、Q 對話框打字、工具列按鈕）。

## 過孔種類、換層、層對（16-E，rec-pcb63）

錄製：`scripts/kicad10-ui/dialogs/rec-pcb63.sh`，routedemo `rules quad`（F.Cu、In1.Cu、In2.Cu、B.Cu；Default 類別過孔 0.6/0.3、
微孔 0.3/0.1，預定義過孔 0.8/0.4）與 `rules quad six`（六層），41 個實驗（三輪：先看結果與對話框，再點對話框，最後補
Label、位置、按兩下）。S1 是 F 面 SMD (92.5,95)、T1 是 B 面 SMD (112.5,95)、T2 是通孔 (112.5,100)。

**過孔的種類與跨層（存檔）**

| 鍵 | 目標層 | 存檔 | 尺寸 |
|---|---|---|---|
| V（Place Through Via） | 在最上層時到最下層，否則到最上層；**不看層對**（pair12：層對 In1／In2 時在 In1 按 V 還是到 F.Cu） | `(via (at …) … (layers "F.Cu" "B.Cu"))` | Via 下拉、Q 或類別 |
| Alt+Shift+V（Place Blind/Buried Via） | 層對的另一層；目前不在層對裡時到層對的上層（in1b：In1 → F.Cu；sixb：In2 → F.Cu） | `(via blind (at …) …)`，layers 是目前這一層到目標層、照疊層順序（blindb：B 面出發也存 "F.Cu" "B.Cu"；pair12b：內層之間也存 blind，沒有 buried） | 同 V（blindsz：0.8/0.4） |
| Ctrl+V（Place Microvia） | 同 Alt+Shift+V（micro：F → B 也照放，不檢查相鄰層） | `(via micro (at …) …)` | 類別的微孔尺寸，不看 Via 下拉（microsz：0.3/0.1） |

- 預設的層對是 F.Cu／B.Cu，所以四層板上 Alt+Shift+V、Ctrl+V 從 F 面出發也是 F–B 的盲孔、微孔（blind、micro）。
- 帶著過孔時工具列的層不換，放下才換（blind-v、micro-v 都還是 F.Cu）；線頭的過孔畫法和通孔一樣，只是微孔比較小。
- **帶著過孔時再按任何一種過孔鍵都是取消**（vtwice：V 兩下沒有過孔；vthenb：V 之後 Alt+Shift+V 也沒有）。

**換層（+／−、PgUp／PgDn）**

- 待命時 + 依疊層順序往下一層、− 往上一層，到頭繞回（plusi：F → In1 → In2 → B → F，− 從 F 到 B；sixopen：六層 F → In1 →
  In2 → In3 → In4 → B → F）；PgUp／PgDn 是最上、最下層。層下拉的最上層是「F.Cu (PgUp)」、最下層是「B.Cu (PgDn)」。
- 佈線中按 + 等於換到那一層並帶一個通孔，工具列的層**立刻**換（plusr-1：In1.Cu）。**這一段的起點到得了那一層時不打孔、整段換層**：
  起點是剛放的通孔（plusr 第二下：In1 上按 + → 整段 In2，不多放過孔；pgr：PgDn 放孔後 PgUp 回 F.Cu 也不打孔，留下一個兩邊
  都在 F.Cu 的通孔）、通孔焊盤或空白處；起點是走線的端點時要打孔（plusr 第三下、sixr 的 −）。
- V 之後按 +：過孔改成到 + 的那一層（vplus：從工具列的 F.Cu 往下一層 In1.Cu，通孔，接著佈在 In1）。

**Select Layer（<、Alt+<、右鍵 Select Layer and Place Micro Via...）**

- 只在佈線中（seli：選取工具時按 < 沒有對話框）。標題「Select Layer」，170×158（四層）／170×133（三層）；一列一層：色塊（20 寬）、
  名稱、最上層與最下層後面是「(PgUp)」「(PgDn)」，列高 25，第一列在框內 (16,35)。
- 通孔（<）列出全部銅層；盲埋孔（Alt+<）與微孔不列目前這一層（selb：In1、In2、B；sel1：在 In1 時是 F、In2、B）。
- 第一次開在游標正中，之後同一次開啟中開在上次的位置（selpos：游標移到 (104,99) 再按 <，還是在 (575,234)；sel1 → sel1t 同）。
  游標下的那一列反白（開啟時游標剛好在第二列上，看起來像預選了 In1／In2）。
- 點一列就選定：線頭帶著那種過孔到選的層，工具列的層要等放下才換（selc：In2 → 通孔、接著佈在 In2；selbc：盲孔 F–In2；selmc：
  微孔 F–In1）。通孔選目前這一層也照放、留在這一層（selsame）。**Enter 沒有作用**（selret：對話框沒關，接著的點擊點到游標下
  的 In1.Cu）；Esc 取消。

**Select Copper Layer Pair（Route › Set Layer Pair…）與 Shift+V**

- 625×214：左邊「Top/Front layer:」「Bottom/Back layer:」兩欄銅層（勾選框＋色塊＋名稱，一欄只勾一個，預設 F.Cu／B.Cu），中間藍色
  箭頭把這一對加到右邊「Copper Layer Pair Presets」表格（欄：Ena...、圖示、Layers「In1.Cu / In2.Cu」、Label），表格下面是刪除鈕；
  Cancel、OK。開啟時表格的高度照列數（preset-dlg2：兩列時框變 669×233），對話框裡新增的列要捲動。
- 層對本身不存檔（pair12 的 .kicad_prl、.kicad_pro 都沒有）；預設存在 `.kicad_pro` 的 `board.layer_pairs`：
  `[{"bottomLayer": 6, "enabled": true, "topLayer": 4}, …]`（層的 id：F.Cu 0、B.Cu 2、InN 2N+2），Label 有填時多 `"name"`
  （presetlbl：`{"bottomLayer": 6, "enabled": true, "name": "inner", "topLayer": 4}`）。
- 工具列的 Set Layer Pair 按鈕：還沒設過層對時是一般的疊層圖示（藍、紅、灰），設了之後是斜切的兩色塊（左上是上層、右下是下層）。
- **Shift+V**（Cycle Layer Pair Presets）：最外兩層再接預設，依序循環（preset：預設 In1/In2、F/In2，目前 F/In2 時依序 F/B →
  In1/In2 → F/In2）；沒有預設時不動（shiftv）。層下拉不變。停用的預設是否跳過沒錄到（presetlbl 想取消 Ena 時表格已經往右捲，
  沒點到），我們推定跳過。

**佈線中的右鍵選單（有網路時）**：從焊盤出發（網路 V1）時多了 Clear Net Highlighting（和分隔線）、Route From Other End（Ctrl+E）、
Attempt Finish（F）（selm，`kicad10/pcbnew-context-router-net.md`；後兩項在 16-F）。

**重播**：`route.oracle.test.ts` 41 個實驗存檔都和 KiCad 相同（12 個 KiCad 也是空的），另外比對 +／− 的層順序、帶過孔時工具列的層、
Select Layer 列出的層、預設的 JSON、Shift+V 的順序；Chromium `replay.cjs` 41 個存檔相同，三個有預設的 `.kicad_pro` 的
`layer_pairs` 相同。

## 從選取開始佈線、從另一端、嘗試完成（16-F，rec-pcb64）

錄製：`scripts/kicad10-ui/dialogs/rec-pcb64.sh`，20 個實驗。closeup 板（routedemo 不加參數，兩層，Default 類別）：U1 SMD
(93,94)／(93,96)／(93,98)／(93,100)，J1 通孔 (110,94)／(110,100)／(110,103)，B1 B 面 SMD (106,107)；N1＝U1.1–J1.1、
N2＝U1.2–J1.2、N3＝U1.3–B1.1（要換層）、N4＝U1.4–J1.3。另外 4 個在 `rules obst` 板上。`mpos` 記下 xdotool 讀到的游標位置
（看 KiCad 有沒有移動滑鼠指標）。

**Route Selected（Shift+X）、Route Selected From Other End（Shift+E）**

- 選焊盤：從焊盤中心開始佈，狀態列「Route Selected」，選取清掉，工具列的 Route Single Track **沒有**按下；線頭等游標動了才畫
  （rspad-0、rsfp-0：游標在 (93,95)，沒有線頭）。游標不動。
- 選封裝：從 1 號焊盤開始，**一條佈完（落在目標上）接著下一個焊盤**（rsfpf：F 完成 N1 後在 N2、再 F 後在 N3）；都佈完回到選取工具
  （rspad：落在 J1.1 之後是選取工具，雙擊的第二下打開了走線的 Track & Via Properties）。
- **Esc 一次就整個結束**、回到選取工具（rsfp-1：一般佈線要按兩次）。
- 沒有選焊盤或封裝時沒有作用：游標在焊盤上也一樣（rsnone）；飛線點不到（rsrat：點飛線中間什麼都沒選）。
- Shift+E：從這個焊盤的**飛線另一端**開始（rsend：U1.1 → 從 J1.1 開始，存成 (110,94)→(93,94)），游標跳到選的焊盤、線頭立刻拉過去
  （rsendfp：游標從 (93,95) 跳到 (93,94)，線頭 J1.1 → U1.1），狀態列「Route Selected From Other End」。
- 沒有網路或已經接好的焊盤：沒錄到，推定跳過。

**Route From Other End（Ctrl+E，佈線中）**

- 丟掉沒固定的線頭，已固定的段留著，從飛線另一端（線頭到最近、還沒接上的錨點，這裡是 J1.1）重新開始，線頭立刻拉到游標，游標
  不動（ctrle-0、ctrle0-0）；工具列的 Route Single Track 按著，狀態列「Route Single Track」。
- 佈回已固定的 93→100 的端點 (100,94) 時，新的段和它合併成一條，存成 `(start 110 94) (end 93 94)`（Remove redundant tracks：新的段
  延長到舊段的另一端、舊段拿掉）。
- **佈完回到選取工具**（ctrle-2：雙擊的第二下打開了 Track & Via Properties，狀態列「Select item(s)」）。

**Attempt Finish（F，佈線中）**

- 線頭照目前的模式拉到飛線另一端：到得了就像點在那裡一樣固定並完成，游標不動（fin、fin0：剛開始還沒動也一樣）。姿態照這一段的
  滑鼠軌跡：從焊盤出發是先直（fin2、rsfpf：(93,96)→(106,96)→(110,100)），點擊後滑了斜線是先斜（finmid：(98,100)→(101,103)→
  (110,103)）。
- Walk around 時繞過障礙物，結果和用游標佈到那裡相同（fino：繞過 P1 (92.5,93)→(93.7,91.8)→(111.3,91.8)→(112.5,93)，同 16-B
  的 wpad；finx：整排焊盤上方 (96.425,98.075)→(108.575,98.075)；finc：Y 的走線與 Z 的過孔上方 y 106.1）。
- 到不了（fin3：目標 B1 在 B 面、線頭在 F.Cu）：線頭照樣畫到目標，**游標跳到目標**（(106,107)），還在佈線，什麼都沒放；再按 F 也
  一樣（rsfpf-4）。

**Attempt Finish Selected (Autoroute)（Shift+F）**

- 選的焊盤一個一個佈，每一條自動 Attempt Finish（sfpad：N1 佈好、回到選取工具；sfall：obst 板全選，A、B、C 三條都和 F 相同）。
- **遇到佈不成的就停在那一條**讓人接手（sffp：N1、N2 佈好，停在 N3，線頭畫到 B1、游標跳過去，狀態列「Attempt Finish Selected
  (Autoroute)」；Esc 之後 N4 沒有試）。接手佈完之後是否繼續沒錄到，推定繼續。

**重播**：`route.oracle.test.ts` 20 個實驗存檔都和 KiCad 相同（6 個 KiCad 也是空的），另外比對佈封裝時的順序、Shift+E 的起點與游標、
F 失敗時的線頭與游標、Shift+F 停在哪一條、Ctrl+E 的起點與結束後回到選取工具；Chromium `replay.cjs` 20 個存檔相同，截圖對照。
瀏覽器裡的差別：雙擊的第二下 KiCad 選到走線、開了 Track & Via Properties，我們選到 J1.1 的焊盤、沒開對話框（點選的優先順序；16-G 已改成走線優先）。

## 選取連線、取消佈線、切斷走線、清理走線（16-G，rec-pcb65／66）

錄製：`scripts/kicad10-ui/dialogs/rec-pcb65.sh`（30 個實驗）、`rec-pcb66.sh`（Cleanup 清單捲動，3 個）。routedemo `routed`：closeup
板加先佈好的四條——N1 三段共線 (93,94)→(98,94)→(103,94)→(110,94)；N2 (93,96)→(106,96)→(110,100)；N3 F 面 (93,98)→(97,98)→
(103,104)、過孔 (103,104)、B 面 →(106,107)（B1.1）；N4 (93,100)→(96,103)→(110,103)（N3 的斜段和 N4 在 (102,103) 交叉）。
`routed dirty` 再加：N2 的短線 (100,96)→(100,98)（一端懸空）、N1 中段的重複 (98,94)→(103,94)、N4 走線中間的過孔 (100,103)、
N3 的第二個過孔 (103,104)、J1.3 焊盤裡的 N4 短段 (109.7,103)→(110.3,103)、碰到 N1 的 N2 段 (106,96)→(106,94)。

**點選的優先順序**：走線蓋在焊盤上時選走線（upad-sel：點在 U1.3 中心、N3 的起點，屬性面板是 Track）；16-F 雙擊結束佈線的
第二下也是這樣。過孔仍然最優先。

**Select/Expand Connection（U）**：說明是「expands an existing selection to junctions, pads, or entire connections」。

- 第一次：沿著走線串走到交叉點為止——端點上有焊盤、過孔、或兩條以上別的走線就停，過孔不選（useg：N1 三段全選，udel1 按 Delete
  刪掉三段；uvia1：N3 的兩段 F 面，停在過孔）。
- 選取沒有變多時下一段：經過過孔（過孔也選）、走到焊盤為止（uvia2：N3 整條，含過孔與 B 面）；再下一段經過焊盤（推定；錄製的
  板子上第三次和第二次一樣，useg-u3）。
- 從焊盤或封裝開始時從那些焊盤出發，焊盤本身不留在選取裡（推定，沒有錄到純粹選焊盤的情形）。

**Back（Unroute Segment，選取工具）**：只刪選取的那段（back：N1 中段；backvia：N3 第一段）。佈線中 Back 仍是 Undo Last Segment。

**Unroute Selected（右鍵）**：選取的物件經過過孔、到焊盤為止的走線與過孔全部刪掉（unsel：N1 三段；unselv：N3 整條含過孔；
unfp：選 U1 封裝，四條全部刪掉）。

**Delete Full Track（Shift+Del）**：第一段（到交叉點、過孔、焊盤）的走線刪掉（delfull：N3 的兩段 F 面，過孔與 B 面留著；delfull1：
N1 三段）。

**Break Track（選取工具與佈線工具待命時的右鍵）**：游標下的線段在按右鍵的位置（吸附格點）切成兩段，原本的 uuid 留給後一段
（brk：(98,94)-(103,94) 在 101 切成新的 (98,94)-(101,94) 與原本的 (101,94)-(103,94)；brkr：佈線工具待命時在 101.5）。在過孔上沒有
作用（brkv）；不是互動工具，之後的點擊是一般的點選（brkc）。游標不在中心線上時切在投影點（推定）。

**Tools › Cleanup Tracks & Vias…**（cln：722×556）

- Actions（都預設不勾，KiCad 記住上次的勾選）：Refill zones before and after cleanup、Delete tracks connecting different nets、
  Delete redundant vias、Delete vias connected on only one layer、Merge co-linear tracks、Delete tracks unconnected at one end、
  Delete tracks fully inside pads。Filter Items：Filter items by net（網路選擇）、by net class、by layer（下拉，預設 F.Cu）、
  Selected items only。下面「Changes to be applied:」清單；按鈕 Cancel、Build Changes（預設按鈕），Build 之後同一個位置是
  Update PCB（clnok：Enter 是 Build Changes，對話框還開著）。
- 清單每一項一組：標題（粗體）與物件說明「Track [N1] on F.Cu, length 5.0000 mm」「Via [N3] on F.Cu - B.Cu」。標題：
  Remove duplicate track、Remove redundant via、Merge co-linear tracks（兩段）、Remove track shorting two nets、
  Remove track inside pad、Remove track not connected at both ends、Remove via connected on less than 2 layers；清單依這個順序
  （clscroll-s1～s6）。
- **重複的走線一定刪**（cl0：沒勾任何選項也列出、刪掉）：兩段相同的刪掉檔案順序在前的（…23），重複的過孔（Delete redundant vias）
  也是（…29）。
- 接到不同網路（clnets）：和別的網路的銅碰到的走線都刪——交叉的 N3 斜段、N4 長段兩條都刪；N2 那段碰到 N1，N1 末段與它都刪。
- 只接到一層的過孔（clone）：N4 走線中間的過孔。焊盤裡的走線（clpads）：J1.3 裡的 N4 短段。懸空（cldang）：N2 的短線；
  碰到別的網路的銅也算有接（N2 那段不算懸空）。
- 合併（clmerge）：N1 三段合成 (93,94)→(110,94)，留下 …34（重複的那段）的 uuid；清單列兩組（…34 與 …22、…34 與 …24），
  第二組的 …34 仍寫 5 mm（Build Changes 只是預覽）。
- 全勾（clall）：N2 的兩段以外全部刪光——短路先刪，N1 剩下的兩段合併後懸空、N3 的過孔只剩 B 面、B 面那段接著懸空，一輪一輪刪；
  只清 F.Cu（cllayer）：同上但 B 面那段留著（過孔跨 F.Cu 所以照樣刪）。只勾短路與懸空（rec-pcb66 clsd）：J1.3 裡的短段在 N4
  長段被刪後只接到焊盤，也當懸空刪掉；過孔與 B 面留著。
- Build Changes 的清單不連鎖（clscroll）：短路的 N1 末段不參與合併，但懸空、只接到一層的判斷還算這些標記的物件（N3 的過孔不列、
  懸空只列 N2 的短線）。
- Selected items only（clsel：選 N4 長段）：清單只列它（重複的 N1 也不列），但 **Update PCB 什麼都沒刪**——那時選取已經清掉。
- 沒做：Refill zones、清單點一列時在板上標示。

**訊息面板**（U 之後常看到）：

- 兩條走線：兩個物件描述、Actual Clearance（接在一起是 0.0000 mm）、Selected 2D Length、Selected 2D Copper Area（uvia1-u：
  12.4853 mm、2.526 mm²）。三條以上：Track｜3、Net、Resolved Netclass、長度、面積（useg-u1：17.0000 mm、3.429 mm²）。種類不同：
  Selected Items｜4 (Track: 3, Via: 1)、Net、Resolved Netclass、長度、面積（uvia2-u：16.7279 mm、3.66 mm²）。
- 單一走線多了 Routed Length 與 Copper Area（upad-sel：N3 第一段 18.3079 mm、0.829 mm²；clsel-list：N4 長段 18.8426 mm、
  2.829 mm²）。Routed Length＝同網路整條連線的走線長度加上過孔跨過的疊層厚度（預設疊層 F.Cu→B.Cu 0.035＋1.51＋0.035＝1.58）。
- 面積是各段長圓的聯集，圓用誤差 0.005 mm 的內接多邊形（線寬 0.2 是 10 邊：3.4＋10 邊形 0.0294＝3.429），各層分開算再加總；
  顯示到小數三位、去掉尾端的 0。有過孔時的面積（3.66）試過的算法都對不上，先不顯示面積那一欄。

**重播**：`route.oracle.test.ts` rec-pcb65 30 個實驗存檔都和 KiCad 相同（unfp KiCad 也是空的），另外比對 U 三段的選取、點在焊盤上
選走線、Break Track 的 uuid、Build Changes 的清單（cl0、clnets、clmerge、全勾的 clscroll、clsel）；Chromium `replay.cjs`。

## 拖曳走線（16-H，rec-pcb67／68）

錄製：`scripts/kicad10-ui/dialogs/rec-pcb67.sh`（24 個實驗）、`rec-pcb68.sh`（補充 4 個）。routedemo `routed drag`：同 `routed`，但
N3 改走 F 面 (93,98)→(97,98)→(99,100)、過孔 (99,100)、B 面 →(106,107)（`routed` 的 N3 斜段和 N4 交叉）。每個實驗：游標移到
起點按 D（Drag 45 Degree Mode）或 G（Drag Free Angle），8 步滑到終點、截圖（-mid）、點擊固定。游標照樣吸附 0.5 mm 格點
（dobst：往 94.3 拉，結果在 94.5）。

**線**：從抓到的走線往兩頭沿著走線串走，到焊盤、過孔、交叉點為止（同 U 的第一段）。拖完**整條線刪掉重建**——沒動到的段也換了新
uuid（dseg：N1 三段都是新的），段的方向沿用抓到的那段；拖過孔時每條接在上面的線從過孔往外重建（dvia：F 面變成 (101,101)→
(100,101)→(97,98)→(93,98)，原本在外面的段也反過來），過孔本身保留 uuid、只改位置。整條線共線的段會合併（dend：沒動到的
(98,94)-(103,94)-(110,94) 合成一段）。

**D（45°）**

- 段：只看游標在這段法線方向的位移（dsegx 斜著拉和 dseg 一樣）。前一段不平行時延長前一段接到新位置（dn4：N4 長段往下 3，前一段
  斜線延長成 (93,100)→(99,106)；ddiag）；前一段平行（共線）或這段是線頭時，原本的端點不動，用 45° 的短線往內接（dseg：
  (98,94)→(100,92)→(101,92)→(103,94)；dend 從焊盤 (93,94) 斜上；dlast 斜下到 J1.1）。斜段的接線是水平或垂直（ddiag 最後
  (110,98)→(110,100)）。兩頭的接線交叉時這段消失、接線接在交點（dbig：往上拉 3，(98,94)→(100.5,91.5)→(103,94)）。
- 轉角（游標在段的端點上、不是線頭）：前一段的起點→游標、游標→後一段的終點各用兩段 45° 重畫；第一段沿用前一段的方向類型
  （直／斜），最後一段沿用後一段的（dcorner：(93,96)→(103,96)→(105,98)→(108,98)→(110,100)；dcorn4）。
- 過孔：過孔移到游標，每條線接在過孔上的那段從新位置用兩段 45° 接到它原本的另一端，最後一段沿用原本的方向類型（dvia）。
- 選取工具直接按住走線拖（mdrag）和 D 一樣：Preferences › Editing Options › Track mouse-drag mode 預設 Drag (45 degree mode)。
- 拖到一半按 Esc 取消，什麼都沒改（desc）。

**G（自由角度）**：轉角、過孔直接移到游標（gcorner、gvia）。段是拖它**比較近的那個端點**（gseg1 近起點、gsegn 近終點），線頭也
一樣會被拖離焊盤（gsegp：拖 N1 第一段靠近 U1.1 的地方，線頭離開焊盤到 (94,92)）；近的是整條線的最後一點時改拖這段的起點
（gseg：N4 長段靠近 J1.3，結果拖的是 (96,103)；gdiag）。

**Walk around（預設模式）**：D 拖出來的線碰到別的物件時繞過去（dobst2：N2 往下拖到 99.5、經過 N3，從焊盤出發沿 N3 走線八角形的
上緣 97.6 走到 (97.448529,97.6)，再沿 N3 過孔八角形的斜邊到 (99.348529,99.5)）。繞的方式同 16-B，但八角形只合「沿著繞的那段邊
碰到的」（旁邊和 N3 走線重疊的 U1.3 焊盤沒算進來）；繞完不整理。Highlight collisions 不繞（推定）；Shove 是 16-I。

**Router Settings**：Smooth dragged segments（預設勾）關掉之後，錄到的三個實驗結果都一樣（dsegns、dcorns、dn4ns），差別沒找到。
Optimize entire track being dragged（預設不勾）勾了之後整條線合併轉角，拖的那段（或轉角）留在線上：dsegoe 變成 (93,94)→
(95,92)→(108,92)→(110,94)；dcornoe 變成 (93,96)→(103,96)→(107,100)→(110,100)（轉角 (105,98) 在斜段上）；dn4oe 沒有可合的。

**畫面**：拖曳中底圖同佈線中（拖的網路提亮、其他變暗），整條舊線不畫，新的線用層的顏色、過孔是淺灰的圓。

**重播**：`route.oracle.test.ts` rec-pcb67、68 共 28 個實驗存檔都和 KiCad 相同；Chromium `replay.cjs` 也 28/28。

## 推擠（16-I，rec-pcb69／70）

錄製：`scripts/kicad10-ui/dialogs/rec-pcb69.sh`（9 個實驗）、`rec-pcb70.sh`（細節 6 個）。routedemo `shove`：A1 (92.5,96.5) →
A2 (112.5,96.5) 網路 A；下面三條 U 形匯流排 P1／P2／P3（水平段 y=96.6／97.0／97.4，間距 0.4＝線寬 0.2＋間距 0.2，兩頭往下到
y=100）；網路 V 的獨立過孔 (102,94.6)；網路 X 的焊盤 (102,93.2)（1.0×0.6）；網路 Q 的懸空走線 (99,95.5)-(106,95.5)。`stop`
在匯流排下面加網路 Y 的焊盤 (102,98.1)；`via=<y>` 把過孔移到 (102,y)；`noq` 不放 Q。每個實驗先在 Interactive Router Settings
選 Shove（和要勾的選項），8 步滑到終點、截圖、點擊固定。

**推一條線**：被推的線繞過推它的每一段的八角形（半徑＝推它的線寬一半＋間距＋自己線寬一半），兩頭端點不動，取順時針、逆時針
比較短的那邊；推出來的線再推它碰到的線（堆疊，線頭 → P1 → P2 → P3）。sw0：A 沿 y=96.5 佈到底，P1 推到 96.9、P2 97.3、P3 97.7，
左邊用 45° 接回原來的垂直段（P1 (97,97.565685)→(97.665685,96.9)），右邊垂直段直接縮短。

**整理**：推出來的線把「隔一段以上、方向差 45° 的兩段」接在兩條線的交點、換掉中間的轉角，條件是轉角還是鈍角、換掉的點在這次
推動改到的範圍裡（舊線與新線的外框、外擴線寬）、新的兩段不碰任何東西；從後面往前兩輪（每輪反過來）。swmid（佈到 104）：左邊
45° 接在推到的地方，右邊斜回原來的高度。

**過孔**：從推它的線上最近的點往外推到剛好不碰再加 0.05 mm（svia、vp7／vp65／vp5：y=95 的線頭把 94.7、94.65、94.5 的過孔都推到
94.35）；過孔中心正好在推它的線的端點上時沿線的方向推。接著走線的過孔推不動（推定）。**Shove vias** 關掉時（sviaoff）推不動
的過孔讓線頭像 Walk around 一樣繞過它和旁邊的東西：線頭從上面繞 (93,95)→(94,94)→(111,94)→(112,95)，Q 的凹痕是之前一步推出
來的。

**焊盤等固定物**：線頭先繞過焊盤（spad：沿 y=93.5 碰到 X1，從比較短的下面繞 (93.3,93.8)…(111.7,93.8)）；被推的線碰到焊盤時繞過
它，選不會碰到別的可推物件的那邊。**Jump over obstacles** 勾了錄到的結果一樣（spadjump）。sstop：P3 被推到焊盤 Y 時 KiCad 從
(97.8,99.303) 斜到 98.6 再斜回 97.7（來源沒找到），我們沿焊盤外擴的矩形繞，間距一樣（差異記在 D16-9）。

**回彈**：每推一次記一個狀態；游標拉回時，只要新的線頭不碰最上面狀態裡（推過的）可推物件就丟掉那個狀態，從剩下的最上面重新推
（sback：佈到 104 再拉回 96，點擊後只剩 A (92.5,96.5)→(96,96.5)，P1～P3 都回到原位）。

**沒有網路的線頭**：Shove 時游標 0.5 mm 內有別的網路的走線或過孔時吸到它上面（走線吸到中心線上最近的點、過孔吸到中心）；
svia 的 Q 在 x=100 凹下去 0.4 是線頭經過 x=100 時吸到 Q 上 (100,95.5) 推出來、之後回彈留下的。sv100／sv105 時線頭吸到 Q 的端點
(99,95.5)，KiCad 把 Q 的端點移到 (99.284,95.402)、八角形大 0.002 mm，我們推擠時端點固定，結果不同（D16-9）。

**拖曳時推擠**（sdrag）：D 拖 Q 往下 1 mm，拖出來的線當線頭推開 P1～P3（P1 (99.534314,96.6)→(99.834315,96.9)…）。G 和拖過孔不推。

**畫面**：佈線中被推的線畫在推過的位置，間距外框 (59,64,71)、線本身 (174,59,63)（和已固定的段同一種畫法），原本的位置不畫；
拖曳中被推的線和拖的線一樣是 (166,52,56)、沒有外框。

**數值**：KiCad 的八角形斜邊用整數算（`2/(1+√2)·d` 取整再除 2，0.165685 對我們的 0.165686），結果差 1～3 nm；oracle 對
rec-pcb69／70 容許 4 nm。

**重播**：`route.oracle.test.ts` rec-pcb69、70 共 15 個實驗，12 個存檔和 KiCad 相同（sstop、sv100、sv105 跳過，原因見上）；
Chromium `replay.cjs` 也 12/12（中間點換成 KiCad 抓到的格點，推擠結果和路過的點有關）。

## 差分對（16-J，rec-pcb71／72）

錄製：`scripts/kicad10-ui/dialogs/rec-pcb71.sh`（14 個實驗）、`rec-pcb72.sh`（細節 7 個）。routedemo `rules diff`：D_P／D_N 是
S4 (92.5,96)／(92.5,97) → T4 (112.5,96)／(112.5,97)（Default 類別：差分線寬 0.2、間距 0.25）；E+／E− 是 S5 (92.5,103)／(92.5,104)
→ T5（HS 類別：差分線寬 0.15、間距 0.2），中間有網路 X8 的通孔焊盤 P8 (102.5,103.5)。焊盤 1.2×0.6 的矩形。

**開始**：按 6 時游標下要是焊盤、網路名稱結尾是 +／− 或 P／N（D_P、E+），而且同一層有對方網路的焊盤（取最近的）；正的那條是
+ 或 P。否則什麼都不做、工具還開著（dnone 空白處、dnodp X8 的焊盤）。從 D_N 開始也一樣（dn）。

**出焊盤**：主方向和兩個焊盤的連線垂直、朝游標那邊。矩形焊盤先直走 round((長邊 nm＋1)×0.75) nm（1.2 mm → 0.900001），再 45°
收到線距：每條收 d/2 − (線寬＋間距)/2（d0：(92.5,96)→(93.400001,96)→(93.675001,96.275)→(104,96.275)）。圓形焊盤、從過孔對
出發、帶著過孔時沒有直走段（dvia：(92.5,96)→(92.774999,96.274999)）。

**中間**：中心線用一般的 45° 轉角從收好的點走到游標，第一段沿出焊盤的方向（方向是水平或垂直時先直走）；兩條線各偏移
±(線寬＋間距)/2，轉角斜切（ddiag：D_P 在 (96.593198,96.275) 轉 45°、D_N 在 (96.406802,96.725)）。弧形轉角模式也是斜切
（darc），90° 模式是直角。

**收尾**：游標在對方那一對焊盤的外框裡時，尾端照出焊盤的方式反過來接進去，點擊就完成（dfin）。End 在游標處固定後結束（dend）。

**過孔對**：V 在游標處放兩個通孔，連線和最後一段垂直，間距＝過孔直徑＋diff_pair_via_gap（dvia：0.6＋0.25，(100,96.075)／
(100,96.925)）；中心線縮短 (間距/2 − 偏移)，兩條各斜 45° 進過孔。換層後的下一段從過孔馬上收回線距
（(100,96.075)→(100.2,96.275)→(106,96.275)）。

**線寬**：類別的 diff_pair_width，比板子的最小線寬（預設 0.2）小時用最小線寬。

**繞行**（預設 Walk around，dobst、wo108、wo104、worev、woup、wofin）：兩條線各自繞過碰到的外框（和單線一樣取順時針、逆時針
比較短的），再把鈍角合併；只動收好之後平行的那段，出焊盤的直走段與 45° 收邊不動，接到游標的最後一段不合併（有收尾時可以）。
dobst E+：(93.700001,103.3)→(101.144365,103.3)→(102.044365,102.4)→(102.955635,102.4)→(103.6,103.044365)→(103.6,103.3)→(106,103.3)。
Shove 模式錄到的結果一樣（wshove）。Highlight collisions 碰到東西時點擊不放（dhl）。

**訊息面板**：「Routing Diff Pair: D_P, D_N / Resolved Netclass: Default」、Corner Style、Mode、「Track Width: 0.2000 (from netclass
'Default' (diff pair))」（最小線寬時 (from board minimum track width)）、「Min Clearance: 0.2000 (from netclass 'Default')」、「Diff Pair
Gap: 0.2500 (from netclass 'Default' (diff pair))」。

**右鍵選單**（dctx）：單線有網路時的選單（pcbnew-context-router-net.md）多了 Select Differential Pair Dimensions：Use Net Class
Values（勾著）、Use Custom Values…、分隔線（之後是預設清單，這個板子是空的）。**Differential Pair Dimensions** 對話框（dcust-dlg，
257×232）：Width、Track gap、Via gap 三欄（初值是類別的 0.2／0.25／0.25，焦點在 Width、全選）、「Via gap same as track gap」（沒勾）、
Cancel、OK。

**畫面**：兩條線頭和單線一樣的顏色與間距外框，兩條的外框重疊處不會更亮（d0-mid：兩線之間 (68,70,73)）；兩條網路都提亮。

**重播**：`route.oracle.test.ts` rec-pcb71 14 個、rec-pcb72 7 個實驗存檔都和 KiCad 相同（dhl、dctx、dnone、dnodp、dcust 沒有存檔）；
Chromium `replay.cjs` 21/21。

## 單線長度調校（16-K，rec-pcb73／74／75）

錄製：`scripts/kicad10-ui/dialogs/rec-pcb73.sh`（工具、對話框、右鍵選單 3 個）、`rec-pcb74.sh`（蛇形的形狀 10 個）、`rec-pcb75.sh`（選取、
編輯、刪除、Update All、復原 9 個）。routedemo `rules tune`：L1 是 A1 (92.5,94) → B1 (112.5,94) 一段長 20、線寬 0.2；L2 是 A2
(92.5,100) → (104,100) → (107,103) → B2 (112.5,103)。rec-pcb75 從 t30 的存檔（`tuned`）開始，upd 再把 target_length 改成 25。

**工具**（Route › Tune Length of a Single Track，熱鍵 7）：待命時游標下的走線所在網路提亮，旁邊的小框顯示「current length｜min｜max」
（沒有目標時 min、max 是 ---）。點一下是起點：游標的**原始位置**（不吸附格點）投影到走線上（t0：x 95 → 95.020281，
是畫面像素換回去的座標）。之後游標投影到同一串走線上的點是終點，兩點之間（base line，含中間的轉角，tcorner）換成蛇形；
再點一下放下，工具還開著。Esc 取消這一次，待命時 Esc 離開工具。從右往左拉時 base line 也是從右往左（trev）。蛇形放在
游標那一側（行進方向的右或左，tside、trev：存成 initial_side）。點既有蛇形的成員什麼都不做（tagain）。**沒有 Target Length**
（Ctrl+L 對話框的欄位是空的，預設）時不放蛇形、不存東西（t0）。

**1～4**（tkeys）：1／2 增減 spacing、3／4 增減最大振幅，一次 0.05（3、4、4、1、2、2 之後振幅 0.95、spacing 0.55）。

**Tuning Pattern Properties**（Ctrl+L 或右鍵 Length Tuning Settings…，tset-dlg，967×293）：左邊示意圖；Target Length（空的，焦點）
／Target Delay（灰、ps）兩個選項、Override custom rules；Minimum amplitude (A) 0.2、Maximum amplitude (A) 1、Spacing (s) 0.6、
Corner style（Fillet／Chamfer）、Radius (r) 80 %、Single-sided；Cancel、OK。值來自專案的 `tuning_pattern_settings.single_track_defaults`。
OK 後目標的 min／max 是目標 ∓ 0.1。

**蛇形**（spacing s、r = s/2 × Radius%、振幅 A；u 沿行進方向）：腳 k 在 u = r + k·s，轉彎是圓角 → 頂上 s−2r 平段 → 圓角。
雙邊轉彎輪流在兩側；圓角時中間的腳在基線切開，第 1、N−1 隻腳還在 r 處切開（t30，36 段）；最後圓角回到基線、平段到
(N+1)·s，剩下的直線是另一段。單邊（tsingle）奇數的轉彎回到基線。Chamfer（tchamf）轉角是長 r√2 的斜線、中間不切開、
最後平段和剩下的直線合成一段。一段直線放得下 floor(L/s) − 1 個；個數從最大振幅開始依序扣掉增加的長度，第一次夠了就停
（單邊取最少的奇數個）；之後所有轉彎用同一個振幅讓總長剛好是目標（t30：29.999981、t25：25.000016）。放不下時放滿、振幅
最大，狀態 too_short（t100：61.056264）。

**存檔**：`(generated (uuid) (type tuning_pattern) (name "Tuning Pattern") (layer) (base_line (pts …)) (corner_radius_percent)
(end) (initial_side) (is_time_domain no) (last_diff_pair_gap 0.18) (last_netname) (last_status tuned／too_short／too_long)
(last_track_width) (last_tuning_length) (max_amplitude) (min_amplitude) (min_spacing) (origin) (override_custom_rules)
(rounded) (single_sided) (target_delay 1000000) (target_delay_max 1000000) (target_delay_min 0) (target_length)
(target_length_max) (target_length_min) (target_skew 0) (target_skew_max 0.1) (target_skew_min -0.1) (tuning_mode "single")
(members …))`，成員照 uuid 排序；放在走線之後、embedded_fonts 之前。起點與終點所在的走線切開，外面那段照行進方向。

**選取**（sel、selstr、seltrk）：點蛇形的任何成員（包括 base line 上剩下的直線，selstr）選到整個 tuning pattern（虛線外框）；Properties 面板（Tuning Pattern）：Basic
Properties（Position X／Y＝origin、Locked、Layer、Width、Net）、Technical Layers（Soldermask、Soldermask Margin）、Pattern
Properties（End X／Y、Tuning Mode（灰，Single track）、Min Amplitude、Max Amplitude、Initial Side、Min Spacing、Corner Radius %、
Target Length、Override Custom Rules、Single-sided、Rounded）。點 base line 外面的走線只選那段走線（seltrk）。右鍵選單見
`pcbnew-context-tuning.md`。**E**（seledit）：同一個對話框，OK 後照新的目標重做（25：21 段）。**Delete**（seldel）：成員拿掉，
base line 換回直線，和兩頭共線的走線合成一段（L1 變回 (92.5,94)→(112.5,94)）。**Edit › Update All Tuning Patterns**（upd）：
形狀照 target_length 重做，狀態照存檔的 target_length_min／max（目標 25、min／max 還是 29.9／30.1 → too_short）。**Ctrl+Z**
（undo）一次復原整個蛇形。

**畫面**（t30-mid）：原來的走線 (255,23,23)、蛇形 (224,22,25)，整條外面一圈 (72,74,76) 的間距外框（每側＝間距），整條原走線
上一條 1 像素的中心線 (255,175,22)。待命時的右鍵選單見 `pcbnew-context-tuner.md`。

**重播**：`route.oracle.test.ts` rec-pcb73 3 個、rec-pcb74 10 個、rec-pcb75 9 個實驗存檔都和 KiCad 相同（座標容許 6e-5、
last_tuning_length 1e-3，D16-11）；Chromium `replay.cjs` 22/22。

## 差分對長度與偏移調校（16-L，rec-pcb76／77／78）

錄製：`scripts/kicad10-ui/dialogs/rec-pcb76.sh`（待命、對話框、右鍵選單、dp30、偏移 sk0、8 在單線上 5 個）、`rec-pcb77.sh`
（差分對的目標、哪一條、哪一側、Chamfer、刪除、E、偏移的長短與目標 13 個）、`rec-pcb78.sh`（最大振幅、目標比現在短、網路類別
間距、線寬不同 5 個；`SEDPRO`／`SEDPCB` 產生後再改專案檔或板子）。routedemo `rules tune`：K_P／K_N 是 S6 → T6，平行段
y=106.775／107.225（x 93.675001～111.325，兩條一樣長 20.227818）；M_P／M_N 是 S7 → T7，平行段 y=110.275／110.725，M_N 的
T7 焊盤往左 1 mm（短 1 mm）。

**工具**：Route › Tune Length of a Differential Pair（熱鍵 8）、Tune Skew of a Differential Pair（熱鍵 9）。待命、點起點、拉、
再點放下都和單線（7）一樣；游標下那條線和它的對方一起提亮。右鍵選單和單線完全一樣（dpidle-ctx、dp30-ctx）。8 在不是差分對的線上什麼都不做（不提亮、沒有小框、點了也不開始，dpl1；9 推定一樣）。小框：差分對是「current length」（點的那條），偏移是「current skew」（這條減對方）；不在範圍內時那個值是紅的。

**Tuning Pattern Properties**：差分對（dpidle-dlg）和單線同一個框，示意圖是兩條線，值來自 `diff_pair_defaults`（spacing 1）。偏移
（skidle-dlg，982 寬）：Target Skew（預設 0，焦點）／Target Skew Delay，第二欄起往右 15 px，示意圖是一條線一個凸起，值來自
`diff_pair_skew_defaults`（spacing 0.6）。OK 時偏移的目標 ≤ 0 存成 0、範圍 0～2147.483647（sktn 打 -0.5、ska2 不改 0），> 0 時
範圍是目標 ∓ 0.1（sktp 0.5 → 0.4／0.6）。

**差分對的蛇形**（d＝兩條線距離的一半 0.225）：中心線（兩條 base line 的中點）照單線的方法排，spacing 1、r＝s/2×Radius%＝0.4；
振幅範圍是 [最小振幅＋d, 最大振幅＋d]（dp100：中心線 1.225）。每條線是中心線往兩側移 d，圓弧是同心弧（0.175／0.625）；兩條
一樣長，目標套在點的那條（dpn 點 K_N 一樣）。中間的腳在 ±d（兩條線原來的位置）切開，第 1 隻腳起點那側換成 r、第 N−1 隻腳
最後一個轉彎那側換成 r（dp30）。蛇形在中心線的游標那一側（dpdown、dpn）。**Chamfer**（dpchamf）：每條線先照中心線的直角折線
移開，在每個轉角切 45°：內側的線切 r−d、外側的切 r+3d−2√2·d；腳不切開、最後平段和剩下的直線合成一段；個數和振幅照這條線
實際的長度（和圓角一樣 5 個）。**存檔**：多 `base_line_coupled`（對方那條線上的對應點），`last_diff_pair_gap 0.25`（＝2d−線寬），
`tuning_mode "diff_pair"`，成員是兩條線的走線。**Delete**（dpdel）兩條都換回直線；**E**（dpedit）照新目標重做兩條。

**偏移**：只動點的那條，一定是單邊、在離開對方的那一側（sk0：游標在 M_N 上方，蛇形還是往下）；長度是這條減對方，振幅讓
偏移剛好是目標。振幅小於 2r 時 r 變成 A/2、腳長 0（sk0：A 0.437968、r 0.218984）。`base_line_coupled` 的終點是點下之後第一次
移動游標的投影（skjump：跳到 108 也一樣），存 `last_diff_pair_gap 0.18`、`target_length 1000000`（max 1000000、min 0）、
`target_skew`（＋min／max）、`tuning_mode "diff_pair_skew"`；last_tuning_length 是偏移。

**障礙物**（skshort、ska2、skgap、dpm）：往板框那邊的振幅停在銅離板框 0.5（Board Setup 的 copper edge clearance）加板框線寬
一半的位置（M_N 頂端 111.375：A 0.65），和最大振幅（ska2 是 2）、網路類別的差分對間距（skgap 0.4）無關。差分對（dpm）只有
往板框那側停在 0.65，另一側照目標放大；KiCad 那側的 4 個振幅每個不一樣（1.118432、1.101042、1.066254、0.927146），我們用
同一個（平均 1.053243，總長相同）。

**目標比現在短**（tlong、dplong、skp）：base line 換成直線段（單線一段、差分對兩條各一段），照樣存成 tuning pattern，狀態 too_long。

**選取**：點在圖樣的範圍裡就選到整個圖樣，不必碰到銅（dpdel：點在蛇形的腳中間）；點到同一個圖樣的好幾個成員也直接選到它
（sk0-sel）。範圍（虛線框）是 base line 每一段（不往前後延伸）往兩側最大振幅＋線寬一半；差分對以中心線為準再加 2d（dp30-sel：
107 ± 1.55）。Properties 面板的 Tuning Mode 是 Differential pair／Diff pair skew，偏移多一列 Target Skew；Net 是排序後第一個網路
（K_N）。訊息面板：差分對是「Nets：K_N, K_P」「Routed Lengths：30.0000 mm, 30.0000 mm」「Target Length」，偏移是「Target Skew」。

**重播**：`route.oracle.test.ts` rec-pcb76 5 個、rec-pcb77 12 個、rec-pcb78 4 個實驗存檔和 KiCad 相同；dpm 比個數、往板框那側
與 tuning pattern；skw（M_N 線寬 0.3）不比（D16-12）。Chromium `replay.cjs` 21/22（dpm 同上）。

## 時域調校與調校設定檔（16-M，rec-pcb79／80）

錄製：`scripts/kicad10-ui/dialogs/rec-pcb79.sh`（Board Setup › Tuning Profiles：tpadd 新增、tp1 單線設定檔、tp2 差分設定檔）、
`rec-pcb80.sh`（Net Inspector 的時域報告 ni／niv、時域目標的調校 t7／t7s／k8／m9）。routedemo `rules tune tprof`：再加 L3
（A3 (92.5,91.5) → F.Cu → 過孔 (100,91.5) → B.Cu → 過孔 (105,91.5) → F.Cu → B3），專案有設定檔 FAST（F.Cu 70 ps/cm、
B.Cu 60 ps/cm、線寬 0.2、過孔 10 ps/cm），Default 類別用它；`tpvia` 再加過孔覆寫 F.Cu→B.Cu 5 ps。延遲的變體用 kicad-cli 的
DRC（length 規則用 ps 時訊息印出實際延遲）。

**Tuning Profiles 頁**（Board Setup › Design Rules，tp2-diffrow）：每個設定檔一個分頁（標題是名稱），下面 + 新增、垃圾桶刪除
目前的。Name、Type（Single／Differential）、Target impedance（ohms）、Enable time domain tuning；Track Propagation 表格：Signal
Layer、Top Reference、Bottom Reference、Track Width、Diff Pair Gap（只有 Differential 有）、Unit Delay（ps/cm）；新的一列是
下一個還沒用的銅層，上下參考層是相鄰的銅層（最外層那側是 <None>）。Via Propagation：Global unit delay（ps/cm）、Via delay
overrides 表格（Signal Layer From／To、Via Layer From／To、Delay ps）。名稱空白時按 OK 或換頁，頂端出現警告列「Tuning profile
must have a name」，不關閉。Net Classes 頁多一欄 Tuning Profile（下拉是現有設定檔的名稱）。

**存檔**（`.kicad_pro` 的 `tuning_profiles.tuning_profiles_impedance_geometric`）：每個設定檔 enable_time_domain_tuning、
layer_entries（bottom_reference_layer、delay、diff_pair_gap、signal_layer、top_reference_layer、width）、profile_name、
target_impedance、type（0 Single、1 Differential）、via_overrides、via_prop_delay。線寬與間距單位 nm；每層與過孔的延遲單位
as/mm（70 ps/cm → 7000000），覆寫的延遲 as（5 ps → 5000000）；沒有參考層是 "UNDEFINED"。類別的 `tuning_profile` 是名稱；
`net_settings.meta.version` 要 5（4 版的檔案 KiCad 移轉時把 tuning_profile 清掉，延遲全是 0）。

**延遲**（ps）：每層的走線長度（和 Net Inspector 相同）× 那一層的 Unit Delay（設定檔沒有那一層是 0，nob）＋ 每個過孔：有
符合的覆寫（signal 起訖層、via 起訖層，方向不拘；L3 的第二個過孔反方向也算，ovr 145.00）用覆寫，否則過孔長度 × Global unit
delay（via5）＋ 焊盤的 `(die_delay ps)`（die：L1 150.00；die_length 不影響）。沒有設定檔、或設定檔沒勾 Enable time domain
tuning 時是 0（notd）。類別沒指定設定檔時用 Default 類別的（power）。基準：L1 140.00、L2 148.70、L3 138.16、K_P／K_N／M_P
141.59、M_N 134.59。

**Net Inspector**：Show Time Domain Details 時長度欄改成延遲（`140.00 ps`），標題不變；報告檔的標題一樣是「(mm)」，值是 2 位
小數的 ps（ni-td、niv-td）。

**時域目標的調校**（t7、t7s、k8、m9）：Tuning Pattern Properties 選 Target Delay（ps），小框顯示「current delay｜min｜max」
（目標 ∓ 0.1 ps）；偏移是 current skew（很小時用指數 -5.320e-04 ps）。存檔多 `is_time_domain yes`、`target_delay`（＋min／max
＝目標、目標＋0.1、目標−0.1，單位 as）；`target_length` ＝ 現在長度 ＋ trunc_nm((目標 − 現在延遲) / 每 mm 延遲)、範圍
trunc_nm(0.1 / 每 mm 延遲)。偏移：target_delay 與 target_length 是佔位值（1000000／1000000／0），target_skew 是換算後的值，
min／max 各自相對現在換算。

**DRC**（kicad-cli）：length 規則比 Total Length（含過孔長度，L3 23.16）；值帶 ps／fs 單位時比延遲。
`Track length out of range (rule 'd_L1' max length 1.000e-03 ps; actual 140.00 ps)`、`(rule 'd_L1' min length 25.0000 mm;
actual 20.0000 mm)`：mm 4 位小數、ps 2 位小數，太小時用 3 位指數；後面的規則優先。項目通常是網路的頭尾兩個焊盤，L2 是
「A2 的焊盤＋第一段走線」（規則不明）。skew 規則以同一條規則的網路裡最長的為目標：`Skew between tracks out of range (rule
'sk_M' max skew 1.000e-03 ps; actual -7.00 ps; target net length 141.59 ps (from M_P); actual 134.59 ps)`，項目是這個網路
檔案順序最後一段走線。

**重播**：`route.oracle.test.ts` rec-pcb80 4 個時域調校的存檔和 KiCad 相同；`tuning-profile.oracle.test.ts`：rec-pcb79 兩個
設定檔讀寫相同、rec-pcb80 三份報告逐字相同、8 個延遲變體、6 組 DRC 長度／偏移違規和 kicad-cli 相同。

## Phase 16 驗收（16-N，KiCad 範例板）

不錄新的實驗：在 `~/kicad-corpus/demos` 的真實板子上，把一些網路的走線與過孔拿掉，用互動佈線工具照原本的轉角佈回去
（`apps/pcb-editor/testing/reroute.ts`：游標每段中間移 4 次、在轉角點擊、換層的轉角帶過孔、線寬與過孔尺寸用原本的），覆銅重填
後比 DRC；再用 kicad-cli 10.0.8 比佈好的板子。案例（`route-accept.test.ts`）：

| 案例 | 板子 | 內容 | 結果 |
|---|---|---|---|
| dense | video（4 層） | U10、U11（160 腳 QFP）的兩焊盤網路 54 條，F.Cu／In1／In2／B.Cu 之間換層 | 全部佈完；Walk around 到不了原本轉角的 1～2 點改用 Highlight collisions 放（見下） |
| escape | cm5_minima（6 層） | CM5 連接器（0.4 mm 間距）逃逸到內層再出來的 15 條 | 全部佈完 |
| diff | cm5_minima | MIPI DPHY 五對（6 開始、過孔對、接進連接器） | 全部佈完，10 條逐段和原本的相同（端點差 ≤ 3 nm，每條 12 段）；瀏覽器也跑（見下） |
| tune | cm5_minima | 單線 3 條、差分對 2 對、延遲目標 1 條（加調校設定檔 FAST） | 5 條變長；CC1 兩側太擠放不下 |

**DRC**：我們的 DRC（覆銅重填）在四個案例都和原板一樣（每種違規數量相同、牽涉到這些網路的違規相同）。kicad-cli
`pcb drc --refill-zones` 跑原板與佈好的板子：video 189 筆、cm5_minima 288 筆，逐筆（類型、說明、項目）相同；調校後的兩塊
也是 288 筆相同。

**長度與延遲**（N5）：佈好與調校後的板子加 FAST 設定檔（每個銅層 60.0、62.5… ps/cm，過孔 10 ps/cm）與每個網路一條
`max 0.001mm`／`max 0.001ps` 的 length 規則（差分對加 skew 規則），kicad-cli 印出的實際值和我們的 DRC 相同：重佈的 3 塊 84
個網路長度與延遲差 0（mm 4 位、ps 2 位）；調校後（有弧）長度最多差 0.0003 mm（KiCad 量弧長的方式，D16-11），延遲差 0。

**耗時**（這台 2 核主機、vitest 內，`moves` 是 RouteTool.move、`clicks` 是固定一段並寫回板子）：

| 案例 | 移動次數 | 移動 median／p95／max（ms） | 點擊次數 | 點擊 median／p95／max（ms） |
|---|---|---|---|---|
| dense | 3516 | 1.7／31.3／227 | 502 | 47.5／97.0／282 |
| escape | 1260 | 0.3／11.2／67 | 180 | 15.8／37.5／62 |
| diff | 205 | 0.2／11.7／37 | 35 | 14.0／50.0／94 |
| tune | 78 | 1.6／16.8／23 | — | — |

移動的 p95 都 < 50 ms；超過的是點擊後第一次移動（板子改了，重建障礙物索引）。一開始 dense 要 118 秒（點擊平均 138 ms、
移動 p95 46 ms），改了三處後 42 秒：佈線中的飛線只算這個網路的連通性（原本每次點擊整塊板子重算，佔 54%）、焊盤包含點先用
外接圓篩掉（每次移動的吸附原本為每個焊盤產生外框多邊形）、格點索引用數字鍵。

**找到的問題**（N3）：
- 調校：障礙物離得比最小振幅還近時，原本把振幅拉到最小振幅（0.2）照放、撞到旁邊的走線與過孔（cm5_minima 上 29 筆
  間距違規、2 筆短路）；改成放不下就不放蛇形（推定，KiCad 沒錄到這種情況）。
- Walk around 的八角形比 DRC 保守：焊盤外擴成直角（D16-2，錄到的是矩形焊盤），圓角矩形焊盤的角也一樣，video 的
  /VD_PAL- 原本離 U24 的 +5V 焊盤角 0.237 mm（間距 0.2）的斜線被擋在前面。圓角焊盤 KiCad 怎麼外擴沒錄到，不改；
  驗收時那一點改用 Highlight collisions 放（沒有碰撞才放）。Walk around 每次最多 30 ms，主機忙的時候偶爾也會在別的點
  停住，一樣用 Highlight collisions 放。
- 差分對：第一個點擊點落在出焊盤那一段裡時，中心線往回走、P／N 交叉；在轉角點擊時接續的那段用切角、45° 轉角內側間距
  0.194 < 0.2。改成目標沒超過出焊盤的終點時只用那一點、接續時用斜接，內側的線往回疊時縮短前一段。
- 差分對存檔：接續的斜線和上一段取整到 nm 後外積約 1e-7，原本共線的門檻是 1e-9，判斷不出來、多分一段（每條 P 多 2～3 段）；
  過孔前那個轉角在偏移線與過孔那段各算一次，取整後差 1 nm，留一段 1 nm 的走線。共線改成容許 5 nm（和縮短前一段的判斷
  相同），相距不到 10 nm 的中間點合併；佈好的 DPHY 和 KiCad 原板一樣每條 12 段、端點相同。
- 差分對（瀏覽器）：指標事件的座標是 float32，31 px/mm 時游標有 1～2 nm 的誤差。游標離軸 1 nm 時線頭的中心線原本多一段極短的
  斜線，偏移後 P 線往 N 折、間距只剩 0.139 mm（3 筆違規）；改成離軸不到 0.1 µm 時當作在軸上。

**瀏覽器**（N2）：用 build 出來的 PCB 編輯器（Chromium、真的滑鼠與鍵盤事件）開拿掉 DPHY 走線的 cm5_minima，縮放到約 31 px/mm、
吸附關掉（snapMode never），每對切到起點的那一層、按 6、照 vitest 同樣的游標路徑移動與點擊、換層的轉角先按 V，最後 Ctrl+S
存檔。五對都佈完（45 秒）；存出來的板子 10 條長度和 vitest 的相同（差 ≤ 1.4 nm）、逐段和原板相同（一個轉角差 3 nm），kicad-cli
DRC 288 筆和原板逐筆相同。起始方向的判斷半徑是 50 像素，隨縮放改變（vitest 固定用 28.3 px/mm 時的 50 像素），所以要縮放到差不多的比例才會
走同樣的路；按 6 時優先選在作用層上的焊盤，上一對結束在 B.Cu 時要先切回 F.Cu。dense、escape 要用自訂線寬與內層過孔，只在
vitest 裡跑。
