# @webos/eda-core

KiCad 檔案格式（S-expression／JSON）的讀寫、可編輯的資料模型，以及連通性引擎。**純 TypeScript、沒有 DOM 依賴**，可在瀏覽器主執行緒、Web Worker 與 Node 測試中使用。Phase 13（符號／原理圖）、14（封裝）、15（PCB）的編輯器都建立在它上面。

```ts
import { SchematicDoc, BoardDoc, EdaEditor, buildSchConnectivity } from '@webos/eda-core';
```

## 設計重點

1. **解析出來的 S-expression 樹就是唯一的真相。** 型別化的文件類別（`SchematicDoc`、`BoardDoc`…）只是在這棵樹上提供讀取／建立／修改函式，所以**未知欄位與順序自動被保留**——不認識的節點不會被丟掉，也不會被移位。
2. **往返無損。** 數字保留原始文字（`1.270`、`-0`、`1e-3`），字串跳脫與 KiCad 相同，序列化的排版貼近 KiCad 10（tab 縮排、每個子清單一行、`(at 1 2 0)`、`(xy 1 2)` 之類只含原子的清單寫在同一行）。官方語料的位元組一致率見下表。
3. **衍生資料另外萃取。** 渲染與連通性需要的幾何（`SymbolShape`、`FootprintShape`、`BoardShape`…）由 `extract*` 函式從樹唯讀產生，不會寫回。
4. **不信任輸入。** 解析器是迭代式（深度上限、長度上限可設定），任何壞輸入只會丟 `ParseError`；`.kicad_pro` 的 JSON 解析拒絕 `__proto__` 等危險鍵，物件用 `Map`。

## 模組

| 區塊 | 內容 |
|---|---|
| `sexpr` | `parse(text, opts)` → `SList` 樹；`serialize(root)`／`serializeBytes`；`SList`（`child`／`children`／`set`／`push`／`remove`／`clone`…）；二進位編碼 `encodeTree`／`decodeTree`（Worker 傳輸用） |
| `formats` | `ProjectDoc`（`.kicad_pro`，保留未知鍵與鍵序）、`LibTable`（`sym-lib-table`／`fp-lib-table`）、`Netlist`（KiCad 網表 `.net`，讀寫與 `pinMap()`） |
| `model` | `SchematicDoc`、`SymbolLibDoc`、`FootprintDoc`、`BoardDoc`（`parse`／`create`／`serialize` 與各種 `add*`）；`EdaEditor`（可復原的編輯，見下） |
| `extract` | `extractSymbol`、`extractFootprint`、`extractBoard` → 圖元、焊盤、走線、板框、層表、網表的唯讀結構；`symbolItems`／`symbolTransform`／`pinPosition`／`padGeometry`／`footprintBBox`… |
| `connectivity` | `buildSchConnectivity`（原理圖網路）、`buildPcbConnectivity`（銅箔連通與飛線）、`connectivityToNetlist` |
| `geom` | 向量、變換、圓弧、多邊形、`BBox`、焊盤形狀 |
| `worker` | `EdaWorker`（主執行緒客戶端）與 `worker.ts`（用 `@webos/worker` 的 `defineWorker`） |

## 範例

### 開啟、修改、儲存（未知欄位保留）

```ts
import { openDocument, BoardDoc } from '@webos/eda-core';

const doc = openDocument(text);            // 依內容回傳 SchematicDoc | SymbolLibDoc | FootprintDoc | BoardDoc
if (doc instanceof BoardDoc) {
  doc.addSegment({ start: { x: 0, y: 0 }, end: { x: 5, y: 0 }, width: 0.25, layer: 'F.Cu', net: 'GND' });
}
const out = doc.serialize();               // 沒動過的部分逐字元不變
```

### 從頭建立

```ts
const sch = SchematicDoc.create();
sch.addWire({ x: 40, y: 40 }, { x: 70, y: 40 });
sch.addLabel('NET1', { x: 40, y: 40 });
const board = BoardDoc.create({ copperLayers: 2 });
board.addBoardRect({ x: 0, y: 0 }, { x: 50, y: 30 });
```

