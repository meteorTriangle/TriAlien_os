import type { Scene, Prim } from './render';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n = (v: number): string => String(Math.round(v * 1e4) / 1e4);

const DASH: Record<string, number[]> = { dash: [4, 1.5], dot: [1, 1.5], dash_dot: [4, 1.5, 1, 1.5], dash_dot_dot: [4, 1.5, 1, 1.5, 1, 1.5] };

function primToSvg(p: Prim): string {
  if (p.t === 'poly') {
    if (p.pts.length === 0) return '';
    const d = p.pts.map((q, i) => `${i === 0 ? 'M' : 'L'}${n(q.x)} ${n(q.y)}`).join(' ') + (p.closed ? ' Z' : '');
    const dash = p.dash ? ` stroke-dasharray="${DASH[p.dash]!.map((x) => n(x * Math.max(p.width, 0.1524) * 3)).join(' ')}"` : '';
    return `<path d="${d}" fill="${p.fill}" stroke="${p.stroke}" stroke-width="${n(p.width)}" stroke-linecap="round" stroke-linejoin="round"${dash}/>`;
  }
  if (p.t === 'circle') return `<circle cx="${n(p.c.x)}" cy="${n(p.c.y)}" r="${n(p.r)}" fill="${p.fill}" stroke="${p.stroke}" stroke-width="${n(p.width)}"/>`;
  const anchor = p.h === 'left' ? 'start' : p.h === 'right' ? 'end' : 'middle';
  const base = p.v === 'top' ? 'hanging' : p.v === 'center' ? 'central' : 'alphabetic';
  const rot = p.angle !== 0 ? ` transform="rotate(${n(-p.angle)} ${n(p.at.x)} ${n(p.at.y)})"` : '';
  const style = `${p.bold ? ' font-weight="bold"' : ''}${p.italic ? ' font-style="italic"' : ''}`;
  return `<text x="${n(p.at.x)}" y="${n(p.at.y)}" font-size="${n(p.size)}" text-anchor="${anchor}" dominant-baseline="${base}" fill="${p.color}" font-family="Helvetica, Arial, sans-serif"${style}${rot}>${esc(p.text)}</text>`;
}

/** 場景 → SVG（單位 mm，viewBox 與圖紙同大）。 */
export function sceneToSvg(scene: Scene, opts: { background?: string } = {}): string {
  const [w, h] = scene.paper;
  const out = [`<?xml version="1.0" encoding="UTF-8" standalone="no"?>`, `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${n(w)}mm" height="${n(h)}mm" viewBox="0 0 ${n(w)} ${n(h)}">`];
  out.push(`<rect x="0" y="0" width="${n(w)}" height="${n(h)}" fill="${opts.background ?? '#ffffff'}"/>`);
  for (const p of scene.prims) {
    const s = primToSvg(p);
    if (s) out.push(s);
  }
  out.push('</svg>');
  return out.join('\n') + '\n';
}

export interface SvgStats {
  paths: number;
  circles: number;
  texts: number;
  width: number;
  height: number;
}

/** 計算 SVG 字串內的元素數量與頁面尺寸（mm；測試比對 kicad-cli 輸出用）。 */
export function svgStats(svg: string): SvgStats {
  const count = (tag: string): number => (svg.match(new RegExp(`<${tag}[\\s>/]`, 'g')) ?? []).length;
  const m = /width="([\d.]+)mm"\s+height="([\d.]+)mm"/.exec(svg);
  return { paths: count('path'), circles: count('circle'), texts: count('text'), width: m ? Number(m[1]) : 0, height: m ? Number(m[2]) : 0 };
}
