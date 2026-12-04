# KiCad 10 預設快捷鍵（對照基準）

> 由 `docs/KICAD10_PARITY.md` §3 引用。資料取自 KiCad 10.0 官方手冊的「Actions reference」章節（<https://docs.kicad.org/10.0/en/eeschema/eeschema.html>、<https://docs.kicad.org/10.0/en/pcbnew/pcbnew.html>；手冊以 GPLv3+／CC-BY 3.0+ 雙授權），2026-12-04 擷取。只列**有預設快捷鍵**的動作；全部動作（原理圖 382、PCB 536 個，含沒有預設鍵的）以同一章節為準。
>
> - 鍵名照 KiCad 寫法：`Back`＝Backspace、`Ins`＝Insert、`Return`＝Enter、`` ` ``＝反引號。macOS 上 `Ctrl` 對應 `Cmd`（與 KiCad 相同）。
> - 「範圍」是本文件依動作名稱的歸類（手冊把模擬器、符號編輯器、封裝編輯器的動作併在原理圖／PCB 章節裡）。同一個鍵在不同範圍可以有不同動作（例如 `R` 在原理圖是旋轉、在模擬器是執行模擬），比照 KiCad 依目前工具與焦點分派。
> - 「瀏覽器」：**保留**＝一般視窗模式下 Chromium／Firefox 不讓網頁攔截（關分頁、開新視窗等），必須走 §3.3 的替代方案；攔截＝瀏覽器有預設行為但網頁可以 `preventDefault()`，實作時要確認真的攔得到。空白＝沒有已知衝突。這一欄是初步判斷，以 Phase 12A 的瀏覽器實測為準並回寫本表。
> - 驗收（PARITY §3）：本表每一列都要綁到同名動作，且有自動化測試逐列比對；新版 KiCad 10.0.x 手冊有差異時，更新本表並記入 `DECISIONS.md`。


## 1. 原理圖編輯器（含符號編輯器、模擬器）

| 動作（KiCad 英文名稱） | 預設鍵 | 範圍 | 瀏覽器 |
|---|---|---|---|
| Clear Net Highlighting | `~` | 原理圖 |  |
| Edit Library Symbol… | `Ctrl+Shift+E` | 原理圖 | 攔截 |
| Edit with Symbol Editor | `Ctrl+E` | 原理圖 | 攔截 |
| Highlight Net | `` ` `` | 原理圖 |  |
| Import Graphics… | `Ctrl+Shift+F` | 原理圖 | 攔截 |
| Line Mode for Wires and Buses | `Shift+Space` | 原理圖 |  |
| Next Net Item | `Tab` | 原理圖 | 攔截 |
| Previous Net Item | `Shift+Tab` | 原理圖 | 攔截 |
| Hierarchy Navigator | `Ctrl+H` | 原理圖 | 攔截 |
| Draw Hierarchical Sheets | `S` | 原理圖 |  |
| Place Wire to Bus Entries | `Z` | 原理圖 |  |
| Place Design Block | `Shift+B` | 原理圖 |  |
| Place Global Labels | `Ctrl+L` | 原理圖 | 攔截 |
| Place Hierarchical Labels | `H` | 原理圖 |  |
| Place Junctions | `J` | 原理圖 |  |
| Place Net Labels | `L` | 原理圖 |  |
| Place No Connect Flags | `Q` | 原理圖 |  |
| Place Power Symbols | `P` | 原理圖 |  |
| Draw Text | `T` | 原理圖 |  |
| Place Symbols | `A` | 原理圖 |  |
| Draw Buses | `B` | 原理圖 |  |
| Draw Lines | `I` | 原理圖 |  |
| Draw Wires | `W` | 原理圖 |  |
| Switch Segment Posture | `/` | 原理圖 |  |
| Undo Last Segment | `Back` | 原理圖 | 攔截 |
| Unfold from Bus | `C` | 原理圖 |  |
| Autoplace Fields | `O` | 原理圖 |  |
| Edit Footprint… | `F` | 原理圖 |  |
| Edit Reference Designator… | `U` | 原理圖 |  |
| Edit Value… | `V` | 原理圖 |  |
| Mirror Horizontally | `X` | 原理圖 |  |
| Mirror Vertically | `Y` | 原理圖 |  |
| Properties… | `E` | 原理圖 |  |
| Repeat Last Item | `Ins` | 原理圖 |  |
| Rotate Counterclockwise | `R` | 原理圖 |  |
| Rotate Clockwise | `Shift+R` | 原理圖 |  |
| Swap | `Alt+S` | 原理圖 |  |
| Drag | `G` | 原理圖 |  |
| Move | `M` | 原理圖 |  |
| Select/Expand Connection | `Ctrl+4` | 原理圖 |  |
| Select Node | `Alt+3` | 原理圖 |  |
| Navigate Back | `Alt+Left` | 原理圖 | 攔截 |
| Navigate Forward | `Alt+Right` | 原理圖 | 攔截 |
| Leave Sheet | `Alt+Back` | 原理圖 | 攔截 |
| Next Sheet | `PgDn` | 原理圖 | 攔截 |
| Previous Sheet | `PgUp` | 原理圖 | 攔截 |
| Navigate Up | `Alt+Up` | 原理圖 |  |
| New Analysis Tab… | `Ctrl+N` | 模擬器 | **保留** |
| Open Workbook… | `Ctrl+O` | 模擬器 | 攔截 |
| Probe Schematic… | `Shift+P` | 模擬器 |  |
| Run Simulation | `R` | 模擬器 |  |
| Save Workbook | `Ctrl+S` | 模擬器 | 攔截 |
| Save Workbook As… | `Ctrl+Shift+S` | 模擬器 | 攔截 |
| Add Tuned Value… | `Shift+T` | 模擬器 |  |
| Draw Pins | `P` | 符號編輯器 |  |
| New Symbol… | `Ctrl+N` | 符號編輯器 | **保留** |
| Save Library As… | `Ctrl+Shift+S` | 符號編輯器 | 攔截 |

