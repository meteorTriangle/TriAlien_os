// PCB 編輯器選單（kicad10/pcb-editor.md）的項目 → KiCad 10 動作名稱（kicad10/default.hotkeys）。
import dblockBlockSelMd from './kicad10/dialogs/pcb-editor/dblock-block-sel.md?raw';
import dblockBlockMd from './kicad10/dialogs/pcb-editor/dblock-block.md?raw';
import dblockLibrarySelMd from './kicad10/dialogs/pcb-editor/dblock-library-sel.md?raw';
import dblockLibraryMd from './kicad10/dialogs/pcb-editor/dblock-library.md?raw';
import pcbnewMenuMd from './kicad10/pcb-editor.md?raw';
import pcbnewToolbars from './kicad10/toolbars/pcbnew-toolbars.json?raw';
import { registerMenuLabels } from './labels';
import { parseMenuMarkdown } from './menu-data';
import { parseToolbars, toolbarActions } from './toolbar-data';

export const PCBNEW_MENUS = parseMenuMarkdown(pcbnewMenuMd);

/**
 * Design Blocks 面板的右鍵選單（15-H3b，rec-pcb41／42）：函式庫列（板上有選取時多 Save Selection as Design Block...）、區塊列。
 * Pin／Unpin Library 依釘選狀態換一項（App 處理）；Recently Used 列用函式庫的選單。
 */
export const PCB_DBLOCK_MENUS = { library: parseMenuMarkdown(dblockLibraryMd), librarySel: parseMenuMarkdown(dblockLibrarySelMd), block: parseMenuMarkdown(dblockBlockMd), blockSel: parseMenuMarkdown(dblockBlockSelMd) };

export const PCB_DBLOCK_ACTIONS: Readonly<Record<string, string>> = {
  'Place Design Block': 'pcbnew.InteractiveDrawing.placeDesignBlock',
  Properties: 'pcbnew.PcbDesignBlockControl.editDesignBlockProperties',
  'Save Board as Design Block': 'pcbnew.PcbDesignBlockControl.saveBoardAsDesignBlock',
  'Save Selection as Design Block': 'pcbnew.PcbDesignBlockControl.saveSelectionAsDesignBlock',
  'Update Design Block from Board': 'pcbnew.PcbDesignBlockControl.updateDesignBlockFromBoard',
  'Update Design Block from Selection': 'pcbnew.PcbDesignBlockControl.updateDesignBlockFromSelection',
  'Delete Design Block': 'pcbnew.PcbDesignBlockControl.deleteDesignBlock',
};

/**
 * KiCad 10 PCB 編輯器的預設工具列（`rec-pcb2.sh` 讓 KiCad 寫出的 JSON）：TOP_MAIN 41 項、TOP_AUX 13 項（線寬、過孔、
 * 作用層、格點、縮放下拉與 Override locks）、LEFT 23 項、RIGHT 27 項。
 */
export const PCBNEW_TOOLBARS = parseToolbars(pcbnewToolbars);

/**
 * 選單路徑 → 動作。由 `actions.tsv`（KiCad 的 Hotkeys 清單：動作名稱與顯示名稱）依選單文字對出，
 * 同名的兩項（Edit/Grid Origin 是對話框、Place/Grid Origin 是互動工具；View/Panels/Properties 是面板）
 * 與 File › Import／Export 的十項（選單文字少了 Import／Export 字頭）是手動指定。
 */
