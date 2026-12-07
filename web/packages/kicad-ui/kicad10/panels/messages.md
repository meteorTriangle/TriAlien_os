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

## 封裝編輯器的訊息面板（KiCad 10.0.8）

`rec-fpedit3.sh` 截圖抄錄；實作 `apps/footprint-editor/props.ts` 的 `fpMessageRows`，測試 `props.test.ts`。每欄上列名稱、下列值。

| 選取 | 欄位 |
|---|---|
| 沒有選取 | `REF**`／值、Library、Footprint Name、Pads（數量）、Doc、Keywords |
| 焊盤 | Pad（編號，NPTH 為空）、Layer（NPTH 沒有）、Area（`1.00 mm²`，3 位小數去掉結尾的 0）、形狀與種類（`Rectangle`／`SMD`、`Oval`／`PTH`、`Circle`／`NPTH`、`Rounded rectangle`／`SMD`、`Trapezoid`、`Custom shape`）、Width／Height（圓形是 Diameter）、Rotation、孔（橢圓孔 `Hole X / Y`，圓孔 `Hole`） |
| 線段 | Type（Drawing）、Shape（Segment）、Length、Angle、Line Style、Line Width、Layer |
| 矩形 | Type、Shape、Width、Height、Line Style、Line Width、Layer |
| 圓 | Type、Shape、Radius、Line Style、Line Width、Layer |
| 弧 | Type、Shape、Length、Angle、Radius、Line Style、Line Width、Layer |
| 多邊形 | Type、Shape、Points（頂點數）、Line Style、Line Width、Layer |
| 曲線 | Type、Shape（Curve）、Length、Line Style、Line Width、Layer |
| 文字／欄位 | Text、Type（Text／Reference／Value）、Layer、Mirror、Angle、Font（Default）、Text Thickness、Width、Height |
| 多選 | 同一種類：`[最後選的物件的名稱, 數量]`；混合種類：`Selected Items`（`N (Pad: 1, Rectangle: 1)`，依第一次出現的順序分組） |

**沒有做**：多選時的 `Selected 2D Area`／`Selected Length` 欄位（算法沒有量到）；自訂焊盤的 Area（只加錨點與多邊形圖元，沒有做聯集）；Bezier 的 Length 是 23 段折線近似（3.9082，KiCad 是 3.9081）。
