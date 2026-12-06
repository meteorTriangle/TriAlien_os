# Colors 頁中四個畫法項目的實測（KiCad 10.0.8）

錄製腳本：`scripts/kicad10-ui/dialogs/rec-dnp*.sh`（`dnpgen*.py`）、`rec-drag*.sh`（`draggen.py`）、`rec-rulearea.sh`、`rec-hover*.sh`（`hovgen.py`）。
畫面 1400×900 截圖，用像素量測；尺寸換算 mil。

## DNP markers（`dnp_marker`，預設 `rgba(220, 9, 13, 0.851)`）

- 標記是兩條對角線（物件外框的兩個對角），**線寬 18 mil、圓頭**（無腳位的長方形符號：X 端點在本體外框的角上，紅色最外緣比本體外框多 9 mil＝圓頭半徑）。
  顏色為 DNP markers 的色彩帶透明度；兩條線交叉處透明度疊加（實測交叉處 `(210, 32, 34)`，單線 `(223, 45, 48)`，背景 `(245, 244, 239)`）。
- DNP 物件的線、填色、腳位、欄位（符號）與圖紙框、圖紙欄位全部變暗：**先取 HSL 明度的灰，再與背景各取一半（無條件捨去）**。
  例：本體線 `#840000`（HSL 明度 66）→ `(155, 155, 152)`；欄位 `#006464`（50）→ `(147, 147, 144)`。選取時 X 不加外暈。
- **符號的 X 外框**：`bodyBox`＝本體圖形外框（含線寬一半，沒有腳位時 X 就是它）；`pinsBox`＝連腳位的外框（腳位線外擴 10 mil）。
  `dx`／`dy`＝兩者在各軸兩側差距的較大者；`mx = max(0.6·dx, 0.3·dy)`、`my = max(0.6·dy, 0.3·mx)`；`bodyBox` 四邊各放大 `mx`、`my`。
  以長方形符號（200×200、200×500、400×300 mil 等，腳位長 50／100／200／400 mil，水平／垂直／四邊／單邊／多腳）逐一比對，誤差 ≤ 2 mil。
  腳位的名稱與編號文字（顯示或隱藏）對 X 沒有影響。
- **圖紙的 X**：圖紙框外擴固定量，左右 ≈ 28 mil、上下 ≈ 57 mil（三張不同大小的圖紙，26–30／56–58 mil）。為經驗值，沒查到公式。
- 沒做／不確定：庫符號中的文字不計入本體外框（KiCad 會計入文字框，少見）；隱藏腳位一律計入；多單元、De Morgan 符號沒另外錄製。

## Drag net collisions（`drag_net_collision`，預設 `rgba(230, 9, 13, 0.800)`）

- 只有 **Drag（G）** 會畫，Move（M）不畫（錄製：兩個電阻各接不同標籤的網路，把 R1 拖到 R2 上，G 時出現圓圈，M 時沒有）。
- 圓圈：半徑 58 mil，外圈線寬 6 mil；內部填色透明度＝色彩透明度×0.08，外圈×0.8（實測填色 `(255, 228, 224)`、外圈 `(255, 95, 96)`，以 `(230, 9, 13)` 疊在背景上換算 α 為 0.066／0.634）。
- 圓圈位置：被拖曳的導線（KiCad 會把導線以直角重新繞線）與腳位碰到另一網路的各點——錄製中是兩個腳位與兩個繞線轉角共四個圓。
- Move（M）時畫的是另一種東西：連接導線的舊端點到新腳位位置的紅色直線（鬼線），WebOS 的 Move 不拉伸導線，沒有對應物。

## Rule areas（`rule_area`，預設 `rgb(255, 0, 0)`）

- Place › Draw Rule Areas（Ctrl+Shift+K）畫封閉的多邊形；顏色為 Rule areas 的色彩，虛線（7 px 線段、約 1 px 間隔），線寬 0 表示用原理圖預設線寬。
- 檔案：`(rule_area (exclude_from_sim no) (in_bom yes) (on_board yes) (dnp no) (polyline (pts …) (stroke (width 0) (type dash)) (fill (type none)) (uuid …)))`。
- 屬性面板：Rule Area；Attributes（Exclude From Board／Sim／Bill of Materials、Do not Populate）與 Shape Properties（Polygon、Line Width、Line Style、Line Color、Fill、Fill Color）；雙擊開 `Rule Area Properties` 對話框（Exclude from simulation／bill of materials／board、Do not populate、Border、Width、Style、Color、Fill、Fill color）。

## Hovered items（`hovered`，預設 `rgb(0, 0, 255)`）

- 四次錄製（游標停在符號、導線、標籤、腳位上；選取與未選取；工具作用中與否；Net Navigator 與 Properties 面板內移動）都**沒有看到任何畫面變化**，
  無法重現這個顏色在 KiCad 10.0.8 的使用情境，所以 WebOS 只在主題裡保存這個顏色，不畫任何東西。
