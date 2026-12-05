# KiCad 10 預設快捷鍵（對照基準）

> 由 `docs/KICAD10_PARITY.md` §3 引用。資料取自 KiCad 10.0 官方手冊的「Actions reference」章節（<https://docs.kicad.org/10.0/en/eeschema/eeschema.html>、<https://docs.kicad.org/10.0/en/pcbnew/pcbnew.html>；手冊以 GPLv3+／CC-BY 3.0+ 雙授權），2026-12-04 擷取。只列**有預設快捷鍵**的動作；全部動作（原理圖 382、PCB 536 個，含沒有預設鍵的）以同一章節為準。
>
> - 鍵名照 KiCad 寫法：`Back`＝Backspace、`Ins`＝Insert、`Return`＝Enter、`` ` ``＝反引號。macOS 上 `Ctrl` 對應 `Cmd`（與 KiCad 相同）。
> - 「範圍」是本文件依動作名稱的歸類（手冊把模擬器、符號編輯器、封裝編輯器的動作併在原理圖／PCB 章節裡）。同一個鍵在不同範圍可以有不同動作（例如 `R` 在原理圖是旋轉、在模擬器是執行模擬），比照 KiCad 依目前工具與焦點分派。
> - 「瀏覽器」：**保留**＝一般視窗模式下 Chromium／Firefox 不讓網頁攔截（關分頁、開新視窗等），必須走 §3.3 的替代方案；攔截＝瀏覽器有預設行為但網頁可以 `preventDefault()`。空白＝沒有已知衝突。Phase 12A 的實測結果（§5）：**攔截 ✓**＝在原理圖／符號編輯器中實測通過；**攔截 ✓鍵**＝該編輯器尚未遷移，只做了按鍵層的實測（送得到網頁、攔下後沒有副作用），該編輯器遷移時再做編輯器實測。
> - 「動作名稱」：這一列對應的 KiCad 動作（`user.hotkeys` 的名稱）。同一個鍵在同一範圍對到多個動作時依英文名稱指定。`common.Control.close` 不是 KiCad 的動作名稱（KiCad 的 Close 是 wx 標準選單項目），是 WebOS 為 Ctrl+W 取的固定鍵名稱，與 Quit 的 Ctrl+Q 一樣不寫進 `user.hotkeys`（D12A-28）。
> - 編輯器自己的動作會蓋掉同鍵的共用動作（與 KiCad 相同）：原理圖的 `H`、`Ctrl+L`、`Alt+3`，符號編輯器的 `Ctrl+N`、`Ctrl+Shift+S`。`End` 同時是 Double-click 與 Finish，KiCad 依目前工具決定。
> - 本表是**預設值**。使用者可在原理圖或符號編輯器的 Preferences → Preferences…（`Ctrl+,`）→ Hotkeys 修改，或以 Import Hotkeys... 匯入自己在 KiCad 的 `user.hotkeys`；`Ctrl+F1` 列出目前的快捷鍵（D12A-35）。
> - 驗收（PARITY §3）：本表每一列都要綁到同名動作，且有自動化測試逐列比對；新版 KiCad 10.0.x 手冊有差異時，更新本表並記入 `DECISIONS.md`。


## 1. 原理圖編輯器（含符號編輯器、模擬器）

| 動作（KiCad 英文名稱） | 預設鍵 | 範圍 | 瀏覽器 | 動作名稱 |
|---|---|---|---|---|
| Clear Net Highlighting | `~` | 原理圖 |  | `eeschema.EditorControl.clearHighlight` |
| Edit Library Symbol… | `Ctrl+Shift+E` | 原理圖 | 攔截 ✓ | `eeschema.EditorControl.editLibSymbolWithSymbolEditor` |
| Edit with Symbol Editor | `Ctrl+E` | 原理圖 | 攔截 ✓ | `eeschema.EditorControl.editWithSymbolEditor` |
| Highlight Net | `` ` `` | 原理圖 |  | `eeschema.EditorControl.highlightNet` |
| Import Graphics… | `Ctrl+Shift+F` | 原理圖 | 攔截 ✓ | `eeschema.EditorControl.importGraphics` |
| Line Mode for Wires and Buses | `Shift+Space` | 原理圖 |  | `eeschema.EditorControl.lineModeNext` |
| Next Net Item | `Tab` | 原理圖 | 攔截 ✓ | `eeschema.EditorControl.nextNetItem` |
| Previous Net Item | `Shift+Tab` | 原理圖 | 攔截 ✓ | `eeschema.EditorControl.previousNetItem` |
| Hierarchy Navigator | `Ctrl+H` | 原理圖 | 攔截 ✓ | `eeschema.EditorTool.showHierarchy` |
| Draw Hierarchical Sheets | `S` | 原理圖 |  | `eeschema.InteractiveDrawing.drawSheet` |
| Place Wire to Bus Entries | `Z` | 原理圖 |  | `eeschema.InteractiveDrawing.placeBusWireEntry` |
| Place Design Block | `Shift+B` | 原理圖 |  | `eeschema.InteractiveDrawing.placeDesignBlock` |
| Place Global Labels | `Ctrl+L` | 原理圖 | 攔截 ✓ | `eeschema.InteractiveDrawing.placeGlobalLabel` |
| Place Hierarchical Labels | `H` | 原理圖 |  | `eeschema.InteractiveDrawing.placeHierarchicalLabel` |
| Place Junctions | `J` | 原理圖 |  | `eeschema.InteractiveDrawing.placeJunction` |
| Place Net Labels | `L` | 原理圖 |  | `eeschema.InteractiveDrawing.placeLabel` |
| Place No Connect Flags | `Q` | 原理圖 |  | `eeschema.InteractiveDrawing.placeNoConnect` |
| Place Power Symbols | `P` | 原理圖 |  | `eeschema.InteractiveDrawing.placePowerSymbol` |
| Draw Text | `T` | 原理圖 |  | `eeschema.InteractiveDrawing.placeSchematicText` |
| Place Symbols | `A` | 原理圖 |  | `eeschema.InteractiveDrawing.placeSymbol` |
| Draw Buses | `B` | 原理圖 |  | `eeschema.InteractiveDrawingLineWireBus.drawBuses` |
| Draw Lines | `I` | 原理圖 |  | `eeschema.InteractiveDrawingLineWireBus.drawLines` |
| Draw Wires | `W` | 原理圖 |  | `eeschema.InteractiveDrawingLineWireBus.drawWires` |
| Switch Segment Posture | `/` | 原理圖 |  | `eeschema.InteractiveDrawingLineWireBus.switchPosture` |
| Undo Last Segment | `Back` | 原理圖 | 攔截 ✓ | `eeschema.InteractiveDrawingLineWireBus.undoLastSegment` |
| Unfold from Bus | `C` | 原理圖 |  | `eeschema.InteractiveDrawingLineWireBus.unfoldBus` |
| Autoplace Fields | `O` | 原理圖 |  | `eeschema.InteractiveEdit.autoplaceFields` |
| Edit Footprint… | `F` | 原理圖 |  | `eeschema.InteractiveEdit.editFootprint` |
| Edit Reference Designator… | `U` | 原理圖 |  | `eeschema.InteractiveEdit.editReference` |
| Edit Value… | `V` | 原理圖 |  | `eeschema.InteractiveEdit.editValue` |
| Mirror Horizontally | `X` | 原理圖 |  | `eeschema.InteractiveEdit.mirrorH` |
| Mirror Vertically | `Y` | 原理圖 |  | `eeschema.InteractiveEdit.mirrorV` |
| Properties… | `E` | 原理圖 |  | `eeschema.InteractiveEdit.properties` |
| Repeat Last Item | `Ins` | 原理圖 |  | `eeschema.InteractiveEdit.repeatDrawItem` |
| Rotate Counterclockwise | `R` | 原理圖 |  | `eeschema.InteractiveEdit.rotateCCW` |
| Rotate Clockwise | `Shift+R` | 原理圖 |  | `eeschema.InteractiveEdit.rotateCW` |
| Swap | `Alt+S` | 原理圖 |  | `eeschema.InteractiveEdit.swap` |
| Drag | `G` | 原理圖 |  | `eeschema.InteractiveMove.drag` |
| Move | `M` | 原理圖 |  | `eeschema.InteractiveMove.move` |
| Select/Expand Connection | `Ctrl+4` | 原理圖 |  | `eeschema.InteractiveSelection.SelectConnection` |
| Select Node | `Alt+3` | 原理圖 |  | `eeschema.InteractiveSelection.SelectNode` |
| Navigate Back | `Alt+Left` | 原理圖 | 攔截 ✓ | `eeschema.NavigateTool.back` |
| Navigate Forward | `Alt+Right` | 原理圖 | 攔截 ✓ | `eeschema.NavigateTool.forward` |
| Leave Sheet | `Alt+Back` | 原理圖 | 攔截 ✓ | `eeschema.NavigateTool.leaveSheet` |
| Next Sheet | `PgDn` | 原理圖 | 攔截 ✓ | `eeschema.NavigateTool.next` |
| Previous Sheet | `PgUp` | 原理圖 | 攔截 ✓ | `eeschema.NavigateTool.previous` |
| Navigate Up | `Alt+Up` | 原理圖 |  | `eeschema.NavigateTool.up` |
| New Analysis Tab… | `Ctrl+N` | 模擬器 | **保留** | `eeschema.Simulation.newAnalysisTab` |
| Open Workbook… | `Ctrl+O` | 模擬器 | 攔截 ✓鍵 | `eeschema.Simulation.openWorkbook` |
| Probe Schematic… | `Shift+P` | 模擬器 |  | `eeschema.Simulation.probe` |
| Run Simulation | `R` | 模擬器 |  | `eeschema.Simulation.runSimulation` |
| Save Workbook | `Ctrl+S` | 模擬器 | 攔截 ✓鍵 | `eeschema.Simulation.saveWorkbook` |
| Save Workbook As… | `Ctrl+Shift+S` | 模擬器 | 攔截 ✓鍵 | `eeschema.Simulation.saveWorkbookAs` |
| Add Tuned Value… | `Shift+T` | 模擬器 |  | `eeschema.Simulation.tune` |
| Draw Pins | `P` | 符號編輯器 |  | `eeschema.SymbolDrawing.placeSymbolPin` |
| New Symbol… | `Ctrl+N` | 符號編輯器 | **保留** | `eeschema.SymbolLibraryControl.newSymbol` |
| Save Library As… | `Ctrl+Shift+S` | 符號編輯器 | 攔截 ✓ | `eeschema.SymbolLibraryControl.saveLibraryAs` |

