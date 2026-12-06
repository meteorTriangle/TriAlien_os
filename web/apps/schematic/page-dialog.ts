// Page Settings 對話框（KiCad 的 Page Settings…）。版面照 KiCad 10.0.8 的錄製（packages/kicad-ui/kicad10/dialogs/page/，D12A-53）：
// 左欄 Paper（Size、Orientation、Custom paper size、Export to other sheets、Preview），右欄 Drawing Sheet 檔案與 Title Block。
import { CheckCtrl, ChoiceCtrl, KiDialog, TextCtrl, kdButton as button, formGrid, hbox, iconElement, kdLabel as label, staticBox, vbox } from '@webos/kicad-ui';
import { MILS_PER_MM, PAPER_CHOICES, type PageInfo } from '@webos/sch-tools';

export interface PageDialogInput {
  info: PageInfo;
  /** 專案指定的圖框檔路徑（空字串＝內建）。 */
  drawingSheetFile: string;
  /** 這是第幾張／共幾張（顯示在 Title Block 上方）。 */
  page: number;
  pageCount: number;
  /** 專案只有一張圖時 Export to other sheets 沒有意義，但 KiCad 仍然顯示，所以照樣顯示。 */
  today?: () => string;
  /** File 欄旁的瀏覽按鈕：開 `Drawing Sheet File` 檔案對話框（篩選 `*.kicad_wks`），回傳選到的路徑（null＝取消）；沒給就不顯示按鈕。 */
  browse?: (current: string) => Promise<string | null>;
}

export interface PageDialogResult {
  info: PageInfo;
  drawingSheetFile: string;
  /** Export to other sheets 勾選的欄位：paper、title、date、rev、company、comment1～9。 */
  exports: Set<string>;
}

const ISO = () => new Date().toISOString().slice(0, 10);

/** 預覽：頁面外框與標題欄的位置（比例照紙張）。 */
function preview(w: number, h: number): SVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', `-5 -5 ${w + 10} ${h + 10}`);
  s.setAttribute('class', 'sch-page-preview');
  const m = Math.min(w, h) * 0.04;
  const rect = (x: number, y: number, rw: number, rh: number, fill: string) => {
    const r = document.createElementNS(ns, 'rect');
    r.setAttribute('x', String(x));
    r.setAttribute('y', String(y));
    r.setAttribute('width', String(rw));
    r.setAttribute('height', String(rh));
    r.setAttribute('fill', fill);
    r.setAttribute('stroke', '#840000');
    r.setAttribute('stroke-width', String(Math.max(w, h) / 200));
    s.append(r);
  };
  rect(0, 0, w, h, '#fff');
  rect(m, m, w - 2 * m, h - 2 * m, 'none');
  const tw = Math.min(110, w * 0.4);
  const th = Math.min(32, h * 0.2);
  rect(w - m - tw, h - m - th, tw, th, 'none');
  return s;
}

