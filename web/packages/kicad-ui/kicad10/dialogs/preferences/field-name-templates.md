# 偏好設定 › Schematic Editor › Field Name Templates（KiCad 10.0.8）

控制項樹在 `field-name-templates.txt`（只有標題、一個 wxGrid、四個 24×24 的按鈕）。wxGrid 是自繪的，不在 AT-SPI 中；以 `scripts/kicad10-ui/dialogs/rec-fieldtpl.sh`～`rec-fieldtpl4.sh`、`rec-newfield.sh` 截圖與對存檔比對後**人工抄錄**。

## 版面

- 標題 `Global Field Name Templates`；下方是表格，欄位 `Name`（很寬）、`Visible`、`URL`（各約 55 px，兩個勾選方塊）；表格下方一排按鈕：`+`（Add）、`↑`、`↓`、（空隙）、垃圾桶（Delete）。
- 沒有選取列時 ↑ ↓ 垃圾桶停用；選到第一列時 ↑ 停用，選到最後一列時 ↓ 停用。
- 第一次打開時表格是空的。

## 操作

- `+`：加一列，名稱 `Untitled Field`，Visible／URL 都沒勾，並直接進入名稱編輯。
- 名稱用雙擊編輯；Enter 確定。Visible／URL 是勾選方塊，一按就切換。
- 垃圾桶刪除選到的列；↑ ↓ 調整順序。
- 按 OK 後生效（全域設定）；後面的 Symbol Properties 實測用的是 OK 之後的範本。

## 範本怎麼用（對存檔比對）

- 範本**不會**在放置符號時加進符號（放 `Device:R` 後存檔，只有 Reference／Value／Footprint／Datasheet／Description）。
- 打開 **Symbol Properties**（`E`）時，符號沒有的範本欄位會以空值**加進欄位表的最下面**（照範本順序）：Show＝範本的 Visible、Show Name 關、H Align／V Align 都是 Center。
- 按 OK 後這些欄位才寫進符號：`(property "MyField" "" (at <符號位置> 0) (show_name no) (do_not_autoplace no) (effects …))`，Visible 沒勾的有 `(hide yes)`；符號已有同名欄位時不重複加（以名稱比對）。
- 不改任何欄位直接按 OK 也會把範本欄位存進去（`ft3-a.sch`）；在表格填值再 OK 則值一起存（`ft3-b.sch`）。
- `URL` 勾選：存在範本裡，Symbol Properties 的表格上看不出差別（沒有錄製到其他效果）。

## 順帶量到的新增欄位規則（Symbol Properties 的 `+`，`rec-newfield.sh`）

- 新欄位名稱是 `Field` 加上**目前的欄位數**（已有 5 個欄位時是 `Field5`，不是找最小沒用過的號碼）。
- 新欄位的 H Align／V Align 是 Center／Center，Show 沒勾。

## 沒有驗證

- 名稱空白或與其他範本重複時 KiCad 的行為（WebOS 假設：空白的丟掉、重複的只留第一個）。
- 專案層級的範本（Schematic Setup › Project › Field Name Templates）與「Add as a global template」勾選方塊（WebOS 沒有 Schematic Setup 這頁）。
