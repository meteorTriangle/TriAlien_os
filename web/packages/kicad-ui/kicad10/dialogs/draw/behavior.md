# KiCad 10.0.8 原理圖的圖形繪製（D12A-48）

錄製腳本：`scripts/kicad10-ui/dialogs/rec-draw.sh`、`rec-image.sh`（截圖只用來對照，沒有存進來）。

| 工具 | 點擊 | 結果 |
| --- | --- | --- |
| Draw Lines | 每點一下一個轉折（與導線相同以直角連接），雙擊結束 | 每段一個兩點的 `polyline`，`(stroke (width 0) (type default))` |
| Draw Rectangles | 兩個角 | `rectangle` start／end，`(fill (type none))` |
| Draw Circles | 圓心、半徑上的一點 | `circle` center／radius |
| Draw Arcs | 起點、終點，第三下決定弧的位置 | `arc` start／mid／end；剛點完終點時預覽是 90° 的弧，往起點→終點的左邊凸出 |
| Draw Bezier Curve | 起點、終點、第一控制點、第二控制點 | `bezier` 的 pts 依序是 起點、控制點 1、控制點 2、終點 |
| Draw Text Boxes | 兩個角，接著開 Text Box Properties（`draw-tbox-dialog.txt`） | `text_box`，Cancel 不留下 |
| Draw Tables | 兩點，移動時狀態列顯示欄數；接著開 Table Properties（`draw-table-dialog.txt`） | `table`：預設格子 22.86 × 2.54 mm，欄列數＝拉出的大小 ÷ 格子（至少 1）；Cancel 不留下 |
| Place Images | 先開 Choose Image（GTK 檔案選擇），圖跟著游標，點一下放下 | `image` 的 `at` 是中心，`data` 是 base64 PNG，每 76 字元一個字串（`image.kicad_sch`） |

預設顏色（Notes）：rgb(0, 0, 194)。