export const PCBNEW_MENU_ACTIONS: Readonly<Record<string, string>> = {
  'File/New': 'common.Control.new',
  'File/Open': 'common.Control.open',
  'File/Append Board': 'pcbnew.EditorControl.appendBoard',
  'File/Save': 'common.Control.save',
  'File/Save As': 'common.Control.saveAs',
  'File/Revert': 'common.Control.revert',
  'File/Rescue': 'pcbnew.EditorControl.rescueAutosave',
  'File/Import/Netlist': 'pcbnew.EditorControl.importNetlist',
  'File/Import/Specctra Session': 'pcbnew.EditorControl.importSpecctraSession',
  'File/Import/Graphics': 'pcbnew.InteractiveDrawing.placeImportedGraphics',
  'File/Import/Import Non-KiCad Board File': 'pcbnew.EditorControl.openNonKicadBoard',
  'File/Export/Specctra DSN': 'pcbnew.EditorControl.exportSpecctraDSN',
  'File/Export/GenCAD': 'pcbnew.EditorControl.exportGenCAD',
  'File/Export/VRML': 'pcbnew.EditorControl.exportVRML',
  'File/Export/IDFv3': 'pcbnew.EditorControl.exportIDF',
  'File/Export/STEP/GLB/BREP/XAO/PLY/STL': 'pcbnew.EditorControl.exportSTEP',
  'File/Export/Footprint Association (.cmp) File': 'pcbnew.EditorControl.exportFootprintAssociations',
  'File/Export/Hyperlynx': 'pcbnew.EditorControl.exportHyperlynx',
  'File/Export/Footprints': 'pcbnew.EditorControl.exportFootprints',
  'File/Fabrication Outputs/Gerbers (.gbr)': 'pcbnew.EditorControl.generateGerbers',
  'File/Fabrication Outputs/Drill Files (.drl)': 'pcbnew.EditorControl.generateDrillFiles',
  'File/Fabrication Outputs/IPC-2581 File (.xml)': 'pcbnew.EditorControl.generateIPC2581File',
  'File/Fabrication Outputs/ODB++ Output File': 'pcbnew.EditorControl.generateODBPPFile',
  'File/Fabrication Outputs/Component Placement (.pos, .gbr)': 'pcbnew.EditorControl.generatePosFile',
  'File/Fabrication Outputs/Footprint Report (.rpt)': 'pcbnew.EditorControl.generateReportFile',
  'File/Fabrication Outputs/IPC-D-356 Netlist File': 'pcbnew.EditorControl.generateD356File',
  'File/Fabrication Outputs/Bill of Materials': 'pcbnew.EditorControl.generateBOM',
  'File/Board Setup': 'pcbnew.EditorControl.boardSetup',
  'File/Page Settings': 'common.Control.pageSettings',
  'File/Print': 'common.Control.print',
  'File/Plot': 'common.Control.plot',
  'File/Quit': 'common.Control.quit',

  'Edit/Undo': 'common.Interactive.undo',
  'Edit/Redo': 'common.Interactive.redo',
  'Edit/Cut': 'common.Interactive.cut',
  'Edit/Copy': 'common.Interactive.copy',
  'Edit/Paste': 'common.Interactive.paste',
  'Edit/Paste Special': 'common.Interactive.pasteSpecial',
  'Edit/Delete': 'common.Interactive.delete',
  'Edit/Select/Select All': 'common.Interactive.selectAll',
  'Edit/Select/Unselect All': 'common.Interactive.unselectAll',
  'Edit/Find': 'common.Interactive.find',
  'Edit/Edit Track & Via Properties': 'pcbnew.GlobalEdit.editTracksAndVias',
  'Edit/Edit Text & Graphics Properties': 'pcbnew.GlobalEdit.editTextAndGraphics',
  'Edit/Edit Teardrops': 'pcbnew.GlobalEdit.editTeardrops',
  'Edit/Change Footprints': 'pcbnew.GlobalEdit.changeFootprints',
  'Edit/Swap Layers': 'pcbnew.GlobalEdit.swapLayers',
  'Edit/Grid Origin': 'common.Control.editGridOrigin',
  'Edit/Fill All Zones': 'pcbnew.ZoneFiller.zoneFillAll',
  'Edit/Unfill All Zones': 'pcbnew.ZoneFiller.zoneUnfillAll',
  'Edit/Update All Tuning Patterns': 'pcbnew.Generator.regenerateAllTuning',
  'Edit/Interactive Delete Tool': 'common.Interactive.deleteTool',
  'Edit/Global Deletions': 'pcbnew.GlobalEdit.globalDeletions',

  'View/Panels/Properties': 'common.Control.showProperties',
  'View/Panels/Search': 'common.Interactive.search',
  'View/Panels/Appearance': 'pcbnew.Control.showLayersManager',
  'View/Panels/Net Inspector': 'pcbnew.Control.showNetInspector',
  'View/Panels/Design Blocks': 'pcbnew.PcbDesignBlockControl.showDesignBlockPanel',
  'View/Footprint Library Browser': 'common.Control.showFootprintBrowser',
  'View/3D Viewer': 'common.Control.show3DViewer',
  'View/Zoom In': 'common.Control.zoomInCenter',
  'View/Zoom Out': 'common.Control.zoomOutCenter',
  'View/Zoom to Fit': 'common.Control.zoomFitScreen',
  'View/Zoom to All Objects': 'common.Control.zoomFitObjects',
  'View/Zoom to Selected Objects': 'common.Control.zoomFitSelection',
  'View/Zoom to Selection Area': 'common.Control.zoomTool',
  'View/Refresh': 'common.Control.zoomRedraw',
  'View/Drawing Mode/Draw Zone Fills': 'pcbnew.Control.zoneDisplayEnable',
  'View/Drawing Mode/Draw Zone Outlines': 'pcbnew.Control.zoneDisplayDisable',
  'View/Drawing Mode/Sketch Pads': 'pcbnew.Control.padDisplayMode',
  'View/Drawing Mode/Sketch Vias': 'pcbnew.Control.viaDisplayMode',
  'View/Drawing Mode/Sketch Tracks': 'pcbnew.Control.trackDisplayMode',
  'View/Drawing Mode/Sketch Graphic Items': 'pcbnew.Control.graphicOutlines',
  'View/Drawing Mode/Sketch Text Items': 'pcbnew.Control.textOutlines',
  'View/Contrast Mode/Inactive Layer View Mode': 'common.Control.highContrastMode',
  'View/Contrast Mode/Decrease Layer Opacity': 'pcbnew.Control.layerAlphaDec',
  'View/Contrast Mode/Increase Layer Opacity': 'pcbnew.Control.layerAlphaInc',
  'View/Flip Board View': 'pcbnew.Control.flipBoard',

  'Place/Place Footprints': 'pcbnew.EditorControl.placeFootprint',
  'Place/Place Vias': 'pcbnew.InteractiveDrawing.via',
  'Place/Draw Filled Zones': 'pcbnew.InteractiveDrawing.zone',
  'Place/Draw Rule Areas': 'pcbnew.InteractiveDrawing.ruleArea',
  'Place/Draw Microwave Shapes/Draw Microwave Lines': 'pcbnew.MicrowaveTool.createLine',
  'Place/Draw Microwave Shapes/Draw Microwave Gaps': 'pcbnew.MicrowaveTool.createGap',
  'Place/Draw Microwave Shapes/Draw Microwave Stubs': 'pcbnew.MicrowaveTool.createStub',
  'Place/Draw Microwave Shapes/Draw Microwave Arc Stubs': 'pcbnew.MicrowaveTool.createStubArc',
  'Place/Draw Microwave Shapes/Draw Microwave Polygonal Shapes': 'pcbnew.MicrowaveTool.createFunctionShape',
  'Place/Draw Lines': 'pcbnew.InteractiveDrawing.line',
  'Place/Draw Arcs': 'pcbnew.InteractiveDrawing.arc',
  'Place/Draw Rectangles': 'pcbnew.InteractiveDrawing.rectangle',
  'Place/Draw Circles': 'pcbnew.InteractiveDrawing.circle',
  'Place/Draw Polygons': 'pcbnew.InteractiveDrawing.graphicPolygon',
  'Place/Draw Bezier Curve': 'pcbnew.InteractiveDrawing.bezier',
  'Place/Place Reference Images': 'pcbnew.InteractiveDrawing.placeReferenceImage',
  'Place/Draw Text': 'pcbnew.InteractiveDrawing.text',
  'Place/Draw Text Boxes': 'pcbnew.InteractiveDrawing.textbox',
  'Place/Draw Tables': 'pcbnew.InteractiveDrawing.drawTable',
  'Place/Place Point': 'pcbnew.InteractiveDrawing.placePoint',
  'Place/Add Barcode': 'pcbnew.InteractiveDrawing.barcode',
  'Place/Draw Dimensions/Draw Orthogonal Dimensions': 'pcbnew.InteractiveDrawing.orthogonalDimension',
  'Place/Draw Dimensions/Draw Aligned Dimensions': 'pcbnew.InteractiveDrawing.alignedDimension',
  'Place/Draw Dimensions/Draw Center Dimensions': 'pcbnew.InteractiveDrawing.centerDimension',
  'Place/Draw Dimensions/Draw Radial Dimensions': 'pcbnew.InteractiveDrawing.radialDimension',
  'Place/Draw Dimensions/Draw Leaders': 'pcbnew.InteractiveDrawing.leader',
  'Place/Add Board Characteristics': 'pcbnew.InteractiveDrawing.placeCharacteristics',
  'Place/Add Stackup Table': 'pcbnew.InteractiveDrawing.placeStackup',
  'Place/Drill/Place File Origin': 'pcbnew.EditorControl.drillOrigin',
  'Place/Reset Drill Origin': 'pcbnew.EditorControl.drillResetOrigin',
  'Place/Grid Origin': 'common.Control.gridSetOrigin',
  'Place/Reset Grid Origin': 'common.Control.gridResetOrigin',
  'Place/Auto-Place Footprints/Place Off-Board Footprints': 'pcbnew.Autoplacer.autoplaceOffboard',
  'Place/Auto-Place Footprints/Place Selected Footprints': 'pcbnew.Autoplacer.autoplaceSelected',

  'Route/Set Layer Pair': 'pcbnew.InteractiveRouter.SelectLayerPair',
  'Route/Route Single Track': 'pcbnew.InteractiveRouter.SingleTrack',
  'Route/Route Differential Pair': 'pcbnew.InteractiveRouter.DiffPair',
  'Route/Tune Length of a Single Track': 'pcbnew.LengthTuner.TuneSingleTrack',
  'Route/Tune Length of a Differential Pair': 'pcbnew.LengthTuner.TuneDiffPair',
  'Route/Tune Skew of a Differential Pair': 'pcbnew.LengthTuner.TuneDiffPairSkew',
  'Route/Interactive Router Settings': 'pcbnew.InteractiveRouter.SettingsDialog',

  'Inspect/Show Board Statistics': 'pcbnew.InspectionTool.ShowBoardStatistics',
  'Inspect/Measure Tool': 'common.Interactive.measureTool',
  'Inspect/Design Rules Checker': 'pcbnew.DRCTool.runDRC',
  'Inspect/Previous Marker': 'common.Checker.prevMarker',
  'Inspect/Next Marker': 'common.Checker.nextMarker',
  'Inspect/Exclude Marker': 'common.Checker.excludeMarker',
  'Inspect/Clearance Resolution': 'pcbnew.InspectionTool.InspectClearance',
  'Inspect/Constraints Resolution': 'pcbnew.InspectionTool.InspectConstraints',
  'Inspect/Show Footprint Associations': 'pcbnew.InspectionTool.ShowFootprintAssociations',
  'Inspect/Compare Footprint with Library': 'pcbnew.InspectionTool.DiffFootprint',

  'Tools/Update PCB from Schematic': 'common.Control.updatePcbFromSchematic',
  'Tools/Switch to Schematic Editor': 'pcbnew.EditorControl.showEeschema',
  'Tools/Calculator Tools': 'common.Control.showCalculatorTools',
  'Tools/DRC Rule Editor': 'pcbnew.DRETool.drcRuleEditor',
  'Tools/Footprint Editor': 'common.Control.showFootprintEditor',
  'Tools/Update Footprints from Library': 'pcbnew.GlobalEdit.updateFootprints',
  'Tools/Migrate 3D Models': 'pcbnew.GlobalEdit.migrate3DModels',
  'Tools/Zone Manager': 'pcbnew.Control.zonesManager',
  'Tools/Cleanup Tracks & Vias': 'pcbnew.GlobalEdit.cleanupTracksAndVias',
  'Tools/Remove Unused Pads': 'pcbnew.GlobalEdit.removeUnusedPads',
  'Tools/Cleanup Graphics': 'pcbnew.GlobalEdit.cleanupGraphics',
  'Tools/Repair Board': 'pcbnew.Control.repairBoard',
  'Tools/Collect And Embed 3D Models': 'pcbnew.EditorControl.collect3DModels',
  'Tools/Geographical Reannotate': 'pcbnew.ReannotateTool.ShowReannotateDialog',
  'Tools/Update Schematic from PCB': 'common.Control.updateSchematicFromPCB',
  'Tools/Scripting Console': 'pcbnew.Control.showPythonConsole',
  'Tools/Multi-Channel/Generate Placement Rule Areas': 'pcbnew.Multichannel.generatePlacementRuleAreas',
  'Tools/Multi-Channel/Repeat Layout': 'pcbnew.Multichannel.repeatLayout',
  'Tools/External Plugins/Refresh Plugins': 'common.API.pluginsReload',
  'Tools/External Plugins/Open Plugin Directory': 'pcbnew.ScriptingTool.pluginsShowFolder',

  'Preferences/Configure Paths': 'common.SuiteControl.configurePaths',
  'Preferences/Manage Footprint Libraries': 'common.SuiteControl.showFootprintLibTable',
  'Preferences/Manage Design Block Libraries': 'common.SuiteControl.showDesignBLockLibTable',
  'Preferences/Preferences': 'common.SuiteControl.openPreferences',

  'Help/Help': 'common.SuiteControl.help',
  'Help/Getting Started with KiCad': 'common.SuiteControl.gettingStarted',
  'Help/List Hotkeys': 'common.SuiteControl.listHotKeys',
  'Help/Get Involved': 'common.SuiteControl.getInvolved',
  'Help/Donate': 'common.SuiteControl.donate',
  'Help/Report Bug': 'common.SuiteControl.reportBug',
  'Help/About KiCad': 'common.SuiteControl.about',
};

