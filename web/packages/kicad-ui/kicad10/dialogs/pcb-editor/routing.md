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