新文件使用鎖定的格式版本（`FORMAT`，見 `model/base.ts`）。讀舊版本的檔案不會被改寫版本，除非你呼叫升級。

### 可復原的編輯（接 `@webos/cmd`）

```ts
import { EdaEditor } from '@webos/eda-core';

const ed = new EdaEditor(doc);
ed.move(nodes, 2.54, 0);                    // 每個操作都是一個可復原的命令
ed.edit('change value', node, () => ed.setProperty(node, 'Value', '10k'));
ed.undo(); ed.redo();
```

`EdaEditor` 的命令實作了 `@webos/cmd` 的 `Command`（`do`／`undo`），可放進你自己的 `History`，與選取模型、交易（transaction）一起使用。

### 連通性

```ts
const nets = buildSchConnectivity(rootDoc, { loadSheet: (file) => /* 回傳子圖紙的 SchematicDoc */ });
nets.nets[0].name;    // '/VCC'、'Net-(R1-Pad1)'、'unconnected-(J1-Pad3)' …
nets.pinNet.get('R1.1');

const cu = buildPcbConnectivity(board.shape());
cu.islands;           // 同一個 net 內彼此不相連的銅箔島
cu.unconnected;       // 飛線：同一個 net 內所有銅箔島（含沒有焊盤的走線／過孔島；銅區每塊填充多邊形各一個）之間以最近端點連成的最小生成樹，端點含 `uuid`
cu.byNet.get('GND');  // 某個 net 的銅箔島
cu.padIsland.get('R1.1');  // 焊盤所在的島
```

### 在 Worker 裡做重運算

```ts
const w = new EdaWorker();
const board = await w.parse(bytes, { transfer: true });   // 解析在 Worker，結果以 Transferable 取回
const summary = await w.board(bytes);                      // 解析＋萃取＋PCB 連通性
w.dispose();
```

## 重要行為（寫編輯器時要知道）

- **座標單位是 mm、角度是度**（`units.ts` 有轉換）。符號庫的座標是 Y 向上，原理圖與 PCB 是 Y 向下；`model/transform.ts` 處理旋轉與鏡射時的符號與角度。
- **uuid**：有 `(uuid …)` 的節點由 `newUuid()` 產生 v4；`SchematicDoc.uuidIndex()` 可依 uuid 找節點。
- **腳位名稱 `~`** 的意義隨**檔案格式版本**而變（版本 ≥ 20250318 是一般名稱，更舊的檔案讀入時視為沒有名稱）；這會影響自動網路名稱，見 `TILDE_NAME_FORMAT_VERSION`。
- 原理圖連通性已與 `kicad-cli sch export netlist` 比對（結果見 `docs/decisions-fragments/phase12-eda-core.md`）；`buildSchConnectivity` 是否包含不在板上（`on_board no`）的零件由 `includeOffBoard` 控制。

## 測試

```bash
cd web && npx vitest run packages/eda-core            # 單元＋抽樣的官方語料測試
KICAD_CORPUS_FULL=1 npx vitest run packages/eda-core  # 完整語料（含 70／85 MB 的電路板），約 1 分鐘
WEBOS_TEST_KICAD_CLI=$PWD/../scripts/kicad-cli-docker.sh npx vitest run packages/eda-core/oracle.test.ts
```

- 語料不在 repo 內：由環境變數 `KICAD_CORPUS`（預設 `~/kicad-corpus`）指定；沒有時相關測試自動略過。語料來自 `kicad/kicad:10.0.8` 映像的 `/usr/share/kicad/{symbols,footprints,demos,template}`（見 `docs/decisions-fragments/phase12-eda-core.md`）。
- oracle 測試需要 `kicad-cli`：用 `WEBOS_TEST_KICAD_CLI` 指向它（`scripts/kicad-cli-docker.sh` 以 Docker 執行官方映像，以目前目錄為工作目錄）。
- `tools/` 內是開發用腳本（用 Node 直接執行 `.ts`）：`corpus-stats.mjs`（全語料往返統計）、`netcmp.mjs`／`netcmp-all.sh`（與 kicad-cli 網表比對）、`perf-worker.mjs`（Worker 解析效能）。
