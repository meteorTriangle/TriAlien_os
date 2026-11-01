# @webos/sch-tools — 原理圖編輯／ERC／匯出（無頭引擎）

建立在 `@webos/eda-core`（`SchematicDoc`、`EdaEditor`、連線圖）之上的**無 DOM** 引擎：可復原的編輯操作、自動接點、標註、ERC、BOM／網表／SVG／PDF 匯出、跨階層搜尋取代、跨探測訊息。
UI 在 `web/apps/schematic/`，但本套件不依賴任何瀏覽器 API（Node 與 Worker 皆可用）。

> 不修改 eda-core 的連線行為（它已對 kicad-cli 驗證過）；本套件的 `graph.ts` 另行維護「項目層級」子圖，並以測試斷言其接腳分割與 eda-core 完全相同。

## 模組

| 檔案 | 內容 |
|---|---|
| `design.ts` | `loadDesign(root, loadSheet)`：展開階層，得到 `Design`（`sheets: SheetInst[]`，含路徑、實例、變數） |
| `graph.ts` | `buildGraph(design)`：項目（接腳／線／標籤／NC／圖紙接腳）、子圖、網路；`symbolPinPositions` |
| `ops.ts` | `SchEditor`：所有可復原編輯（見下） |
| `junction.ts` | `analyzeJunctions(doc)`：哪些點「必須有」接點、哪些多餘 |
| `annotate.ts` | `planAnnotation` / `applyAnnotation` / `findReferenceProblems` |
| `erc*.ts` | ERC 引擎（`runErc`）、預設針腳矩陣與嚴重度（`erc-settings.ts`）、輸出 `ercToKicadJson`、比對 `compareErc` |
| `bom.ts` | `buildBom` / `bomToCsv`（與 `kicad-cli sch export bom` 位元組一致） |
| `render.ts` `svg.ts` `pdf.ts` `font.ts` | 由符號圖形自行繪製的場景（Scene）→ SVG／手寫最小 PDF |
| `exports.ts` | `exportNetlist`（重用 eda-core）、`exportSvgPages`、`exportPdf`、`designConnectivity` |
| `search.ts` | `searchDesign` / `replaceHits`（參考、值、封裝、欄位、文字、標籤、圖紙名） |
| `hierarchy.ts` | `sheetPinStatus` / `syncSheetPins`（圖紙接腳 ↔ 階層標籤） |
| `xprobe.ts` | 跨探測訊息協定 `webos.eda.xprobe/1` 與原理圖端 `XProbeSchematic` |

## 編輯操作（`SchEditor`）

```ts
import { SchEditor } from '@webos/sch-tools';
const ed = new SchEditor(doc, { projectName: 'demo', instancePath: `/${doc.uuid}` });
ed.history.transaction('加電阻', () => {
  // libSymbol 為庫中的 (symbol …) 節點，會嵌入 lib_symbols（已嵌入同名者可省略）；reference: true 取下一個可用編號
  const r = ed.placeSymbol({ libId: 'Device:R', libSymbol, at: { x: 50.8, y: 50.8 }, reference: true });
  ed.addWirePath([{ x: 50.8, y: 45.72 }, { x: 76.2, y: 45.72 }], { autoJunction: true });
  ed.addLabel({ kind: 'global', text: 'VCC', at: { x: 76.2, y: 45.72 } });
});
ed.undo(); ed.redo();
```

涵蓋：放置／移動／拖曳／旋轉／鏡射／刪除符號與任意節點、導線／匯流排（含正交路徑）、匯流排出口、接點（`updateJunctions` 自動新增與移除多餘者）、`cleanupWires`、`addNoConnect`、`addLabel`（local／global／hierarchical／directive 網路類別旗標）、`addPower`、`addText`／`addTextBox`、`addSheet`（可同時建立子檔）、`addSheetPin`／`removeSheetPin`、`setBusAlias`／`removeBusAlias`、`setField`／`setProperty`／`setUnit`。
每個操作都經 `EdaEditor` 進 `@webos/cmd` 的 `History`，可群組為一次復原。

## ERC

```ts
const graph = buildGraph(design);
const report = runErc(graph, { settings: ercSettingsFromProject(proProject), context });
const json = ercToKicadJson(report); // 與 kicad-cli sch erc --format json 同形
```

