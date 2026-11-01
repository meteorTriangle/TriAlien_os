import { textWidthMm } from './font';
import type { Scene, Prim } from './render';

const PT = 72 / 25.4;
const f = (v: number): string => String(Math.round(v * 1e3) / 1e3);

function rgb(c: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(c);
  if (!m) return '0 0 0';
  const v = parseInt(m[1]!, 16);
  return `${f(((v >> 16) & 255) / 255)} ${f(((v >> 8) & 255) / 255)} ${f((v & 255) / 255)}`;
}

/** PDF 字串（Latin-1；超出範圍的字元以 `?` 取代）。 */
function pdfString(s: string): string {
  let o = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    const b = c < 256 ? ch : '?';
    o += b === '(' || b === ')' || b === '\\' ? `\\${b}` : b;
  }
  return o;
}

const DASH: Record<string, number[]> = { dash: [4, 1.5], dot: [1, 1.5], dash_dot: [4, 1.5, 1, 1.5], dash_dot_dot: [4, 1.5, 1, 1.5, 1, 1.5] };
const K = 0.5522847498;

function content(scene: Scene): string {
  const H = scene.paper[1];
  const X = (x: number): string => f(x * PT);
  const Y = (y: number): string => f((H - y) * PT);
  const out: string[] = ['1 J 1 j'];
  const draw = (p: Prim): void => {
    if (p.t === 'poly') {
      if (p.pts.length === 0) return;
      const filled = p.fill !== 'none';
      out.push(`${f(p.width * PT)} w ${rgb(p.stroke)} RG`);
      if (filled) out.push(`${rgb(p.fill)} rg`);
      out.push(p.dash ? `[${DASH[p.dash]!.map((d) => f(d * Math.max(p.width, 0.1524) * 3 * PT)).join(' ')}] 0 d` : '[] 0 d');
      out.push(p.pts.map((q, i) => `${X(q.x)} ${Y(q.y)} ${i === 0 ? 'm' : 'l'}`).join(' ') + (p.closed ? ' h' : ''));
      out.push(filled ? (p.closed || p.pts.length > 2 ? 'B' : 'S') : 'S');
    } else if (p.t === 'circle') {
      const { x, y } = p.c;
      const r = p.r;
      const k = r * K;
      out.push(`${f(p.width * PT)} w ${rgb(p.stroke)} RG [] 0 d`);
      if (p.fill !== 'none') out.push(`${rgb(p.fill)} rg`);
      out.push(
        `${X(x + r)} ${Y(y)} m ${X(x + r)} ${Y(y - k)} ${X(x + k)} ${Y(y - r)} ${X(x)} ${Y(y - r)} c ${X(x - k)} ${Y(y - r)} ${X(x - r)} ${Y(y - k)} ${X(x - r)} ${Y(y)} c ${X(x - r)} ${Y(y + k)} ${X(x - k)} ${Y(y + r)} ${X(x)} ${Y(y + r)} c ${X(x + k)} ${Y(y + r)} ${X(x + r)} ${Y(y + k)} ${X(x + r)} ${Y(y)} c h`,
      );
      out.push(p.fill !== 'none' ? 'B' : 'S');
    } else {
      const w = textWidthMm(p.text, p.size);
      const dx = p.h === 'left' ? 0 : p.h === 'right' ? -w : -w / 2;
      // 基線相對於錨點：top → 往下一個字高，center → 約半個字高，bottom → 0（Helvetica 上緣約 0.72 em）
      const dy = p.v === 'top' ? -p.size * 0.72 : p.v === 'center' ? -p.size * 0.36 : 0;
      const a = (p.angle * Math.PI) / 180;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      // 先在文字座標（右、上為正）平移 (dx, dy)，再旋轉 angle，最後平移到錨點（y 向上）
      const px = p.at.x + dx * cos - dy * sin;
      const py = -p.at.y + dx * sin + dy * cos;
      out.push(`BT /${p.bold ? 'F2' : 'F1'} ${f(p.size * PT)} Tf ${rgb(p.color)} rg ${f(cos)} ${f(sin)} ${f(-sin)} ${f(cos)} ${f(px * PT)} ${f((H + py) * PT)} Tm (${pdfString(p.text)}) Tj ET`);
    }
  };
  for (const p of scene.prims) draw(p);
  return out.join('\n');
}

/** 場景（每個一頁）→ PDF 位元組。純向量、標準 Helvetica 字型，無需任何函式庫。 */
export function scenesToPdf(scenes: Scene[], info: { title?: string } = {}): Uint8Array {
  const objs: string[] = [];
  const add = (s: string): number => objs.push(s);
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(''); // 2：Pages，之後填
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const kids: number[] = [];
  for (const sc of scenes) {
    const stream = content(sc);
    const cid = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pid = add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(sc.paper[0] * PT)} ${f(sc.paper[1] * PT)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cid} 0 R >>`);
    kids.push(pid);
  }
  objs[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] >>`;
  const infoId = add(`<< /Title (${pdfString(info.title ?? 'schematic')}) /Producer (WebOS sch-tools) >>`);

  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) body += `${String(o).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(body.length);
  for (let i = 0; i < body.length; i++) bytes[i] = body.charCodeAt(i) & 255;
  return bytes;
}
