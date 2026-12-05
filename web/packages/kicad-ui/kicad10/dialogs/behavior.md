# KiCad 10.0.8 對話框行為（實測）

由 `scripts/kicad10-ui/dialogs/behave.sh`、`behave2.sh` 在輔助映像中操作 KiCad 後從 AT-SPI 讀出，**人工整理**成下表（D12A-41）。
WebOS 的實作：`kicad-ui/unit-expr.ts`（算式）、`kicad-ui/dialog-undo.ts`（對話框內復原）、`kicad-ui/dialog.ts`（框架）；
算式表逐列寫在 `kicad-ui/dialog.test.ts`。

## 數值欄位（UNIT_BINDER）

在 Wire & Bus Properties 的 Width 欄位（單位 mils）輸入後按 Tab，欄位顯示的值：

| 輸入 | 顯示 | 輸入 | 顯示 |
|---|---|---|---|
| `1.27mm*2` | `100` | `1,5` | `1.5` |
| `10+5` | `15` | `2"` | `2000` |
| `(1+2)*3` | `9` | `2^3` | `2^3`（不接受，原樣保留） |
| `0.5mm` | `19.68503937` | `5mils` | `5mils`（同上） |
| `5mil` | `5` | `5 mils` | `5 mils` |
| `5in` | `5000` | `10th` | `10th` |
| `5 mm` | `196.8503937` | `1e2` | `1e2` |
| ` 7` | `7` | `sqrt(4)` | `sqrt(4)` |
| `2*(3+4)` | `14` | `50%` | `50%` |
| `10-2.5` | `7.5` | `1+` | `1+` |
| `+3` | `3` | `1/0` | `1/0` |
| `-5` | `-5` | `1.5.2` | `1.5.2` |
| `1in`、`25.4mm` | `1000` | `abc` | `abc` |
| `100mil+1mm` | `139.3700787` | `3/2` | `1.5` |

- 結果以欄位的單位顯示、不帶單位文字，最多 10 位有效數字。
- 欄位內是無法計算的文字時按 OK：KiCad 不提示，直接關閉對話框。WebOS 把無法計算的值當作不修改。

## 多選時值不同

兩條寬度、線型不同的導線（`wires-multi.txt`）：數值欄位顯示 `-- leave unchanged --`，下拉選單多一個 `Leave unchanged` 項目並選取它；
單選時沒有這個項目（`wire.txt`）。不適用的欄位（只選導線時的 Junction size）停用並顯示 `-- leave unchanged --`。
兩條導線的顏色相同，示範檔沒有測到顏色不同的情況。

## 對話框內復原（【v10】）

- `Ctrl+Z` 復原、`Ctrl+Y` 與 `Ctrl+Shift+Z` 重做，跨控制項、依修改的先後。
- 文字欄位逐字一步：輸入 `NEWNAME` 後連按三次 `Ctrl+Z` → `NEWNAM`、`NEWNA`、`NEWN`；`Ctrl+Y`、`Ctrl+Shift+Z` → `NEWNA`、`NEWNAM`。
- 數值欄位在離開欄位時一步；勾選框、選項每次修改一步。
- Global Label：依序把 Label 改成 `AB`（先選全部再輸入：`GNET`→`A`→`AB`）、Text size `50`→`75`、勾 Auto、Shape 選 Output，
  之後連按 `Ctrl+Z`：第 1 次 Shape（KiCad 的畫面上 Output 仍是選取狀態，但用掉一步）、第 2 次 Auto、第 3 次 Text size、
  第 4、5 次 Label（`A`、`GNET`），之後沒有可復原的；`Ctrl+Y` 依原本的順序重做（`A`、`AB`、`75`）。復原時焦點留在原處。
  WebOS 的 Shape 復原會把選項改回去。

## 鍵盤與焦點

- 開啟時焦點在第一個文字欄位並選取其內容。
- `Enter` 等於 OK（OK 是預設按鈕）；`Esc` 等於 Cancel。多行文字欄位（Text Properties）未實測，WebOS 在其中按 `Enter` 換行。
- 按鈕列在右下：其他按鈕（例如 Wire & Bus、Junction 的 Default）、Cancel、OK。
