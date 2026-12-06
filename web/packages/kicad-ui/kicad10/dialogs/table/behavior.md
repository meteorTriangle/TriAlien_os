# KiCad 10.0.8 原理圖表格的儲存格選取與編輯（D12A-69）

錄製腳本：`scripts/kicad10-ui/dialogs/rec-table1.sh`～`rec-table9.sh`（表格由 `tablegen.py` 產生：3 欄 × 3 列，格子內容 `r<列>c<欄>`；截圖只用來對照，沒有存進來）。
`*.kicad_sch` 是 KiCad 對各操作存出的結果，`web/packages/sch-tools/table.test.ts`逐格比對（忽略 uuid）。

## 選取

| 動作 | 結果 |
| --- | --- |
| 點表格 | 選到游標下的**儲存格**（不是整張表格）：淡藍底 rgb(170, 230, 255)；只選一格時右緣與下緣中點各有一個黑色方塊（拖曳改欄寬／列高） |
| 拖曳框選 | 框完全包住整張表格時選取表格本身；只碰到一部分時選取碰到的儲存格（左→右、右→左相同） |
| Shift＋點另一格 | 同一張表格上擴張成兩格的外接矩形（只錄了一次，推測） |
| 儲存格右鍵選單 | 單格、已合併的單格、多格三種，加上整張表格（`schematic-context-table*.md`） |
| 選單 Select Column(s)／Select Row(s)／Select Table | 依選取的儲存格擴張到整欄、整列、整張表格 |
| 雙擊／`E` | 單一儲存格開 Table Cell Properties（`cell-dialog.txt`）；多格沒有屬性對話框；`Ctrl+E`＝Edit Table…（`edit-table-dialog.txt`） |
| Delete／Cut | 只清掉選取儲存格的文字，格子留著；整張表格被選取時才刪掉表格 |
| Copy／Paste 儲存格 | 沒有反應 |
| Move／Drag／Rotate／Mirror／Duplicate／Align to Grid | 對整張表格作用（選到儲存格時也是） |

## 編輯

- Add Row Above／Below、Add Column Before／After：新列（欄）插在選取範圍旁，尺寸同相鄰的列（欄），文字空白；`op-*.kicad_sch`。
- Delete Row(s)／Column(s)：刪掉選取格所在的所有列（欄）；`op-deleteRows*.kicad_sch`、`op-deleteCols*.kicad_sch`。
- Merge Cells：選取範圍的外接矩形合成一格，左上格留著（`span` 變大），其餘格 `span 0 0`；文字是各格非空文字以換行相接。合併後只剩合併出來的那一格被選取。
- Unmerge Cells：合併格還原成 1×1，被蓋住的格子恢復成空白格。
- 拖曳把手：只改被拖的那一欄（列），表格整體不動；一次拖曳是一個復原步驟。
- Export Table to CSV…：開存檔對話框；欄位含逗號、引號或換行時以雙引號包起來（`"` 重複兩次）；`${…}` 文字變數已展開（`c-plain.csv`、`c-merged.csv`）；被蓋住的格子輸出空字串。

## KiCad 與 WebOS 的差異（已知）

- **合併區域旁的增刪列／欄**：KiCad 10.0.8 存出的 `span` 資料前後不一致（`kicad-merged-edge/`），WebOS 保持合併區域一致：刪掉合併格的列時，合併格的文字移到新的左上格；在合併範圍裡插入列（欄）時合併範圍跟著延伸。
- 表格的旋轉、鏡射不支援（KiCad 會轉表格，但錄到的結果出現負的寬高，不可當作正確行為）。
- 多格選單的 Align 子選單（對齊文字）尚未實作：選了會顯示「尚未支援」。
- Merge 對空白格的行為是假設（只合併非空文字）。
- Table Cell Properties 的版面是依錄製的座標近似排出來的。
