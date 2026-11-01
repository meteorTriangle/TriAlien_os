# @webos/sym-editor

KiCad 符號庫（`.kicad_sym`）的**編輯引擎**：建立在 `@webos/eda-core` 的 `SymbolLibDoc`／`EdaEditor` 之上，每個修改都是可復原的命令（`@webos/cmd` 的 `History`）。**純 TypeScript、沒有 DOM 依賴**，可在瀏覽器、Worker 與 Node 測試中使用。UI 在 `apps/symbol-editor/`。

```ts
import { SymbolEditor, LibrarySet } from '@webos/sym-editor';

const ed = SymbolEditor.parse(text);            // 或 SymbolEditor.create()
ed.updatePin(ed.pins('STM32F4')[0]!.ref, { type: 'tri_state', at: { x: -10.16, y: 5.08 } });
ed.undo();
const out = ed.serialize();                      // 沒改的部分逐位元組不變
```

## 重要設計

1. **樹是唯一真相**（沿用 D12-2）：所有操作直接改 S-expression 樹，未知欄位與順序保留；沒動過的檔案存回來位元組相同（官方語料 223 個庫全部驗證）。
2. **復原快照的目標一律是頂層 `(symbol …)` 節點**。`EdaEditor.edit` 的復原會把目標節點的子項換成快照複本，所以只對頂層符號做快照，才不會讓先前命令持有的子節點失效。庫根節點不做快照（新增／刪除符號用 insert／remove 命令，節點物件身分不變）。
3. **項目用 `ItemRef` 定位**：`{ symbol, unit, bodyStyle, index }`（index＝在子符號中的位置），復原／重做後仍有效；操作回傳新項目的 ref。腳位用 ref 而不是物件，因為復原會複製節點。
4. **沒有變化的修改不進歷史**（`setField` 同值、`setFlags` 不變、`updatePin` 無差異…），失敗的修改（丟錯）會還原內容、不留下歷史。
5. **符號座標 y 向上**。eda-core 的 `transformAngle` 以 y 向下為準，直接用在符號庫會讓腳位朝向的垂直分量反號，所以旋轉／鏡射用本套件的 `xform.ts`（只借用座標變換，朝向角度自己重算；測試涵蓋）。
6. **KiCad 10 的細節**（以 `kicad-cli` 10.0.8 實測）：`(body_styles demorgan)` 宣告 De Morgan；標頭欄位順序 `extends, power, body_styles, pin_numbers, pin_names, exclude_from_sim, in_bom, on_board, in_pos_files, duplicate_pin_numbers_are_jumpers`，然後是 properties、子符號、`embedded_fonts`；新符號依名稱（碼位）順序插入；**完全空白的單元在 KiCad 重存時會被丟掉**（單元至少要有一個圖形或腳位，lint 會提示）。

## 模組

| 檔案 | 內容 |
|---|---|
| `editor.ts` | `SymbolEditor`：符號（新增／複製／更名／刪除／衍生／展開）、旗標與欄位、單元與 body style、圖形、腳位、批次、貼上腳位表 |
| `pinlist.ts` | `parsePinList`：TSV／CSV／分號／空白文字 → 腳位列；標題列可有可無，自動判斷欄位（編號、名稱、類型、邊、單元、樣式、隱藏、替代名稱）；`inferPinType` 由名稱推測電氣類型 |
| `layout.ts` | `layoutPins`：依邊分組、分單元（明確單元欄、`maxPinsPerUnit` 平均切、`powerUnit` 電源腳獨立）、間距 2.54／1.27 mm、本體矩形自動算大小，腳位落在格點上 |
| `lint.ts` | `lintSymbol`：重複腳號、不在格點上、腳位重疊、缺 Reference／Value／必備欄位、電源符號 Reference、單元不連續／沒有腳位、body style 腳位集合不一致、衍生符號缺父符號、子符號命名 |
| `library.ts` | `LibrarySet`（多庫、跨庫複製／移動）、`sym-lib-table` 讀寫（`readSymLibTable`、`registerLibrary`、`expandLibUri`；底層是 eda-core 的 `LibTable`，格式與 KiCad 相同） |
| `xform.ts`／`subsym.ts` | 符號座標的旋轉／鏡射、子符號命名 |
| `sample.ts` | `mcuPinList()`：產生 144 腳 LQFP MCU 的腳位表（測試與 UI 的範例按鈕用） |

