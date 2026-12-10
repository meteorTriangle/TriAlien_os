// 游標十字線（Preferences › Display Options › Cursor）：PCB 與封裝編輯器共用（15-H4、D15-31）。
import type { CrosshairMode } from '@webos/kicad-ui';

/**
 * 游標十字線（rec-pcb47：選取工具時白色 `cursor` 以 50% 疊上去；佈線與繪圖工具中是不透明的，rec-pcb52 x1-mid、
 * rec-pcb10 poly-first-after，16-0）。Small：以吸附點為中心的 80 px 十字（x−40…x+39，pcbprefs3-default）；
 * Full window：整個畫布（pcbprefs3-cursor-full）；45 degree：兩條穿過整個畫布的斜線（pcbprefs3-cursor-45）。螢幕座標（CSS px）。
 */
export function drawCrosshair(c: CanvasRenderingContext2D, mode: CrosshairMode, x: number, y: number, w: number, h: number, color: string, opaque = false): void {
  const px = Math.round(x);
  const py = Math.round(y);
  c.save();
  c.globalAlpha = opaque ? 1 : 0.5;
  c.fillStyle = color;
  c.strokeStyle = color;
  if (mode === 'full') {
    c.fillRect(0, py, w, 1);
    c.fillRect(px, 0, 1, py);
    c.fillRect(px, py + 1, 1, h - py - 1);
  } else if (mode === '45') {
    const d = Math.max(w, h);
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(px + 0.5 - d, py + 0.5 - d);
    c.lineTo(px + 0.5 + d, py + 0.5 + d);
    c.moveTo(px + 0.5 - d, py + 0.5 + d);
    c.lineTo(px + 0.5 + d, py + 0.5 - d);
    c.stroke();
  } else {
    c.fillRect(px - 40, py, 80, 1);
    c.fillRect(px, py - 40, 1, 40);
    c.fillRect(px, py + 1, 1, 39);
  }
  c.restore();
}