/** 開啟對話框；按 Cancel 回傳 null。 */
export async function openPageSettings(inp: PageDialogInput): Promise<PageDialogResult | null> {
  const d = new KiDialog({ title: 'Page Settings', className: 'sch-page-dialog' });
  const i = inp.info;
  const size = new ChoiceCtrl(d, PAPER_CHOICES.map((c) => ({ value: c.value, label: c.label })), PAPER_CHOICES.some((c) => c.value === i.paper) ? i.paper : 'A4');
  const orient = new ChoiceCtrl(d, [{ value: 'landscape', label: 'Landscape' }, { value: 'portrait', label: 'Portrait' }], i.portrait ? 'portrait' : 'landscape');
  const mils = (mm: number) => String(Math.round(mm * MILS_PER_MM));
  // KiCad：Height 是 y 方向（橫向的圖高）、Width 是 x 方向
  const height = new TextCtrl(d, mils(i.userH));
  const width = new TextCtrl(d, mils(i.userW));
  const exports = new Map<string, CheckCtrl>();
  const exportBox = (key: string) => {
    const c = new CheckCtrl(d, 'Export to other sheets', false);
    exports.set(key, c);
    return c.el;
  };
  const paperExport = exportBox('paper');

  const previewHost = document.createElement('div');
  previewHost.className = 'sch-page-preview-host';
  const refresh = () => {
    const user = size.value === 'User';
    for (const t of [height, width]) t.disabled = !user;
    orient.select.disabled = user;
    const choice = PAPER_CHOICES.find((c) => c.value === size.value);
    let w = user ? (Number(width.value) || 0) / MILS_PER_MM : (choice?.size?.[0] ?? 297);
    let h = user ? (Number(height.value) || 0) / MILS_PER_MM : (choice?.size?.[1] ?? 210);
    if (!user && orient.value === 'portrait') [w, h] = [h, w];
    previewHost.replaceChildren(preview(Math.max(w, 50), Math.max(h, 50)));
  };
  for (const e of [size.select, orient.select]) e.addEventListener('change', refresh);
  for (const t of [height, width]) t.el.addEventListener('input', refresh);
  refresh();

  const sheetFile = new TextCtrl(d, inp.drawingSheetFile);
  sheetFile.el.classList.add('sch-page-wks');
  // KiCad 的 File 欄右邊有個 24×24 的圖示按鈕（錄製：kicad10/dialogs/page/wks-file-chooser.txt）
  const browseBtn = button('', () => {
    void inp.browse?.((sheetFile.value ?? '').trim()).then((p) => {
      if (p === null) return;
      sheetFile.el.value = p;
      sheetFile.el.dispatchEvent(new Event('input'));
    });
  });
  browseBtn.classList.add('sch-page-browse');
  browseBtn.title = 'Browse for drawing sheet file';
  browseBtn.setAttribute('aria-label', 'Browse for drawing sheet file');
  browseBtn.append(iconElement('common.Control.open', 'Open'));
  browseBtn.hidden = !inp.browse;

  const dateField = new TextCtrl(d, i.date);
  const today = button('<<<', () => {
    dateField.el.value = (inp.today ?? ISO)();
    dateField.el.dispatchEvent(new Event('input'));
  });
  const rev = new TextCtrl(d, i.rev);
  const title = new TextCtrl(d, i.title);
  const company = new TextCtrl(d, i.company);
  const comments = i.comments.map((c) => new TextCtrl(d, c));
  const rows: (HTMLElement | string)[] = [
    label('Issue Date:'), hbox(dateField.el, today), exportBox('date'),
    label('Revision:'), rev.el, exportBox('rev'),
    label('Title:'), title.el, exportBox('title'),
    label('Company:'), company.el, exportBox('company'),
  ];
  comments.forEach((c, n) => rows.push(label(`Comment${n + 1}:`), c.el, exportBox(`comment${n + 1}`)));

  const left = vbox(
    staticBox('Paper', formGrid('auto 1fr', label('Size:'), size.el, label('Orientation:'), orient.el)),
    label('Custom paper size:'),
    formGrid('auto 1fr auto', label('Height:'), height.el, label('mils'), label('Width:'), width.el, label('mils')),
    paperExport,
    staticBox('Preview', previewHost),
  );
  const right = vbox(
    staticBox('Drawing Sheet', hbox(label('File:'), sheetFile.el, browseBtn)),
    staticBox('Title Block', label(`Number of sheets: ${inp.pageCount}   Sheet number: ${inp.page}`), formGrid('auto 1fr auto', ...rows)),
  );
  d.body.append(hbox(left, right));

  const ok = await d.show();
  if (!ok) return null;
  const user = size.value === 'User';
  const out: PageInfo = {
    paper: size.value ?? 'A4',
    portrait: !user && orient.value === 'portrait',
    userW: (Number(width.value) || 0) / MILS_PER_MM || i.userW,
    userH: (Number(height.value) || 0) / MILS_PER_MM || i.userH,
    title: title.value ?? '',
    date: dateField.value ?? '',
    rev: rev.value ?? '',
    company: company.value ?? '',
    comments: comments.map((c) => c.value ?? ''),
  };
  return {
    info: out,
    drawingSheetFile: (sheetFile.value ?? '').trim(),
    exports: new Set([...exports].filter(([, c]) => c.value).map(([k]) => k)),
  };
}