## 常用操作

```ts
// 從貼上的腳位表建立 144 腳多單元 MCU
const ed = SymbolEditor.create();
const report = ed.createSymbolFromPinList('STM32F4xx', pastedText, { maxPinsPerUnit: 48, powerUnit: true, footprint: 'Package_QFP:LQFP-144_20x20mm_P0.5mm' });
// report = { symbol, units, pins, warnings, columns, header }

// 圖形（每個單元／body style 各自）
const r = ed.addGraphic('Sym', { kind: 'rectangle', start: { x: -5.08, y: -5.08 }, end: { x: 5.08, y: 5.08 }, fill: 'background' }, { unit: 1, bodyStyle: 1 });
ed.rotateItems([r], 90, { x: 0, y: 0 });          // 逆時針；腳位朝向一併旋轉

// 腳位表的批次編輯（一個復原步驟）
ed.editPins('Sym', [{ ref, patch: { name: 'CLK', type: 'input', unit: 2 } }]);
ed.renamePins('Sym', refs, { find: '^PA', replace: 'GPIOA_', regex: true });
ed.renumberPins('Sym', refs, { prefix: 'A', start: 1 });

// 多單元、De Morgan、衍生符號、欄位
ed.addUnit('Sym', { copyFrom: 1, pins: false });
ed.setBodyStyles('Sym', 'demorgan');
ed.deriveSymbol('Sym', 'Sym_variant');
ed.setField('Sym', 'MPN', 'ABC-123');
ed.setFootprintFilters('Sym', ['SOIC*', 'SO-*']);

// 跨庫
const set = new LibrarySet();
set.open('A', textA); set.open('B', textB);
set.copySymbol('A', 'Chip', 'B');                  // 衍生符號會展開成獨立符號
set.moveSymbol('A', 'Chip', 'B');                  // 先複製再刪除；來源有衍生符號時拒絕並還原
```

### 腳位表文字格式

分隔符號自動判斷（Tab → 逗號 → 分號 → 空白）。有標題列時依標題辨識（英文／中文同義詞：`Pin/Number/編號`、`Name/名稱`、`Type/類型`、`Side/邊`、`Unit/單元`、`Style`、`Hide`、`Alt/Alternate`）；沒有標題列時依內容判斷：整欄都是電氣類型字（`in`、`io`、`power`、`nc`、`oc`…）→ 類型，整欄都是 `left/right/top/bottom` → 邊，其餘依序為編號、名稱（若第二欄全是數字而第一欄不是，視為「名稱 編號」）。沒有類型欄時由名稱推測（`VDD*`→電源、`GND*`/`VSS*`→地、`NRST`→輸入、`PA0`→雙向…）；沒有邊欄時電源在上、地在下、輸入在左、輸出在右、其餘左右平均分配。`parsePinList` 回傳實際判斷的 `columns`，UI 會顯示讓使用者確認。

## 測試

```bash
cd web && npx vitest run packages/sym-editor apps/symbol-editor
# 以真正的 kicad-cli（Docker）驗證，並用完整官方語料：
WEBOS_TEST_KICAD_CLI=$PWD/../scripts/kicad-cli-docker.sh KICAD_CORPUS_FULL=1 npx vitest run packages/sym-editor
```

- `sym-editor.test.ts`：腳位表解析、配置、144 腳符號、圖形／腳位／單元／衍生／欄位／庫管理、復原逐位元組還原。
- `kicad.test.ts`：語料（`KICAD_CORPUS`，預設 `~/kicad-corpus`，沒有就略過）載入存檔位元組相同、無變化修改不進歷史、編輯後復原位元組相同；`WEBOS_TEST_KICAD_CLI` 設定時另跑 `kicad-cli sym export svg`／`sym upgrade --force`，並把 KiCad 重存的輸出讀回比對腳位集合。