## 2. PCB 編輯器（含封裝編輯器）

| 動作（KiCad 英文名稱） | 預設鍵 | 範圍 | 瀏覽器 |
|---|---|---|---|
| Create Array… | `Ctrl+T` | PCB | **保留** |
| Switch Track to Next Layer | `Ctrl++` | PCB | 攔截 |
| Switch Track to Previous Layer | `Ctrl+-` | PCB | 攔截 |
| Decrease Layer Opacity | `{` | PCB |  |
| Increase Layer Opacity | `}` | PCB |  |
| Switch to Copper (B.Cu) Layer | `PgDn` | PCB | 攔截 |
| Switch to Next Layer | `+` | PCB |  |
| Cycle Layer Pair Presets | `Shift+V` | PCB |  |
| Switch to Previous Layer | `-` | PCB |  |
| Toggle Layer | `V` | PCB |  |
| Switch to Component (F.Cu) layer | `PgUp` | PCB | 攔截 |
| Sketch Tracks | `K` | PCB |  |
| Open in Footprint Editor | `Ctrl+E` | PCB | 攔截 |
| Edit Library Footprint… | `Ctrl+Shift+E` | PCB | 攔截 |
| Clear Net Highlighting | `~` | PCB |  |
| Highlight Net | `` ` `` | PCB |  |
| Line Modes | `Shift+Space` | PCB |  |
| Place Footprints | `A` | PCB |  |
| Toggle Lock | `L` | PCB |  |
| Toggle Net Highlight | `Alt+`` | PCB |  |
| Switch Track Width to Previous | `Shift+W` | PCB |  |
| Switch Track Width to Next | `W` | PCB |  |
| Decrease Via Size | `\` | PCB |  |
| Increase Via Size | `'` | PCB |  |
| Draw Arcs | `Ctrl+Shift+A` | PCB | 攔截 |
| Switch Arc Posture | `/` | PCB |  |
| Draw Bezier Curve | `Ctrl+Shift+B` | PCB | 攔截 |
| Draw Circles | `Ctrl+Shift+C` | PCB | 攔截 |
| Decrease Line Width | `Ctrl+-` | PCB | 攔截 |
| Delete Last Point | `Back` | PCB | 攔截 |
| Draw Polygons | `Ctrl+Shift+P` | PCB | 攔截 |
| Increase Line Width | `Ctrl++` | PCB | 攔截 |
| Draw Lines | `Ctrl+Shift+L` | PCB | 攔截 |
| Draw Orthogonal Dimensions | `Ctrl+Shift+H` | PCB | 攔截 |
| Place Design Block | `Shift+B` | PCB |  |
| Import Graphics… | `Ctrl+Shift+F` | PCB | 攔截 |
| Draw Rule Areas | `Ctrl+Shift+K` | PCB | 攔截 |
| Place the Footprint Anchor | `Ctrl+Shift+N` | 封裝編輯器 | **保留** |
| Add a Similar Zone | `Ctrl+Shift+.` | PCB |  |
| Draw Text | `Ctrl+Shift+T` | PCB | **保留** |
| Place Vias | `Ctrl+Shift+X` | PCB | 攔截 |
| Draw Filled Zones | `Ctrl+Shift+Z` | PCB | 攔截 |
| Add a Zone Cutout | `Shift+C` | PCB |  |
| Get and Move Footprint | `T` | PCB |  |
| Delete Full Track | `Shift+Del` | PCB |  |
| Duplicate and Increment | `Ctrl+Shift+D` | PCB | 攔截 |
| Change Side / Flip | `F` | PCB |  |
| Move Exactly… | `Shift+M` | PCB |  |
| Pack and Move Footprints | `P` | PCB |  |
| Properties… | `E` | PCB |  |
| Rotate Counterclockwise | `R` | PCB |  |
| Rotate Clockwise | `Shift+R` | PCB |  |
| Skip | `Tab` | PCB | 攔截 |
| Swap | `Alt+S` | PCB |  |
| Move | `M` | PCB |  |
| Move Individually | `Ctrl+M` | PCB |  |
| Attempt Finish | `F` | PCB |  |
| Attempt Finish Selected (Autoroute) | `Shift+F` | PCB |  |
| Route From Other End | `Ctrl+E` | PCB | 攔截 |
| Custom Track/Via Size… | `Q` | PCB |  |
| Route Differential Pair | `6` | PCB |  |
| Drag 45 Degree Mode | `D` | PCB |  |
| Drag Free Angle | `G` | PCB |  |
| Place Blind/Buried Via | `Alt+Shift+V` | PCB |  |
| Place Microvia | `Ctrl+V` | PCB |  |
| Place Through Via | `V` | PCB |  |
| Route Selected | `Shift+X` | PCB |  |
| Route Selected From Other End | `Shift+E` | PCB |  |
| Select Layer and Place Blind/Buried Via… | `Alt+<` | PCB |  |
| Select Layer and Place Through Via… | `<` | PCB |  |
| Interactive Router Settings… | `Ctrl+<` | PCB |  |
| Route Single Track | `X` | PCB |  |
| Switch Track Posture | `/` | PCB |  |
| Track Corner Mode 45 | `Ctrl+W` | PCB | **保留** |
| Track Corner Mode 90 | `Ctrl+Alt+W` | PCB |  |
| Track Corner Mode Arc 45 | `Ctrl+Shift+W` | PCB | **保留** |
| Track Corner Mode Arc 90 | `Alt+W` | PCB |  |
| Track Corner Mode Switch | `Ctrl+/` | PCB |  |
| Undo Last Segment | `Back` | PCB | 攔截 |
| Grab Nearest Unconnected Footprints | `Shift+O` | PCB |  |
| Select/Expand Connection | `U` | PCB |  |
| Select All Unconnected Footprints | `O` | PCB |  |
| Unroute Segment | `Back` | PCB | 攔截 |
| Tune Length of a Differential Pair | `8` | PCB |  |
| Tune Skew of a Differential Pair | `9` | PCB |  |
| Tune Length of a Single Track | `7` | PCB |  |
| New Footprint | `Ctrl+N` | 封裝編輯器 | **保留** |
| Edit Pad as Graphic Shapes | `Ctrl+E` | 封裝編輯器 | 攔截 |
| Finish Pad Edit | `Ctrl+E` | 封裝編輯器 | 攔截 |
| Create Corner | `Ins` | PCB |  |
| Position Relative To… | `Shift+P` | PCB |  |
| Edit Table… | `Ctrl+E` | PCB | 攔截 |
| Fill All Zones | `B` | PCB |  |
| Unfill All Zones | `Ctrl+B` | PCB | 攔截 |
| Decrease Amplitude | `4` | PCB（調校中） |  |
| Increase Amplitude | `3` | PCB（調校中） |  |
| Decrease Spacing | `2` | PCB（調校中） |  |
| Increase Spacing | `1` | PCB（調校中） |  |

