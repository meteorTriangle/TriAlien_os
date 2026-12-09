// 原理圖編輯器選單（kicad10/schematic-editor.md）的項目 → KiCad 10 動作名稱（kicad10/default.hotkeys）。
// 只列出能確定對應的項目；沒列的項目在選單上顯示為「尚未支援」。測試確認每個路徑都存在於選單、每個動作都存在於動作清單。
import dblockBlockSelMd from './kicad10/dialogs/schematic-dblock/dblock-block-sel.md?raw';
import dblockBlockMd from './kicad10/dialogs/schematic-dblock/dblock-block.md?raw';
import dblockLibrarySelMd from './kicad10/dialogs/schematic-dblock/dblock-library-sel.md?raw';
import dblockLibraryMd from './kicad10/dialogs/schematic-dblock/dblock-library.md?raw';
import schematicMenuMd from './kicad10/schematic-editor.md?raw';
import schematicToolbars from './kicad10/toolbars/eeschema-toolbars.json?raw';
import { registerMenuLabels } from './labels';
import { parseMenuMarkdown } from './menu-data';
import { parseToolbars } from './toolbar-data';

export const EESCHEMA_MENUS = parseMenuMarkdown(schematicMenuMd);

/**
 * Design Blocks 面板的右鍵選單（13B，rec-sdb1）：函式庫列（圖上有選取時多 Save Selection as Design Block...）、區塊列
 * （有選取時多 Save Selection／Update Design Block from Selection）。Pin／Unpin Library 依釘選狀態換一項（App 處理）。
 */
export const SCH_DBLOCK_MENUS = { library: parseMenuMarkdown(dblockLibraryMd), librarySel: parseMenuMarkdown(dblockLibrarySelMd), block: parseMenuMarkdown(dblockBlockMd), blockSel: parseMenuMarkdown(dblockBlockSelMd) };

export const SCH_DBLOCK_ACTIONS: Readonly<Record<string, string>> = {
  'Place Design Block': 'eeschema.InteractiveDrawing.placeDesignBlock',
  Properties: 'eeschema.SchDesignBlockControl.editDesignBlockProperties',
  'Save Current Sheet as Design Block': 'eeschema.SchDesignBlockControl.saveSheetAsDesignBlock',
  'Save Selection as Design Block': 'eeschema.SchDesignBlockControl.saveSelectionAsDesignBlock',
  'Update Design Block from Current Sheet': 'eeschema.SchDesignBlockControl.updateDesignBlockFromSheet',
  'Update Design Block from Selection': 'eeschema.SchDesignBlockControl.updateDesignBlockFromSelection',
  'Delete Design Block': 'eeschema.SchDesignBlockControl.deleteDesignBlock',
};

/** KiCad 10 原理圖編輯器的預設工具列（左、右、上）。 */
export const EESCHEMA_TOOLBARS = parseToolbars(schematicToolbars);