registerMenuLabels(PCBNEW_MENU_ACTIONS);

export const PCBNEW_SCOPES = ['pcbnew', 'common'];

/** 只有熱鍵、不在選單與工具列的動作（KiCad 預設熱鍵）。 */
const PCBNEW_HOTKEY_ONLY = [
  'common.Interactive.cancel',
  // End：佈線中是 Finish（16-J，rec-pcb71 dend；之前只有右鍵選單的 Finish 能用）、畫多邊形時結束
  'common.Interactive.finish',
  'common.Control.gridNext',
  'common.Control.gridPrev',
  'common.Control.gridFast1',
  'common.Control.gridFast2',
  'common.Control.gridFastCycle',
  'common.Control.zoomIn',
  'common.Control.zoomOut',
  'common.Control.zoomCenter',
  'pcbnew.Control.layerTop',
  'pcbnew.Control.layerBottom',
  'pcbnew.Control.layerNext',
  'pcbnew.Control.layerPrev',
  'pcbnew.Control.layerToggle',
  ...Array.from({ length: 30 }, (_, i) => `pcbnew.Control.layerInner${i + 1}`),
  'pcbnew.Control.layerPairPresetCycle',
  'pcbnew.Control.ratsnestModeCycle',
  'pcbnew.EditorControl.highlightNet',
  'pcbnew.EditorControl.clearHighlight',
  'pcbnew.InteractiveMove.move',
  'pcbnew.InteractiveEdit.flip',
  'pcbnew.InteractiveEdit.properties',
  // 佈線中（15-I）：/ 換姿態、Backspace 退一段；畫多邊形時 Backspace 刪最後一點（同一個鍵，誰可以執行就給誰）
  'pcbnew.InteractiveRouter.SwitchPosture',
  'pcbnew.InteractiveRouter.UndoLastSegment',
  'pcbnew.InteractiveDrawing.deleteLastPoint',
  // 調長工具（16-K）：1／2 增減 spacing、3／4 增減振幅、Ctrl+L 屬性（工具的右鍵選單也有）
  'pcbnew.lengthTuner.SpacingIncrease',
  'pcbnew.lengthTuner.SpacingDecrease',
  'pcbnew.lengthTuner.AmplIncrease',
  'pcbnew.lengthTuner.AmplDecrease',
  'pcbnew.LengthTuner.Settings',
  // 預定義尺寸（16-0 瀏覽器重播 rec-pcb54 tw、vw 時發現沒接上）
  'pcbnew.EditorControl.trackWidthInc',
  'pcbnew.EditorControl.trackWidthDec',
  'pcbnew.EditorControl.viaSizeInc',
  'pcbnew.EditorControl.viaSizeDec',
  // 轉角模式（16-C）：Ctrl+W、Ctrl+Alt+W、Ctrl+Shift+W、Alt+W、Ctrl+/
  'pcbnew.InteractiveRouter.SwitchRounding45',
  'pcbnew.InteractiveRouter.SwitchRounding90',
  'pcbnew.InteractiveRouter.SwitchRoundingArc45',
  'pcbnew.InteractiveRouter.SwitchRoundingArc90',
  'pcbnew.InteractiveRouter.SwitchRoundingToNext',
  // Custom Track/Via Size（16-D，Q；也在佈線工具的右鍵選單 Select Track/Via Width › Use Custom Values…）
  'pcbnew.InteractiveRouter.CustomTrackViaSize',
  // 過孔種類與選層打孔（16-E）：Alt+Shift+V、Ctrl+V、<、Alt+<（V 由 Toggle Layer 在佈線中轉給 Place Through Via）
  'pcbnew.InteractiveRouter.PlaceBlindVia',
  'pcbnew.InteractiveRouter.PlaceMicroVia',
  'pcbnew.InteractiveRouter.SelLayerAndPlaceVia',
  'pcbnew.InteractiveRouter.SelLayerAndPlaceBlindVia',
  'pcbnew.InteractiveRouter.SelLayerAndPlaceMicroVia',
  // 從選取開始佈線、從另一端、嘗試完成（16-F）：Shift+X、Shift+E、Shift+F（也在焊盤與封裝的右鍵選單）、Ctrl+E、F（佈線中；
  // 不在佈線時 F 讓給 Change Side / Flip）
  'pcbnew.InteractiveRouter.RouteSelected',
  'pcbnew.InteractiveRouter.RouteSelectedFromEnd',
  'pcbnew.InteractiveRouter.Autoroute',
  'pcbnew.InteractiveRouter.ContinueFromEnd',
  'pcbnew.InteractiveRouter.AttemptFinish',
  // 選取連線、刪除整條、取消佈線一段（16-G）：U、Shift+Del、Back（佈線中 Back 是 Undo Last Segment）
  'pcbnew.InteractiveSelection.SelectConnection',
  'pcbnew.InteractiveEdit.deleteFull',
  'pcbnew.InteractiveSelection.unrouteSegment',
];