## 2. PCB 編輯器（含封裝編輯器）

| 動作（KiCad 英文名稱） | 預設鍵 | 範圍 | 瀏覽器 | 動作名稱 |
|---|---|---|---|---|
| Create Array… | `Ctrl+T` | PCB | **保留** | `pcbnew.Array.createArray` |
| Switch Track to Next Layer | `Ctrl++` | PCB | 攔截 ✓鍵 | `pcbnew.Control.changeTrackLayerNext` |
| Switch Track to Previous Layer | `Ctrl+-` | PCB | 攔截 ✓鍵 | `pcbnew.Control.changeTrackLayerPrev` |
| Decrease Layer Opacity | `{` | PCB |  | `pcbnew.Control.layerAlphaDec` |
| Increase Layer Opacity | `}` | PCB |  | `pcbnew.Control.layerAlphaInc` |
| Switch to Copper (B.Cu) Layer | `PgDn` | PCB | 攔截 ✓鍵 | `pcbnew.Control.layerBottom` |
| Switch to Next Layer | `+` | PCB |  | `pcbnew.Control.layerNext` |
| Cycle Layer Pair Presets | `Shift+V` | PCB |  | `pcbnew.Control.layerPairPresetCycle` |
| Switch to Previous Layer | `-` | PCB |  | `pcbnew.Control.layerPrev` |
| Toggle Layer | `V` | PCB |  | `pcbnew.Control.layerToggle` |
| Switch to Component (F.Cu) layer | `PgUp` | PCB | 攔截 ✓鍵 | `pcbnew.Control.layerTop` |
| Sketch Tracks | `K` | PCB |  | `pcbnew.Control.trackDisplayMode` |
| Open in Footprint Editor | `Ctrl+E` | PCB | 攔截 ✓鍵 | `pcbnew.EditorControl.EditFpInFpEditor` |
| Edit Library Footprint… | `Ctrl+Shift+E` | PCB | 攔截 ✓鍵 | `pcbnew.EditorControl.EditLibFpInFpEditor` |
| Clear Net Highlighting | `~` | PCB |  | `pcbnew.EditorControl.clearHighlight` |
| Highlight Net | `` ` `` | PCB |  | `pcbnew.EditorControl.highlightNet` |
| Line Modes | `Shift+Space` | PCB |  | `pcbnew.EditorControl.lineModeNext` |
| Place Footprints | `A` | PCB |  | `pcbnew.EditorControl.placeFootprint` |
| Toggle Lock | `L` | PCB |  | `pcbnew.EditorControl.toggleLock` |
| Toggle Net Highlight | `Alt+`` | PCB |  | `pcbnew.EditorControl.toggleNetHighlight` |
| Switch Track Width to Previous | `Shift+W` | PCB |  | `pcbnew.EditorControl.trackWidthDec` |
| Switch Track Width to Next | `W` | PCB |  | `pcbnew.EditorControl.trackWidthInc` |
| Decrease Via Size | `\` | PCB |  | `pcbnew.EditorControl.viaSizeDec` |
| Increase Via Size | `'` | PCB |  | `pcbnew.EditorControl.viaSizeInc` |
| Draw Arcs | `Ctrl+Shift+A` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveDrawing.arc` |
| Switch Arc Posture | `/` | PCB |  | `pcbnew.InteractiveDrawing.arcPosture` |
| Draw Bezier Curve | `Ctrl+Shift+B` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveDrawing.bezier` |
| Draw Circles | `Ctrl+Shift+C` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveDrawing.circle` |
| Decrease Line Width | `Ctrl+-` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveDrawing.decWidth` |
| Delete Last Point | `Back` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveDrawing.deleteLastPoint` |
| Draw Polygons | `Ctrl+Shift+P` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveDrawing.graphicPolygon` |
| Increase Line Width | `Ctrl++` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveDrawing.incWidth` |
| Draw Lines | `Ctrl+Shift+L` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveDrawing.line` |
| Draw Orthogonal Dimensions | `Ctrl+Shift+H` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveDrawing.orthogonalDimension` |
| Place Design Block | `Shift+B` | PCB |  | `pcbnew.InteractiveDrawing.placeDesignBlock` |
| Import Graphics… | `Ctrl+Shift+F` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveDrawing.placeImportedGraphics` |
| Draw Rule Areas | `Ctrl+Shift+K` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveDrawing.ruleArea` |
| Place the Footprint Anchor | `Ctrl+Shift+N` | 封裝編輯器 | **保留** | `pcbnew.InteractiveDrawing.setAnchor` |
| Add a Similar Zone | `Ctrl+Shift+.` | PCB |  | `pcbnew.InteractiveDrawing.similarZone` |
| Draw Text | `Ctrl+Shift+T` | PCB | **保留** | `pcbnew.InteractiveDrawing.text` |
| Place Vias | `Ctrl+Shift+X` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveDrawing.via` |
| Draw Filled Zones | `Ctrl+Shift+Z` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveDrawing.zone` |
| Add a Zone Cutout | `Shift+C` | PCB |  | `pcbnew.InteractiveDrawing.zoneCutout` |
| Get and Move Footprint | `T` | PCB |  | `pcbnew.InteractiveEdit.FindMove` |
| Delete Full Track | `Shift+Del` | PCB |  | `pcbnew.InteractiveEdit.deleteFull` |
| Duplicate and Increment | `Ctrl+Shift+D` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveEdit.duplicateIncrementPads` |
| Change Side / Flip | `F` | PCB |  | `pcbnew.InteractiveEdit.flip` |
| Move Exactly… | `Shift+M` | PCB |  | `pcbnew.InteractiveEdit.moveExact` |
| Pack and Move Footprints | `P` | PCB |  | `pcbnew.InteractiveEdit.packAndMoveFootprints` |
| Properties… | `E` | PCB |  | `pcbnew.InteractiveEdit.properties` |
| Rotate Counterclockwise | `R` | PCB |  | `pcbnew.InteractiveEdit.rotateCcw` |
| Rotate Clockwise | `Shift+R` | PCB |  | `pcbnew.InteractiveEdit.rotateCw` |
| Skip | `Tab` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveEdit.skip` |
| Swap | `Alt+S` | PCB |  | `pcbnew.InteractiveEdit.swap` |
| Move | `M` | PCB |  | `pcbnew.InteractiveMove.move` |
| Move Individually | `Ctrl+M` | PCB |  | `pcbnew.InteractiveMove.moveIndividually` |
| Attempt Finish | `F` | PCB |  | `pcbnew.InteractiveRouter.AttemptFinish` |
| Attempt Finish Selected (Autoroute) | `Shift+F` | PCB |  | `pcbnew.InteractiveRouter.Autoroute` |
| Route From Other End | `Ctrl+E` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveRouter.ContinueFromEnd` |
| Custom Track/Via Size… | `Q` | PCB |  | `pcbnew.InteractiveRouter.CustomTrackViaSize` |
| Route Differential Pair | `6` | PCB |  | `pcbnew.InteractiveRouter.DiffPair` |
| Drag 45 Degree Mode | `D` | PCB |  | `pcbnew.InteractiveRouter.Drag45Degree` |
| Drag Free Angle | `G` | PCB |  | `pcbnew.InteractiveRouter.DragFreeAngle` |
| Place Blind/Buried Via | `Alt+Shift+V` | PCB |  | `pcbnew.InteractiveRouter.PlaceBlindVia` |
| Place Microvia | `Ctrl+V` | PCB |  | `pcbnew.InteractiveRouter.PlaceMicroVia` |
| Place Through Via | `V` | PCB |  | `pcbnew.InteractiveRouter.PlaceVia` |
| Route Selected | `Shift+X` | PCB |  | `pcbnew.InteractiveRouter.RouteSelected` |
| Route Selected From Other End | `Shift+E` | PCB |  | `pcbnew.InteractiveRouter.RouteSelectedFromEnd` |
| Select Layer and Place Blind/Buried Via… | `Alt+<` | PCB |  | `pcbnew.InteractiveRouter.SelLayerAndPlaceBlindVia` |
| Select Layer and Place Through Via… | `<` | PCB |  | `pcbnew.InteractiveRouter.SelLayerAndPlaceVia` |
| Interactive Router Settings… | `Ctrl+<` | PCB |  | `pcbnew.InteractiveRouter.SettingsDialog` |
| Route Single Track | `X` | PCB |  | `pcbnew.InteractiveRouter.SingleTrack` |
| Switch Track Posture | `/` | PCB |  | `pcbnew.InteractiveRouter.SwitchPosture` |
| Track Corner Mode 45 | `Ctrl+W` | PCB | **保留** | `pcbnew.InteractiveRouter.SwitchRounding45` |
| Track Corner Mode 90 | `Ctrl+Alt+W` | PCB |  | `pcbnew.InteractiveRouter.SwitchRounding90` |
| Track Corner Mode Arc 45 | `Ctrl+Shift+W` | PCB | **保留** | `pcbnew.InteractiveRouter.SwitchRoundingArc45` |
| Track Corner Mode Arc 90 | `Alt+W` | PCB |  | `pcbnew.InteractiveRouter.SwitchRoundingArc90` |
| Track Corner Mode Switch | `Ctrl+/` | PCB |  | `pcbnew.InteractiveRouter.SwitchRoundingToNext` |
| Undo Last Segment | `Back` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveRouter.UndoLastSegment` |
| Grab Nearest Unconnected Footprints | `Shift+O` | PCB |  | `pcbnew.InteractiveSelection.GrabUnconnected` |
| Select/Expand Connection | `U` | PCB |  | `pcbnew.InteractiveSelection.SelectConnection` |
| Select All Unconnected Footprints | `O` | PCB |  | `pcbnew.InteractiveSelection.SelectUnconnected` |
| Unroute Segment | `Back` | PCB | 攔截 ✓鍵 | `pcbnew.InteractiveSelection.unrouteSegment` |
| Tune Length of a Differential Pair | `8` | PCB |  | `pcbnew.LengthTuner.TuneDiffPair` |
| Tune Skew of a Differential Pair | `9` | PCB |  | `pcbnew.LengthTuner.TuneDiffPairSkew` |
| Tune Length of a Single Track | `7` | PCB |  | `pcbnew.LengthTuner.TuneSingleTrack` |
| New Footprint | `Ctrl+N` | 封裝編輯器 | **保留** | `pcbnew.ModuleEditor.newFootprint` |
| Edit Pad as Graphic Shapes | `Ctrl+E` | 封裝編輯器 | 攔截 ✓鍵 | `pcbnew.PadTool.explodePad` |
| Finish Pad Edit | `Ctrl+E` | 封裝編輯器 | 攔截 ✓鍵 | `pcbnew.PadTool.recombinePad` |
| Create Corner | `Ins` | PCB |  | `pcbnew.PointEditor.addCorner` |
| Position Relative To… | `Shift+P` | PCB |  | `pcbnew.PositionRelative.positionRelative` |
| Edit Table… | `Ctrl+E` | PCB | 攔截 ✓鍵 | `pcbnew.TableEditor.editTable` |
| Fill All Zones | `B` | PCB |  | `pcbnew.ZoneFiller.zoneFillAll` |
| Unfill All Zones | `Ctrl+B` | PCB | 攔截 ✓鍵 | `pcbnew.ZoneFiller.zoneUnfillAll` |
| Decrease Amplitude | `4` | PCB（調校中） |  | `pcbnew.lengthTuner.AmplDecrease` |
| Increase Amplitude | `3` | PCB（調校中） |  | `pcbnew.lengthTuner.AmplIncrease` |
| Decrease Spacing | `2` | PCB（調校中） |  | `pcbnew.lengthTuner.SpacingDecrease` |
| Increase Spacing | `1` | PCB（調校中） |  | `pcbnew.lengthTuner.SpacingIncrease` |

## 3. 3D 檢視器

| 動作（KiCad 英文名稱） | 預設鍵 | 範圍 | 瀏覽器 | 動作名稱 |
|---|---|---|---|---|
| Show 3D Models marked DNP | `D` | 3D 檢視器 |  | `3DViewer.Control.attribute_dnp` |
| Show 3D Models not in POS File | `P` | 3D 檢視器 |  | `3DViewer.Control.attribute_not_in_posfile` |
| Show Unspecified 3D Models | `V` | 3D 檢視器 |  | `3DViewer.Control.attributesOther` |
| Show SMD 3D Models | `S` | 3D 檢視器 |  | `3DViewer.Control.attributesSMD` |
| Show Through Hole 3D Models | `T` | 3D 檢視器 |  | `3DViewer.Control.attributesTHT` |
| Flip Board | `F` | 3D 檢視器 |  | `3DViewer.Control.flipView` |
| Home View | `Home` | 3D 檢視器 |  | `3DViewer.Control.homeView` |
| Move Board Down | `Down` | 3D 檢視器 |  | `3DViewer.Control.moveDown` |
| Move Board Left | `Left` | 3D 檢視器 |  | `3DViewer.Control.moveLeft` |
| Move Board Right | `Right` | 3D 檢視器 |  | `3DViewer.Control.moveRight` |
| Move Board Up | `Up` | 3D 檢視器 |  | `3DViewer.Control.moveUp` |
| Set Pivot | `Space` | 3D 檢視器 | 攔截 ✓鍵 | `3DViewer.Control.pivotCenter` |
| Rotate Z Clockwise | `Shift+R` | 3D 檢視器 |  | `3DViewer.Control.rotateZclockwise` |
| Rotate Z Counterclockwise | `R` | 3D 檢視器 |  | `3DViewer.Control.rotateZcounterclockwise` |
| View Back | `Shift+Y` | 3D 檢視器 |  | `3DViewer.Control.viewBack` |
| View Bottom | `Shift+Z` | 3D 檢視器 |  | `3DViewer.Control.viewBottom` |
| View Front | `Y` | 3D 檢視器 |  | `3DViewer.Control.viewFront` |
| View Left | `Shift+X` | 3D 檢視器 |  | `3DViewer.Control.viewLeft` |
| View Right | `X` | 3D 檢視器 |  | `3DViewer.Control.viewRight` |
| View Top | `Z` | 3D 檢視器 |  | `3DViewer.Control.viewTop` |

## 4. 共用（所有編輯器）

| 動作（KiCad 英文名稱） | 預設鍵 | 範圍 | 瀏覽器 | 動作名稱 |
|---|---|---|---|---|
| Close | `Ctrl+W` | 共用 | **保留** | `common.Control.close` |
| Quit | `Ctrl+Q` | 共用 | **保留** | `common.Control.quit` |
| Click | `Return` | 共用 |  | `common.Control.cursorClick` |
| Double-click | `End` | 共用 |  | `common.Control.cursorDblClick` |
| Cursor Down | `Down` | 共用 |  | `common.Control.cursorDown` |
| Cursor Down Fast | `Ctrl+Down` | 共用 |  | `common.Control.cursorDownFast` |
| Cursor Left | `Left` | 共用 |  | `common.Control.cursorLeft` |
| Cursor Left Fast | `Ctrl+Left` | 共用 |  | `common.Control.cursorLeftFast` |
| Cursor Right | `Right` | 共用 |  | `common.Control.cursorRight` |
| Cursor Right Fast | `Ctrl+Right` | 共用 |  | `common.Control.cursorRightFast` |
| Cursor Up | `Up` | 共用 |  | `common.Control.cursorUp` |
| Cursor Up Fast | `Ctrl+Up` | 共用 |  | `common.Control.cursorUpFast` |
| Switch to Fast Grid 1 | `Alt+1` | 共用 |  | `common.Control.gridFast1` |
| Switch to Fast Grid 2 | `Alt+2` | 共用 |  | `common.Control.gridFast2` |
| Cycle Fast Grid | `Alt+4` | 共用 |  | `common.Control.gridFastCycle` |
| Switch to Next Grid | `N` | 共用 |  | `common.Control.gridNext` |
| Switch to Previous Grid | `Shift+N` | 共用 |  | `common.Control.gridPrev` |
| Inactive Layer View Mode (3-state) | `H` | 共用 |  | `common.Control.highContrastModeCycle` |
| Focus Library Tree Search Field | `Ctrl+L` | 共用 | 攔截 ✓ | `common.Control.libraryTreeSearch` |
| Toggle Snapping Between Active and All Layers | `Shift+S` | 共用 |  | `common.Control.magneticSnapToggle` |
| New… | `Ctrl+N` | 共用 | **保留** | `common.Control.new` |
| Open… | `Ctrl+O` | 共用 | 攔截 ✓ | `common.Control.open` |
| Pan Down | `Shift+Down` | 共用 |  | `common.Control.panDown` |
| Pan Left | `Shift+Left` | 共用 |  | `common.Control.panLeft` |
| Pan Right | `Shift+Right` | 共用 |  | `common.Control.panRight` |
| Pan Up | `Shift+Up` | 共用 |  | `common.Control.panUp` |
| Print… | `Ctrl+P` | 共用 | 攔截 ✓ | `common.Control.print` |
| Reset Local Coordinates | `Space` | 共用 | 攔截 ✓ | `common.Control.resetLocalCoords` |
| Save | `Ctrl+S` | 共用 | 攔截 ✓ | `common.Control.save` |
| Save As… | `Ctrl+Shift+S` | 共用 | 攔截 ✓ | `common.Control.saveAs` |
| 3D Viewer | `Alt+3` | 共用 |  | `common.Control.show3DViewer` |
| Show Datasheet | `D` | 共用 |  | `common.Control.showDatasheet` |
| Grid Overrides | `Ctrl+Shift+G` | 共用 | 攔截 ✓ | `common.Control.toggleGridOverrides` |
| Switch units | `Ctrl+U` | 共用 | 攔截 ✓ | `common.Control.toggleUnits` |
| Update PCB from Schematic… | `F8` | 共用 |  | `common.Control.updatePcbFromSchematic` |
| Center on Cursor | `F4` | 共用 |  | `common.Control.zoomCenter` |
| Zoom to All Objects | `Ctrl+Home` | 共用 | 攔截 ✓ | `common.Control.zoomFitObjects` |
| Zoom to Fit | `Home` | 共用 |  | `common.Control.zoomFitScreen` |
| Zoom In at Cursor | `F1` | 共用 | 攔截 ✓ | `common.Control.zoomIn` |
| Zoom Out at Cursor | `F2` | 共用 |  | `common.Control.zoomOut` |
| Refresh | `F5` | 共用 | 攔截 ✓ | `common.Control.zoomRedraw` |
| Zoom to Selection Area | `Ctrl+F5` | 共用 | 攔截 ✓ | `common.Control.zoomTool` |
| Copy | `Ctrl+C` | 共用 |  | `common.Interactive.copy` |
| Copy as Text | `Ctrl+Shift+C` | 共用 | 攔截 ✓ | `common.Interactive.copyAsText` |
| Cut | `Ctrl+X` | 共用 |  | `common.Interactive.cut` |
| Cycle Arc Editing Mode | `Ctrl+Space` | 共用 |  | `common.Interactive.cycleArcEditMode` |
| Delete | `Del` | 共用 |  | `common.Interactive.delete` |
| Duplicate | `Ctrl+D` | 共用 | 攔截 ✓ | `common.Interactive.duplicate` |
| Find | `Ctrl+F` | 共用 | 攔截 ✓ | `common.Interactive.find` |
| Find and Replace | `Ctrl+Alt+F` | 共用 | 攔截 ✓ | `common.Interactive.findAndReplace` |
| Find Next | `F3` | 共用 | 攔截 ✓ | `common.Interactive.findNext` |
| Find Next Marker | `Ctrl+Shift+F3` | 共用 | 攔截 ✓ | `common.Interactive.findNextMarker` |
| Find Previous | `Shift+F3` | 共用 | 攔截 ✓ | `common.Interactive.findPrevious` |
| Finish | `End` | 共用 |  | `common.Interactive.finish` |
| Measure Tool | `Ctrl+Shift+M` | 共用 | 攔截 ✓ | `common.Interactive.measureTool` |
| Paste | `Ctrl+V` | 共用 |  | `common.Interactive.paste` |
| Paste Special… | `Ctrl+Shift+V` | 共用 | 攔截 ✓ | `common.Interactive.pasteSpecial` |
| Redo | `Ctrl+Y` | 共用 |  | `common.Interactive.redo` |
| Search | `Ctrl+G` | 共用 | 攔截 ✓ | `common.Interactive.search` |
| Select All | `Ctrl+A` | 共用 |  | `common.Interactive.selectAll` |
| Undo | `Ctrl+Z` | 共用 |  | `common.Interactive.undo` |
| Unselect All | `Ctrl+Shift+A` | 共用 | 攔截 ✓ | `common.Interactive.unselectAll` |
| List Hotkeys… | `Ctrl+F1` | 共用 | 攔截 ✓ | `common.SuiteControl.listHotKeys` |
| Preferences… | `Ctrl+,` | 共用 | 攔截 ✓ | `common.SuiteControl.openPreferences` |

（原理圖與 PCB 手冊的「Common」表完全相同，只列一次。）

## 5. 瀏覽器實測（Phase 12A，PARITY §3.4）

`scripts/e2e/kicad-hotkeys.cjs`（Playwright；2026-12-04；Chromium 147.0.7727.15 headless shell、Firefox 148.0.2 headless，Linux，美式鍵盤配置）：

| 實測 | Chromium | Firefox | 內容 |
|---|---|---|---|
| 編輯器（原理圖 38 列、符號編輯器 26 列） | 64／64 | 64／64 | 在桌面開啟編輯器，按下該編輯器範圍內每個「攔截」鍵：按鍵送到 App、被 `preventDefault()`、觸發該列的動作（或在這個編輯器中蓋掉它的同鍵列，見檔頭）；桌面與 App 都沒有重新載入或換頁、沒有捲動、沒有新分頁或 `alert` 類對話框、焦點留在 App。未實作的動作同樣被攔下並顯示「尚未支援」。 |
| 按鍵（全部 48 個不同的「攔截」鍵） | 48／48 | 48／48 | 空白頁（可捲動、有可聚焦的連結）對每個鍵 `preventDefault()`：按鍵送得到網頁，之後沒有上述副作用。 |

對照組（不呼叫 `preventDefault()`）：`Space`／`PgDn` 會捲動、`Tab` 會移動焦點，實測工具都偵測得到。

`kicad-hotkeys.cjs` 的限制：headless 瀏覽器與 Playwright 注入的按鍵不會經過瀏覽器介面層的快捷鍵（對照組中 `F5` 不會重新整理、`Ctrl+P` 不會開列印、`Alt+←` 不會上一頁），所以另以真實按鍵實測（下一節）。

### 5.1 真實按鍵與 EDA 全螢幕

`scripts/e2e/kicad-realkeys.cjs`（2026-12-04；有視窗的 Chromium 147.0.7727.15 與 Firefox 148.0.2，Xvfb＋openbox，按鍵以 `xdotool` 經 X 伺服器的 XTEST 送出，與使用者實際按鍵走同一條路；D12A-34）：

| 實測 | Chromium | Firefox | 內容 |
|---|---|---|---|
| 一般視窗：原理圖編輯器的「攔截」鍵＋保留鍵的替代鍵 | 39／39 | 39／39 | 原理圖與共用範圍的 38 個「攔截」鍵（含 `F5`、`Ctrl+P`、`Ctrl+F`、`Ctrl+L`、`Alt+←`、`Ctrl+O`、`Ctrl+S`、`F1`、`F3`、`Ctrl+,`）都觸發該 KiCad 動作、被 `preventDefault()`；沒有重新載入、沒有回上一頁（分頁有真正的上一頁可去）、焦點沒有跑到網址列、沒有新分頁；`Ctrl+Alt+N`（New 的替代鍵）觸發 New。 |
| 對照組 | 2／2 | 2／2 | 在不攔截按鍵的空白分頁，同樣的 `Alt+←` 真的回上一頁、`F5` 真的重新載入——證明上面的按鍵確實經過瀏覽器的快捷鍵處理，是被 App 攔下的。 |
| EDA 全螢幕（標題列 ⛶） | 5／5 | 3／3 | Chromium（Keyboard Lock）：進入全螢幕；`Ctrl+N` 觸發 New、沒有開新視窗；短按 `Esc` 是 KiCad 的取消、不離開全螢幕；`F5` 照常攔下；`Ctrl+W` 關掉 WebOS 的原理圖視窗（不是瀏覽器分頁）、離開全螢幕、焦點回到桌面。Firefox（沒有 Keyboard Lock）：進入全螢幕；`Ctrl+Alt+N` 照常可用；短按 `Esc` 離開全螢幕（瀏覽器的規則，按鍵不會送到 App）。 |

保留鍵的結論：Chromium 進入 EDA 全螢幕後與 KiCad 完全相同；一般視窗與 Firefox 使用替代鍵（選單與工具列提示會顯示，例如 `Ctrl+W / Ctrl+Alt+W`；全螢幕鎖定時只顯示 `Ctrl+W`）。
