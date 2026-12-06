// Image Properties 對話框（KiCad 10.0.8，錄製 scripts/kicad10-ui/dialogs/rec-imageprops*.sh，D12A-68）：
// Position X／Y、300×300 的預覽、Scale、PPI（唯讀）、Convert to Greyscale、OK／Cancel。
// 縮放的檢查：負數 →「Scale must be a positive number.」；太小 → 錯誤；太大 → 確認；不合法時不關閉對話框。
import { SList, getAt } from '@webos/eda-core';
import { imageInfo } from '@webos/sch-tools';
import { KiDialog, TextCtrl, UnitCtrl, formGrid, hbox, kdButton, kdLabel as label, vbox } from '@webos/kicad-ui';
import { round6 } from '../shared/kicad-props';
import type { DialogContext } from './dialogs';
import { base64Bytes, checkScale, parseScale, setScale } from './image-props';

const PREVIEW = 300;

/** 解碼 base64 圖檔；失敗時 null。 */
async function decode(data: string): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(new Blob([base64Bytes(data) as BlobPart]));
  } catch {
    return null;
  }
}

/**
 * 轉成灰階（KiCad：wxImage::ConvertToGreyscale，權重 0.299／0.587／0.114，四捨五入；實測紅色 255,0,0 → 76,76,76）。
 * 回傳新的 PNG（base64）；解碼失敗時 null。KiCad 輸出的 PNG 不帶解析度，重新載入後 PPI 回到 300，這裡也一樣。
 */
async function greyscalePng(data: string): Promise<string | null> {
  const bmp = await decode(data);
  if (!bmp) return null;
  const cv = document.createElement('canvas');
  cv.width = bmp.width;
  cv.height = bmp.height;
  const g = cv.getContext('2d');
  if (!g) return null;
  g.drawImage(bmp, 0, 0);
  const img = g.getImageData(0, 0, cv.width, cv.height);
  const px = img.data;
  for (let i = 0; i < px.length; i += 4) {
    const v = Math.floor(px[i]! * 0.299 + px[i + 1]! * 0.587 + px[i + 2]! * 0.114 + 0.5);
    px[i] = px[i + 1] = px[i + 2] = v;
  }
  g.putImageData(img, 0, 0);
  const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, 'image/png'));
  if (!blob) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function imageDialog(n: SList, c: DialogContext): Promise<boolean> {
  const info = imageInfo(n);
  const at = getAt(n);
  const original = (n.child('data')?.items.filter((x): x is string => typeof x === 'string') ?? []).join('');
  let data = original;
  let confirmed = false;
  let busy = false;
  const d = new KiDialog({
    title: 'Image Properties',
    units: c.units,
    className: 'kd-image-dlg',
    onOk: () => {
      if (busy) return false;
      const check = checkScale(info, parseScale(scale.el.value));
      if (check.kind === 'error') {
        void c.alert?.('Error', check.message);
        return false;
      }
      if (check.kind === 'confirm' && !confirmed) {
        void c.confirm?.('Confirmation', check.message).then((yes) => {
          if (!yes) return;
          confirmed = true;
          d.ok();
        });
        return false;
      }
      return true;
    },
  });
  const x = new UnitCtrl(d, at.x);
  const y = new UnitCtrl(d, at.y);
  // 錄製：Position 欄位 376 px 寬，單位文字在右側
  x.el.style.width = y.el.style.width = '376px';
  const scale = new TextCtrl(d, String(round6(info?.scale ?? 1)));
  scale.el.classList.add('kd-image-scale');
  const ppi = label(String(info?.ppi ?? 300));
  const canvas = document.createElement('canvas');
  canvas.className = 'kd-image-preview';
  canvas.width = PREVIEW;
  canvas.height = PREVIEW;
  const paint = async (): Promise<void> => {
    const g = canvas.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, PREVIEW, PREVIEW);
    const bmp = await decode(data);
    if (!bmp) return;
    const k = Math.min(PREVIEW / bmp.width, PREVIEW / bmp.height);
    g.imageSmoothingEnabled = k < 1;
    g.drawImage(bmp, 0, 0, bmp.width * k, bmp.height * k);
  };
  void paint();
  const grey = kdButton('Convert to Greyscale', () => {
    busy = true;
    void greyscalePng(data)
      .then((next) => {
        if (next) {
          data = next;
          return paint();
        }
      })
      .catch((e) => console.error('greyscale failed', e))
      .finally(() => (busy = false));
  });
  const right = vbox(formGrid('auto 126px', label('Scale:'), scale.el, label('PPI:'), ppi), grey);
  d.body.append(
    formGrid('auto auto auto', label('Position X:'), x.el, x.unitEl, label('Position Y:'), y.el, y.unitEl),
    hbox(canvas, right),
  );
  return d.show().then((ok) => {
    if (!ok) return false;
    const next = parseScale(scale.el.value);
    c.ed.tx('Image Properties', () => {
      if (info && next !== info.scale) setScale(c.ed, n, next, true);
      if (x.changed || y.changed) c.ed.setImage(n, { at: { x: x.changed && x.value !== null ? x.value : getAt(n).x, y: y.changed && y.value !== null ? y.value : getAt(n).y } });
      if (data !== original) c.ed.setImage(n, { data });
    });
    c.changed();
    return true;
  });
}