/**
 * 只在右鍵選單（與熱鍵）出現的放置動作（15-H1，pcbnew-context-*.md）。右鍵選單的其他動作還沒實作的先不登錄熱鍵。
 */
const PCBNEW_CONTEXT_ONLY = [
  'pcbnew.InteractiveEdit.moveExact',
  'pcbnew.PositionRelative.positionRelative',
  // 16-G：Unroute Selected、Break Track（走線、焊盤、封裝的右鍵；Break Track 也在佈線工具待命時的右鍵）
  'pcbnew.InteractiveSelection.unrouteSelected',
  'pcbnew.InteractiveRouter.BreakTrack',
  // 16-H：Drag 45 Degree Mode（D）、Drag Free Angle（G）（走線、過孔的右鍵與佈線工具待命時；封裝的拖曳還沒做）
  'pcbnew.InteractiveRouter.Drag45Degree',
  'pcbnew.InteractiveRouter.DragFreeAngle',
  'pcbnew.Array.createArray',
  'pcbnew.EditorControl.toggleLock',
  'pcbnew.EditorControl.lock',
  'pcbnew.EditorControl.unlock',
  'common.Interactive.duplicate',
  'pcbnew.InteractiveEdit.packAndMoveFootprints',
  'pcbnew.InteractiveEdit.swap',
  ...['alignLeft', 'alignCenterX', 'alignRight', 'alignTop', 'alignCenterY', 'alignBottom'].map((x) => `pcbnew.AlignAndDistribute.${x}`),
  ...['HorizontallyCenters', 'HorizontallyGaps', 'VerticallyCenters', 'VerticallyGaps'].map((x) => `pcbnew.AlignAndDistribute.distribute${x}`),
  // 設計區塊（15-H3b）：群組的右鍵、Design Blocks 面板的右鍵與 Shift+B
  ...['placeDesignBlock', 'placeLinkedDesignBlock', 'saveToLinkedDesignBlock', 'applyDesignBlockLayout'].map((x) => `pcbnew.InteractiveDrawing.${x}`),
  ...['saveBoardAsDesignBlock', 'saveSelectionAsDesignBlock', 'editDesignBlockProperties', 'deleteDesignBlock', 'updateDesignBlockFromBoard', 'updateDesignBlockFromSelection'].map((x) => `pcbnew.PcbDesignBlockControl.${x}`),
];

const PCBNEW_KNOWN = new Set([
  ...Object.values(PCBNEW_MENU_ACTIONS),
  ...PCBNEW_CONTEXT_ONLY,
  ...toolbarActions([...PCBNEW_TOOLBARS.TOP_MAIN, ...(PCBNEW_TOOLBARS.TOP_AUX ?? []), ...PCBNEW_TOOLBARS.LEFT, ...PCBNEW_TOOLBARS.RIGHT]),
  ...PCBNEW_HOTKEY_ONLY,
]);

export const pcbnewIncludes = (id: string): boolean => PCBNEW_KNOWN.has(id);
