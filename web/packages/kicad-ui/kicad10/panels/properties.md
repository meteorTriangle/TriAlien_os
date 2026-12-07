# KiCad 10.0.8 Properties 面板（截圖抄錄）

Properties 面板是 wxPropertyGrid，不在 AT-SPI 中，所以由截圖人工抄錄（D12A-36）。截圖腳本在
`scripts/kicad10-ui/properties/`（原理圖用 `ctxdemo.py` 的示範原理圖，符號編輯器用 `properties/demo/demo.kicad_sym`）。
WebOS 的實作：`apps/schematic/props.ts`、`apps/symbol-editor/props.ts`（共用列在 `apps/shared/kicad-props.ts`），
測試 `props.test.ts` 逐組比對下列名稱與順序。

## 共同規則

- 面板最上方一行是標題：選取物件的種類（下表的「標題」）、沒有選取時 `No objects selected`、多選時 `N objects selected`。
- 分組名稱粗體、可收合；每列左邊名稱、右邊值，中間的分隔線可拖曳。
- 長度以目前單位加單位文字顯示（`3950 mils`、`100.33 mm`），輸入可以帶單位。角度顯示 `180°`。
- 多選：只列出所有物件都有的列（例如導線＋wire entry 只剩共同的列），值不同時顯示 `<...>`；修改套用到全部，一步復原。
- 唯讀的值以灰字顯示（Library Link、Library Description、Keywords 等）。

## 原理圖編輯器

| 物件 | 標題 | 分組與列（依順序） |
|---|---|---|
| 符號 | Symbol | **Basic Properties**：Pin numbers、Pin names、Position X、Position Y、Orientation（0／90／180／270）、Mirror X、Mirror Y；多單元時加 Unit（字母）；有 De Morgan 時加 Body Style（Standard／Alternate）<br>**Fields**：Reference、Value、Library Link、Library Description、Keywords（後三列唯讀）、Datasheet、Description、Footprint<br>**Attributes**：Exclude From Simulation、Exclude From Bill of Materials、Exclude From Board、Exclude From Position Files、Do not Populate<br>**Pin Display**：Show Pin Number、Show Pin Name、Pin Name Position Offset |
| 圖紙 | Sheet | **Basic Properties**：Sheet Name、Border Width、Border Color、Background Color<br>**Attributes**：Exclude From Board、Exclude From Simulation、Exclude From Bill of Materials、Do not Populate<br>**Fields**：Sheetfile |
| 導線／匯流排 | Wire／Bus | **Basic Properties**：Start X、Start Y、End X、End Y、Length、Wire Style、Line Width、Color |
| 圖形線段 | Graphic Line | 同上，但 Wire Style 改為 Line Style（預設顯示 Solid） |
| 接點 | Junction | **Basic Properties**：Diameter、Color |
| Wire entry | Wire Entry | **Basic Properties**：Wire Style、Line Width（檔案寫 0 時顯示 6 mils）、Color |
| 不連接旗標 | No-Connect Flag | （沒有列） |
| 標籤 | Label | **Text Properties**：Text、Font、Auto Thickness、Italic、Bold、Horizontal Justification、Vertical Justification、Color、Text Size |
| 全域／階層標籤 | Global Label／Hierarchical Label | **Basic Properties**：Shape<br>**Text Properties**：同標籤 |
| Directive label | Directive Label | **Basic Properties**：Pin length<br>**Text Properties**：Font、Auto Thickness、Color、Text Size |
| 文字 | Text | **Text Properties**：同標籤，Text Size 前多 Hyperlink |
| 文字框 | Text Box | **Margins**：Margin Left、Margin Top、Margin Right、Margin Bottom<br>**Text Properties**（含 Mirrored、Hyperlink） |
| 矩形 | Graphic | **Shape Properties** |

## 符號編輯器

Properties 面板在左下（Libraries 下方）。顯示的 Y 是檔案的 −Y（KiCad 的 Y 向下）；弧的 Start／End 與檔案相反。

| 物件 | 標題 | 分組與列（依順序） |
|---|---|---|
| 沒有選取 | Symbol | **Fields**：Reference、Value、Footprint、Datasheet、Keywords<br>**Symbol Definition**：Define as Power Symbol、Define as Local Power Symbol<br>**Pin Display**：Show Pin Number、Show Pin Name、Pin Name Position Offset、Place Pin Names Inside<br>**Attributes**：Exclude from Simulation、Exclude from Board、Exclude from Bill of Materials、Exclude from Position Files<br>**Units and Body Styles**：Number of Symbol Units、Units are Interchangeable |
| 腳位 | Pin | **Basic Properties**：Private、Pin Name、Pin Number、Electrical Type、Graphic Style、Position X、Position Y、Orientation（Right／Left／Up／Down）、Length、Name Text Size、Number Text Size、Visible |
| 矩形 | Graphic | **Basic Properties**：Private<br>**Shape Properties**：Shape（唯讀）、Start X、Start Y、End X、End Y、Width、Height、Corner Radius、Line Width、Line Style、Line Color、Fill、Fill Color、Fill Mode |
| 圓 | Graphic | **Shape Properties**：Shape、Center X、Center Y、Radius，之後同矩形的線與填色列 |
| 弧 | Graphic | **Shape Properties**：Shape、Start X、Start Y、End X、End Y、Line Width、Line Style、Line Color、Angle（`180°`）、Fill Mode |
| 多邊形 | Graphic | **Shape Properties**：Shape、Line Width、Line Style、Line Color、Fill、Fill Color、Fill Mode |
| 文字 | Text | **Basic Properties**：Private<br>**Text Properties**：Text、Font、Auto Thickness、Italic、Bold、Horizontal Justification、Vertical Justification、Color、Hyperlink、Text Size |