已實作（與 kicad-cli 逐項比對，見下）：`pin_to_pin`（KiCad 預設矩陣）、`pin_not_connected`、`pin_not_driven`、`power_pin_not_driven`、`no_connect_connected`、`no_connect_dangling`、`label_dangling`、`isolated_pin_label`、`unconnected_wire_endpoint`、`wire_dangling`、`endpoint_off_grid`、`four_way_junction`、`multiple_net_names`、`same_local_global_label`、`similar_labels`／`similar_power`／`similar_label_and_power`、`single_global_label`、`lib_symbol_issues`、`footprint_link_issues`、`footprint_filter`、`missing_unit`、`different_unit_footprint`、`different_unit_net`、`hier_label_mismatch`、`duplicate_sheet_names`、`bus_to_net_conflict`、`net_not_bus_member`、`field_name_whitespace`、`unresolved_variable`。
另有 `unannotated`、`duplicate_reference`（`ErcContext.annotationChecks`，預設開啟）——**kicad-cli 不執行這兩項**（只有 GUI 會），所以無法以 oracle 驗證，且訊息文字憑記憶。

未實作：`bus_to_bus_conflict`、`bus_definition_conflict`、`bus_entry_needed`、`bus_label_syntax`、`lib_symbol_mismatch`、`extra_units`、`label_multiple_wires`、`stacked_pin_name`、`ground_pin_not_ground`、`missing_*_pin`。

### 由實驗得出的 kicad-cli 行為（實作依據）

- `pin_to_pin`：接腳依型別排序（`unspecified` 最後）；每個與較前接腳衝突的接腳恰產生一對，優先同子圖夥伴，否則第一個衝突者。矩陣值 2 → error，1 → 規則嚴重度。
- `pin_not_driven`：每個網路只報一次（最後一個需被驅動的接腳）；網路含 NC 時略過。
- `pin_not_connected`：接腳獨處於子圖（導線／接點不算；標籤、圖紙接腳、其他接腳算）；電源符號接腳只經非電源接腳才算連接。
- `label_dangling` 的網路無任何符號接腳；`isolated_pin_label` 恰一接腳。
- 部分違規的圖紙歸屬是「根圖紙」（`label_dangling`、導線類、off-grid、`four_way_junction`、庫檢查），其餘用項目所在圖紙。
- `four_way_junction` 訊息座標為 `x·1e4, y·1e4`。

## 匯出

- `buildBom(design, opts)` / `bomToCsv`：預設欄位 `Reference,Value,Footprint,QUANTITY,DNP`；可選欄位、依值＋封裝分組、參考範圍（≥3 連號）。
- `exportNetlist`：直接用 eda-core 的 KiCad s-expr 網表。
- `exportSvgPages` / `exportPdf`：自繪（頁框、導線、接點、符號圖形、標籤、文字）。PDF 為手寫最小 PDF（Helvetica、僅 Latin-1），無第三方相依。

## 搜尋取代

`searchDesign(design, { query, fields, regex, caseSensitive, wholeWord })` → `SearchHit[]`；`replaceHits(hits, opts, 取代文字, editorFor)` 以可復原操作套用。

## 跨探測

`XProbeMessage`（`select` / `clear` / `selected` / `hello`）與 `XTarget`（`reference` / `net` / `pin` / `uuid` / `sheet`），由 `isXProbeMessage` 驗證（有長度與數量上限）；`postXProbe(target, msg, origin)` 必須指定 origin（不使用 `'*'`）。`XProbeSchematic` 負責原理圖端的 resolve 與選取回報。其他 App（例如 PCB）只需遵守同一訊息格式。

## 測試與除錯工具

```bash
cd web
npx vitest run packages/sch-tools                 # 單元測試（oracle 測試預設略過）
WEBOS_TEST_KICAD_CLI=/home/triangle/TriAlien_os/scripts/kicad-cli-docker.sh \
  npx vitest run packages/sch-tools/oracle.test.ts # 與 kicad-cli 10.0.8 比對（約 100 秒）
```

`oracle.test.ts` 涵蓋：12 個語料專案 × 2 種嚴重度設定的 ERC、BOM（4 種選項）、SVG 摘要、接點召回率、編輯往返（ERC／網表／PDF／SVG／BOM 皆被 kicad-cli 接受）。

`tools/*.mjs` 為除錯腳本（需 `node --experimental-transform-types --no-warnings --import ./tools/register.mjs tools/X.mjs`）：`ercdiff`／`ercall.sh`（逐專案差異）、`erctable`（輸出比較表）、`bomcmp`、`svgcmp`、`jcmp`、`lab`（約 60 個合成情境）等。它們讀取 `web/node_modules/.cache/sch-work/` 的快取（由腳本複製語料並執行 kicad-cli 產生），僅供開發。

## 已知限制

見 `docs/fragments/phase13-schematic.md`。要點：`pin_to_pin` 的「夥伴接腳型別」約 85% 一致；`unannotated`／`duplicate_reference` 未經 oracle 驗證；匯流排相關規則多數未實作；SVG／PDF 的文字元素與 kicad-cli 不完全一致。
