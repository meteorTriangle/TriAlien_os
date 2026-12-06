# 原理圖編輯器的訊息面板與狀態列（KiCad 10.0.8）

訊息面板是自繪的，不在 AT-SPI 中；以 `scripts/kicad10-ui/dialogs/rec-msgpanel.sh` 截圖後**人工抄錄**。每欄上列是名稱、下列是值。

| 選取 | 欄位 |
|---|---|
| 符號 | Reference、Value、Name、Library、Footprint（空白為 `<Unknown>`）、`Description: …`／`Keywords: …` |
| 電源符號 | Power symbol、Library、Footprint、`Description: …`／`Keywords: …` |
| 導線 | Line Type（Wire）、Line Style（`from netclass`）、Connection Name（無名稱時 `/<NO NET>`）、Resolved Netclass |
| 匯流排 | Line Type（Bus）、Line Style、Connection Name |
| 區域標籤 | Label、Font、Style、Text Size（`100 mils`）、Justification（`Align left`）、Connection Name、Resolved Netclass |
| 全域／階層標籤 | Global Label／Hierarchical Label、Type、Font、Style、Text Size、Justification、Connection Name、Resolved Netclass |
| 指示標籤 | Directive Label、Font、Style、Text Size、Justification、Connection Name（`<NO NET>`）、Resolved Netclass |
| 文字 | Text、Font、Style、Text Size、Justification |
| 文字方塊 | Text Box、Font、Style、Text Size、Box Width、Box Height、Line Style、Line Width |
| 矩形 | Shape、Width、Height、Line Style（`Default`）、Line Width |
| 圖形線 | Line Type（Graphical）、Line Style |
| 圖紙 | Sheet Name、Hierarchical Path（`專案/名稱`）、File Name |
| 匯流排入口、多選、沒有選取 | 空白 |

圓、弧、Bezier、接點的欄位沒有記錄到。

狀態列欄位（由左到右）：`Z 11.16`、`X 4400  Y 4300`、`dx 4400  dy 4300  dist 6152`、`grid 50`、`mils`、進行中工具的名稱。