export const EESCHEMA_MENU_ACTIONS: Readonly<Record<string, string>> = {
  'File/New': 'common.Control.new',
  'File/Open': 'common.Control.open',
  'File/Save': 'common.Control.save',
  'File/Save As': 'common.Control.saveAs',
  'File/Revert': 'common.Control.revert',
  'File/Import/Non-KiCad Schematic': 'eeschema.EditorControl.importNonKicadSchematic',
  'File/Import/Footprint Assignments': 'eeschema.EditorControl.importFPAssignments',
  'File/Import/Graphics': 'eeschema.EditorControl.importGraphics',
  'File/Export/Drawing to Clipboard': 'eeschema.EditorControl.drawSheetOnClipboard',
  'File/Export/Netlist': 'eeschema.EditorControl.exportNetlist',
  'File/Export/Symbols': 'eeschema.EditorControl.exportSymbolsToLibrary',
  'File/Schematic Setup': 'eeschema.EditorControl.schematicSetup',
  'File/Page Settings': 'common.Control.pageSettings',
  'File/Print': 'common.Control.print',
  'File/Plot': 'common.Control.plot',
  'File/Quit': 'common.Control.quit',

  'Edit/Undo': 'common.Interactive.undo',
  'Edit/Redo': 'common.Interactive.redo',
  'Edit/Cut': 'common.Interactive.cut',
  'Edit/Copy': 'common.Interactive.copy',
  'Edit/Copy as Text': 'common.Interactive.copyAsText',
  'Edit/Paste': 'common.Interactive.paste',
  'Edit/Paste Special': 'common.Interactive.pasteSpecial',
  'Edit/Delete': 'common.Interactive.delete',
  'Edit/Select All': 'common.Interactive.selectAll',
  'Edit/Unselect All': 'common.Interactive.unselectAll',
  'Edit/Find': 'common.Interactive.find',
  'Edit/Find and Replace': 'common.Interactive.findAndReplace',
  'Edit/Interactive Delete Tool': 'common.Interactive.deleteTool',
  'Edit/Edit Text & Graphics Properties': 'eeschema.InteractiveEdit.editTextAndGraphics',
  'Edit/Change Symbols': 'eeschema.InteractiveEdit.changeSymbols',
  'Edit/Edit Sheet Page Number': 'eeschema.EditorControl.editPageNumber',
  'Edit/Attributes/Exclude from Simulation': 'eeschema.EditorControl.setExcludeFromSimulation',
  'Edit/Attributes/Exclude from Bill of Materials': 'eeschema.EditorControl.setExcludeFromBOM',
  'Edit/Attributes/Exclude from Board': 'eeschema.EditorControl.setExcludeFromBoard',
  'Edit/Attributes/Exclude from Position Files': 'eeschema.EditorControl.setExcludeFromPosFiles',
  'Edit/Attributes/Do not Populate': 'eeschema.EditorControl.setDNP',

  'View/Panels/Properties': 'common.Control.showProperties',
  'View/Panels/Search': 'common.Interactive.search',
  'View/Panels/Hierarchy Navigator': 'eeschema.EditorTool.showHierarchy',
  'View/Panels/Net Navigator': 'eeschema.EditorControl.showNetNavigator',
  'View/Panels/Design Blocks': 'eeschema.SchDesignBlockControl.showDesignBlockPanel',
  'View/Symbol Library Browser': 'common.Control.showSymbolBrowser',
  'View/Zoom In': 'common.Control.zoomInCenter',
  'View/Zoom Out': 'common.Control.zoomOutCenter',
  'View/Zoom to Fit': 'common.Control.zoomFitScreen',
  'View/Zoom to All Objects': 'common.Control.zoomFitObjects',
  'View/Zoom to Selected Objects': 'common.Control.zoomFitSelection',
  'View/Zoom to Selection Area': 'common.Control.zoomTool',
  'View/Refresh': 'common.Control.zoomRedraw',
  'View/Navigate Back': 'eeschema.NavigateTool.back',
  'View/Navigate Up': 'eeschema.NavigateTool.up',
  'View/Navigate Forward': 'eeschema.NavigateTool.forward',
  'View/Previous Sheet': 'eeschema.NavigateTool.previous',
  'View/Next Sheet': 'eeschema.NavigateTool.next',
  'View/Show Hidden Pins': 'eeschema.EditorControl.showHiddenPins',
  'View/Show Hidden Fields': 'eeschema.EditorControl.showHiddenFields',
  'View/Show Directive Labels': 'eeschema.EditorControl.showDirectiveLabels',
  'View/Show ERC Errors': 'eeschema.EditorControl.showERCErrors',
  'View/Show ERC Warnings': 'eeschema.EditorControl.showERCWarnings',
  'View/Show ERC Exclusions': 'eeschema.EditorControl.showERCExclusions',
  'View/Mark items excluded from simulation': 'eeschema.EditorControl.markSimExclusions',
  'View/Show OP Voltages': 'eeschema.EditorControl.showOperatingPointVoltages',
  'View/Show OP Currents': 'eeschema.EditorControl.showOperatingPointCurrents',

  'Place/Place Symbols': 'eeschema.InteractiveDrawing.placeSymbol',
  'Place/Place Power Symbols': 'eeschema.InteractiveDrawing.placePowerSymbol',
  'Place/Draw Wires': 'eeschema.InteractiveDrawingLineWireBus.drawWires',
  'Place/Draw Buses': 'eeschema.InteractiveDrawingLineWireBus.drawBuses',
  'Place/Place Wire to Bus Entries': 'eeschema.InteractiveDrawing.placeBusWireEntry',
  'Place/Place No Connect Flags': 'eeschema.InteractiveDrawing.placeNoConnect',
  'Place/Place Junctions': 'eeschema.InteractiveDrawing.placeJunction',
  'Place/Place Net Labels': 'eeschema.InteractiveDrawing.placeLabel',
  'Place/Place Global Labels': 'eeschema.InteractiveDrawing.placeGlobalLabel',
  'Place/Place Directive Labels': 'eeschema.InteractiveDrawing.placeClassLabel',
  'Place/Draw Rule Areas': 'eeschema.InteractiveDrawing.drawRuleArea',
  'Place/Place Hierarchical Labels': 'eeschema.InteractiveDrawing.placeHierarchicalLabel',
  'Place/Draw Hierarchical Sheets': 'eeschema.InteractiveDrawing.drawSheet',
  'Place/Place Pins from Sheet': 'eeschema.InteractiveDrawing.placeSheetPin',
  'Place/Sync All Sheet Pins': 'eeschema.InteractiveDrawing.syncAllSheetsPins',
  'Place/Import Sheet': 'eeschema.InteractiveDrawing.importSheet',
  'Place/Draw Text': 'eeschema.InteractiveDrawing.placeSchematicText',
  'Place/Draw Text Boxes': 'eeschema.InteractiveDrawing.drawTextBox',
  'Place/Draw Tables': 'eeschema.InteractiveDrawing.drawTable',
  'Place/Draw Rectangles': 'eeschema.InteractiveDrawing.drawRectangle',
  'Place/Draw Circles': 'eeschema.InteractiveDrawing.drawCircle',
  'Place/Draw Arcs': 'eeschema.InteractiveDrawing.drawArc',
  'Place/Draw Bezier Curve': 'eeschema.InteractiveDrawing.drawBezier',
  'Place/Draw Lines': 'eeschema.InteractiveDrawingLineWireBus.drawLines',
  'Place/Place Images': 'eeschema.InteractiveDrawing.placeImage',

  'Inspect/Show Bus Syntax Help': 'eeschema.InspectionTool.showBusSyntaxHelp',
  'Inspect/Electrical Rules Checker': 'eeschema.InspectionTool.runERC',
  'Inspect/Previous Marker': 'common.Checker.prevMarker',
  'Inspect/Next Marker': 'common.Checker.nextMarker',
  'Inspect/Exclude Marker': 'common.Checker.excludeMarker',
  'Inspect/Compare Symbol with Library': 'eeschema.InspectionTool.diffSymbol',
  'Inspect/Simulator': 'eeschema.EditorControl.showSimulator',

  'Tools/Update PCB from Schematic': 'common.Control.updatePcbFromSchematic',
  'Tools/Switch to PCB Editor': 'eeschema.EditorControl.showPcbNew',
  'Tools/Calculator Tools': 'common.Control.showCalculatorTools',
  'Tools/Symbol Editor': 'common.Control.showSymbolEditor',
  'Tools/Update Symbols from Library': 'eeschema.InteractiveEdit.updateSymbols',
  'Tools/Rescue Symbols': 'eeschema.EditorControl.rescueSymbols',
  'Tools/Remap Legacy Library Symbols': 'eeschema.EditorControl.remapSymbols',
  'Tools/Bulk Edit Symbol Fields': 'eeschema.EditorControl.editSymbolFields',
  'Tools/Bulk Edit Symbol Library Links': 'eeschema.EditorControl.editSymbolLibraryLinks',
  'Tools/Annotate Schematic': 'eeschema.EditorControl.annotate',
  'Tools/Increment Annotations From': 'eeschema.EditorControl.incrementAnnotations',
  'Tools/Assign Footprints': 'eeschema.EditorControl.assignFootprints',
  'Tools/Generate Bill of Materials': 'eeschema.EditorControl.generateBOM',
  'Tools/Generate Legacy Bill of Materials': 'eeschema.EditorControl.generateBOMLegacy',
  'Tools/Update Schematic from PCB': 'common.Control.updateSchematicFromPCB',
  'Tools/Variants/Add Design Variant': 'eeschema.EditorControl.addVariant',
  'Tools/Variants/Remove Design Variant': 'eeschema.EditorControl.removeVariant',
  'Tools/Variants/Edit Variant Description': 'eeschema.EditorControl.editVariantDescription',
  'Tools/Refresh Plugins': 'common.API.pluginsReload',

  'Preferences/Configure Paths': 'common.SuiteControl.configurePaths',
  'Preferences/Manage Symbol Libraries': 'common.SuiteControl.showSymbolLibTable',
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

registerMenuLabels(EESCHEMA_MENU_ACTIONS);

/** 原理圖編輯器的動作範圍（由內到外）。 */
export const EESCHEMA_SCOPES = ['eeschema', 'common'];

/**
 * 原理圖編輯器只登錄自己的工具。模擬器（Simulation、Simulator）與符號編輯器（SymbolLibraryControl、SymbolDrawing、
 * PinEditing）的動作也在 eeschema 範圍，但在 KiCad 中只存在於各自的視窗；登錄了會以內層範圍蓋掉共用鍵
 * （Ctrl+S 變成 Save Workbook、Ctrl+O／Ctrl+N／Ctrl+Shift+S 也一樣，R 與 Run Simulation 衝突）。
 */
export const eeschemaIncludes = (id: string): boolean => !/^eeschema\.(Simulation|Simulator|SymbolLibraryControl|SymbolDrawing|PinEditing)\./.test(id);