## 3. 3D 檢視器

| 動作（KiCad 英文名稱） | 預設鍵 | 範圍 | 瀏覽器 |
|---|---|---|---|
| Show 3D Models marked DNP | `D` | 3D 檢視器 |  |
| Show 3D Models not in POS File | `P` | 3D 檢視器 |  |
| Show Unspecified 3D Models | `V` | 3D 檢視器 |  |
| Show SMD 3D Models | `S` | 3D 檢視器 |  |
| Show Through Hole 3D Models | `T` | 3D 檢視器 |  |
| Flip Board | `F` | 3D 檢視器 |  |
| Home View | `Home` | 3D 檢視器 |  |
| Move Board Down | `Down` | 3D 檢視器 |  |
| Move Board Left | `Left` | 3D 檢視器 |  |
| Move Board Right | `Right` | 3D 檢視器 |  |
| Move Board Up | `Up` | 3D 檢視器 |  |
| Set Pivot | `Space` | 3D 檢視器 | 攔截 |
| Rotate Z Clockwise | `Shift+R` | 3D 檢視器 |  |
| Rotate Z Counterclockwise | `R` | 3D 檢視器 |  |
| View Back | `Shift+Y` | 3D 檢視器 |  |
| View Bottom | `Shift+Z` | 3D 檢視器 |  |
| View Front | `Y` | 3D 檢視器 |  |
| View Left | `Shift+X` | 3D 檢視器 |  |
| View Right | `X` | 3D 檢視器 |  |
| View Top | `Z` | 3D 檢視器 |  |