Fill 的選項：None／Solid。Fill Mode 的選項：None／Body outline color／Body background color／Fill color。

## 封裝編輯器

Properties 面板在左側（高度佔滿）。截圖腳本是 `scripts/kicad10-ui/dialogs/rec-fpedit3.sh`／`rec-fpedit4.sh`（下拉選項）／`rec-fpedit5.sh`；
WebOS 的實作是 `apps/footprint-editor/props.ts`，測試 `props.test.ts`。單位預設 mm（顯示 `0 mm`、`1 mm`），角度 `0°`。

| 物件 | 標題 | 分組與列（依順序） |
|---|---|---|
| 沒有選取 | Footprint | **Basic Properties**：Position X、Position Y<br>**Fields**：Reference、Value、Datasheet、Description（有額外欄位時接在後面）<br>**Footprint Properties**：Library Link（唯讀，`函式庫:名稱`）、Library Description、Keywords<br>**Attributes**：Not in Schematic、Exclude From Position Files、Exclude From Bill of Materials、Do not Populate<br>**Overrides**：Exempt From Courtyard Requirement、Clearance Override、Solderpaste Margin Override、Solderpaste Margin Ratio Override、Zone Connection Style（預設 Inherited） |
| 焊盤 | Pad | **Basic Properties**：Position X、Position Y、Orientation<br>**Pad Properties**：Pad Type、Pad Shape、Pad Number、Size X、Size Y、Hole Shape（SMD 時唯讀的 Round）、Hole Size X（橢圓孔加 Hole Size Y）、Fabrication Property、Copper Layers、Pad To Die Length、Pad To Die Delay<br>**Post-machining Properties**：Top Post-machining、Bottom Post-machining（橢圓孔沒有這一組）<br>**Backdrill Properties**：Backdrill Mode<br>**Overrides**：Clearance Override、Soldermask Margin Override、Solderpaste Margin Override、Solderpaste Margin Ratio Override、Zone Connection Style、Thermal Relief Spoke Width、Thermal Relief Spoke Angle（圓焊盤預設 45°，其他 90°）、Thermal Relief Gap<br>**Teardrops**：Enable Teardrops、Best Length Ratio、Max Length、Best Width Ratio、Max Width、Curved Teardrops、Prefer Zone Connections、Allow Teardrops To Span Two Tracks、Max Width Ratio |
| 焊盤的變化 | Pad | 圓形：沒有 Size Y；圓角矩形與倒角矩形：Size Y 後加 Corner Radius Ratio（`roundrect_rratio`，沒寫時 0.25）與 Corner Radius Size（= 比例 × 短邊）；NPTH：沒有 Pad Number、Size Y（圓孔）、Pad To Die Length／Delay；梯形：沒有額外列 |
| 線段 | Segment | **Basic Properties**：Layer<br>**Shape Properties**：Shape、Start X、Start Y、End X、End Y、Line Width、Line Style |
| 矩形 | Rectangle | **Basic Properties**：Layer<br>**Shape Properties**：Shape、Start X、Start Y、End X、End Y、Width、Height、Corner Radius、Line Width、Line Style、Fill |
| 圓 | Circle | **Basic Properties**：Layer<br>**Shape Properties**：Shape、Center X、Center Y、Radius、Line Width、Line Style、Fill |
| 弧 | Arc | **Basic Properties**：Layer<br>**Shape Properties**：Shape、Start X、Start Y、End X、End Y、Line Width、Line Style、Angle |
| 多邊形 | Polygon | **Basic Properties**：Position X、Position Y（第一個頂點）、Layer<br>**Shape Properties**：Shape、Line Width、Line Style、Fill |
| 曲線 | Curve | **Basic Properties**：Layer<br>**Shape Properties**：Shape（顯示 Bezier）、Start X、Start Y、End X、End Y、Line Width、Line Style |
| 文字 | Text | **Basic Properties**：Position X、Position Y、Layer、Orientation<br>**Text Properties**：Text、Font、Auto Thickness、Thickness、Italic、Bold、Mirrored、Width、Height、Horizontal Justification、Vertical Justification、Knockout、Keep Upright |
| 欄位（Reference／Value） | Text | 同文字，Mirrored 後多一列 Visible |

- Keep Upright 在檔案裡是反向的：關掉時文字有 `(unlocked yes)`。
- Hole Shape／Pad Type／Pad Shape／Fabrication Property／Copper Layers／Zone Connection Style 等下拉的選項由 `rec-fpedit4.sh` 截圖抄錄（`apps/footprint-editor/props.ts` 的常數）。
- 多選：列只含所有物件共有的，值不同顯示 `<...>`；修改套用到全部，一步復原（`props.test.ts` 的多選測試）。

## 錄製時的注意事項

- 面板與分隔線的位置每次開啟都可能不同：先點畫布空白處（1300,820）再 `Ctrl+A`，比固定座標點物件可靠。
- 只有一個接點的檔案在載入時被 KiCad 刪掉（孤立接點）；用四條導線組成「+」再點中心。
- 符號編輯器的選取過濾器把欄位算在 Text 裡：要選圖形時只勾 Graphics（All items 18,805；Pins 18,825；Text 110,825；Graphics 18,845；Other items 110,845）。
