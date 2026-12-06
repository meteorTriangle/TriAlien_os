# 原理圖編輯器的 Net Navigator 面板（KiCad 10.0.8）

View → Panels → Net Navigator（預設關閉）。樹是自繪的（wxDataViewCtrl），不在 AT-SPI 中；以 `scripts/kicad10-ui/dialogs/rec-netnav.sh`、`rec-netnav2.sh`～`rec-netnav12.sh` 截圖後**人工抄錄**（示範檔由 `netgen.py` 產生）。

## 版面

- 面板預設在左側欄，順序：Properties、**Net Navigator**、Schematic Hierarchy、Selection Filter。標題列與其他面板相同（關閉鈕）。
- 上方一列：搜尋框（放大鏡圖示、提示文字 `Filter nets`、有字時右側出現清除鈕）與齒輪按鈕。下方是樹。
- 樹的第一層固定是 `Nets`（預設展開、反白選取）；第二層是網路；第三層是圖紙；第四層是物件。

## 樹的內容

- **網路名稱**：與網表／Connection Name 相同。區域標籤是 `/名稱`，子圖紙的區域標籤帶圖紙路徑（`/Sub/LOCAL`）；全域標籤與電源符號是名稱本身（`GL`、`GND`）；沒有名稱的網路由腳位自動命名（`unconnected-(R3-Pad1)`，單一腳位）。匯流排也列出（`/D[0..3]`，物件只有它的標籤）。沒有標籤也沒有腳位的導線不列出。
- **圖紙節點**：`Root`（根圖紙）、`Root/Sub`（子圖紙，路徑用 `/` 連接）。同一網路跨多張圖紙時各有一個節點，依階層順序排列。預設收合。
- **物件文字**（點選時沒有圖示；一般文字）：
  - `Label 'NET_A' at (3150 mils, 3500 mils)`
  - `Global label 'GNET' at (5550 mils, …)`
  - `Hierarchical label 'HP' at (3150 mils, …)`
  - `Netclass label '' at (3600 mils, …)`（方向標籤）
  - `Sheet 'Sub2' pin 'HP'`（圖紙腳位，沒有座標）
  - `Symbol 'R1' pin '1'`（腳位，沒有座標；電源符號也列出：`Symbol '#PWR01' pin '1'`）
  - 座標用目前的單位；導線、接點、不連接旗標等不列出。
- **排序**：同一圖紙節點下的物件依顯示文字字母順序（實測到的次序：`Global label` < `Symbol`、`Hierarchical label` < `Symbol`、`Label` < `Netclass label` < `Sheet`、`Label '…' at (3150…` < `Label '…' at (4350…`、`'#PWR01'` 在 `'R2'` 之前，都與字母順序一致；其他組合未直接觀察）。**網路的順序沒有規律**：實測 `unconnected-(R3-Pad1)`、`GNET`、`GND`、`/NET_A`、`/NET_B` 與另一份的 `/a`、`Zed`、`/Net-1`、`alpha`、`/D2`、`/C`… 都不是字母順序（推測是雜湊順序），無法重現。
- 長文字被面板邊緣截斷（有水平捲軸）；滑鼠停在物件列上顯示完整文字的提示。

## 互動

- 點選物件列：若物件在別張圖紙就換到該圖紙（整頁置中，Z 0.87）；物件不在畫面內才平移到中央、縮放不變；游標（十字）移到物件中心。**不會選取物件**（畫面上沒有選取效果，Properties 面板不變）。點選網路列、圖紙列只是反白，畫面不變。
- 點選網路列的展開箭頭或雙擊 → 展開／收合。
- 右鍵（樹上任何位置）：`Expand All`、`Collapse All`、`Find in Net Inspector`（停用，因為沒有 PCB）。`Collapse All` 收合所有網路，`Nets` 維持展開；`Expand All` 展開到物件。
- 齒輪選單：單選 `Wildcard Search`（預設）、`Regex Search`。
- **過濾**只比對網路名稱（比對不到物件文字、圖紙名稱）；不分大小寫、不修剪空白：
  - Wildcard：字串**不含** `*` 或 `?` 時是子字串比對（`net_a` 比到 `/NET_A`、`ET_` 比到 `/NET_A` 與 `/NET_B`、`NET_A `（結尾空白）什麼都比不到）；**含** `*` 或 `?` 時要符合**整個名稱**，本地網路名稱開頭的 `/` 也算（`NET*`、`N*A`、`n?t_a`、`?et_a` 都比不到 `/NET_A`；`/NET*`、`/NET_?`、`*_A`、`*NET*`（比到 `GNET`、`/NET_A`、`/NET_B`）、`GN*`／`gn*`（比到 `GNET`、`GND`）、`G?D`、`*`（全部）可以；`?` 單獨什麼都比不到）。
  - Regex：不分大小寫的正規表示式搜尋（子字串；`NET_[AB]`、`^/NET`、`net_a$`、`NET.*` 都如預期）。
  - 過濾後樹回到預設展開狀態（網路展開、圖紙收合）；沒有符合時只剩 `Nets`。
- 右鍵畫布上的導線／匯流排／標籤等 → **Find in Net Navigator**：面板若是關著就打開（出現在 Properties 與 Hierarchy 之間）、把搜尋框設成該網路的完整名稱（`/NET_A`、`unconnected-(R3-Pad1)`）、只剩該網路（圖紙節點收合）。符號的右鍵選單沒有這個項目。