## 4. 共用（所有編輯器）

| 動作（KiCad 英文名稱） | 預設鍵 | 範圍 | 瀏覽器 |
|---|---|---|---|
| Close | `Ctrl+W` | 共用 | **保留** |
| Quit | `Ctrl+Q` | 共用 | **保留** |
| Click | `Return` | 共用 |  |
| Double-click | `End` | 共用 |  |
| Cursor Down | `Down` | 共用 |  |
| Cursor Down Fast | `Ctrl+Down` | 共用 |  |
| Cursor Left | `Left` | 共用 |  |
| Cursor Left Fast | `Ctrl+Left` | 共用 |  |
| Cursor Right | `Right` | 共用 |  |
| Cursor Right Fast | `Ctrl+Right` | 共用 |  |
| Cursor Up | `Up` | 共用 |  |
| Cursor Up Fast | `Ctrl+Up` | 共用 |  |
| Switch to Fast Grid 1 | `Alt+1` | 共用 |  |
| Switch to Fast Grid 2 | `Alt+2` | 共用 |  |
| Cycle Fast Grid | `Alt+4` | 共用 |  |
| Switch to Next Grid | `N` | 共用 |  |
| Switch to Previous Grid | `Shift+N` | 共用 |  |
| Inactive Layer View Mode (3-state) | `H` | 共用 |  |
| Focus Library Tree Search Field | `Ctrl+L` | 共用 | 攔截 |
| Toggle Snapping Between Active and All Layers | `Shift+S` | 共用 |  |
| New… | `Ctrl+N` | 共用 | **保留** |
| Open… | `Ctrl+O` | 共用 | 攔截 |
| Pan Down | `Shift+Down` | 共用 |  |
| Pan Left | `Shift+Left` | 共用 |  |
| Pan Right | `Shift+Right` | 共用 |  |
| Pan Up | `Shift+Up` | 共用 |  |
| Print… | `Ctrl+P` | 共用 | 攔截 |
| Reset Local Coordinates | `Space` | 共用 | 攔截 |
| Save | `Ctrl+S` | 共用 | 攔截 |
| Save As… | `Ctrl+Shift+S` | 共用 | 攔截 |
| 3D Viewer | `Alt+3` | 共用 |  |
| Show Datasheet | `D` | 共用 |  |
| Grid Overrides | `Ctrl+Shift+G` | 共用 | 攔截 |
| Switch units | `Ctrl+U` | 共用 | 攔截 |
| Update PCB from Schematic… | `F8` | 共用 |  |
| Center on Cursor | `F4` | 共用 |  |
| Zoom to All Objects | `Ctrl+Home` | 共用 | 攔截 |
| Zoom to Fit | `Home` | 共用 |  |
| Zoom In at Cursor | `F1` | 共用 | 攔截 |
| Zoom Out at Cursor | `F2` | 共用 |  |
| Refresh | `F5` | 共用 | 攔截 |
| Zoom to Selection Area | `Ctrl+F5` | 共用 | 攔截 |
| Copy | `Ctrl+C` | 共用 |  |
| Copy as Text | `Ctrl+Shift+C` | 共用 | 攔截 |
| Cut | `Ctrl+X` | 共用 |  |
| Cycle Arc Editing Mode | `Ctrl+Space` | 共用 |  |
| Delete | `Del` | 共用 |  |
| Duplicate | `Ctrl+D` | 共用 | 攔截 |
| Find | `Ctrl+F` | 共用 | 攔截 |
| Find and Replace | `Ctrl+Alt+F` | 共用 | 攔截 |
| Find Next | `F3` | 共用 | 攔截 |
| Find Next Marker | `Ctrl+Shift+F3` | 共用 | 攔截 |
| Find Previous | `Shift+F3` | 共用 | 攔截 |
| Finish | `End` | 共用 |  |
| Measure Tool | `Ctrl+Shift+M` | 共用 | 攔截 |
| Paste | `Ctrl+V` | 共用 |  |
| Paste Special… | `Ctrl+Shift+V` | 共用 | 攔截 |
| Redo | `Ctrl+Y` | 共用 |  |
| Search | `Ctrl+G` | 共用 | 攔截 |
| Select All | `Ctrl+A` | 共用 |  |
| Undo | `Ctrl+Z` | 共用 |  |
| Unselect All | `Ctrl+Shift+A` | 共用 | 攔截 |
| List Hotkeys… | `Ctrl+F1` | 共用 | 攔截 |
| Preferences… | `Ctrl+,` | 共用 | 攔截 |

（原理圖與 PCB 手冊的「Common」表完全相同，只列一次。）
