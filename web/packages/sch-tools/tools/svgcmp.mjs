import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadProject } from './ercdiff-lib.mjs';
import { buildScene, sceneToSvg, svgStats, exportSvgPages } from '../index.ts';
const cli = path.resolve('../../../scripts/kicad-cli-docker.sh');
const W = path.resolve('../../node_modules/.cache/sch-work');
const [proj, root] = process.argv.slice(2);
const dir = path.join(W, proj);
fs.rmSync(path.join(dir, 'svg'), { recursive: true, force: true });
fs.mkdirSync(path.join(dir, 'svg'));
execFileSync(cli, ['sch', 'export', 'svg', '-o', 'svg', root + '.kicad_sch'], { cwd: dir, stdio: 'pipe' });
const { design } = loadProject(dir, root + '.kicad_sch');
const files = fs.readdirSync(path.join(dir, 'svg')).filter((f) => f.endsWith('.svg'));
const pts = (d) => [...d.matchAll(/[ML]\s*(-?[\d.]+)\s+(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
const bbox = (ps) => ps.length ? [Math.min(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1])), Math.max(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[1]))].map((v) => Math.round(v * 1000) / 1000) : null;
// K: 以 stroke 顏色取出導線（#009600）的線段與接點圓
function kStats(svg) {
  const groups = [...svg.matchAll(/<g style="([^"]*)">([\s\S]*?)<\/g>/g)];
  let wires = [], circles = 0, junctions = 0;
  for (const [, style, body] of groups) {
    const stroke = /stroke:(#[0-9A-Fa-f]{6})/.exec(style)?.[1];
    const fill = /fill:(#[0-9A-Fa-f]{6}|none)/.exec(style)?.[1];
    if (stroke === '#009600' && fill === 'none') for (const m of body.matchAll(/<path d="([^"]*)"/g)) wires.push(pts(m[1]));
    for (const m of body.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/g)) { circles++; if (fill === '#009600') junctions++; }
  }
  return { wires, circles, junctions, texts: (svg.match(/<text/g) ?? []).length, paths: (svg.match(/<path/g) ?? []).length };
}
let ok = 0, tot = 0;
for (const inst of design.sheets) {
  const sc = buildScene(inst.doc, { instancePath: inst.instancePath });
  const mine = sceneToSvg(sc);
  const ms = svgStats(mine);
  // 找對應的 K 檔：根圖 <root>.svg，子圖 <root>-<名稱>.svg
  const base = root + (inst.parent ? '-' + inst.namePath.split('/').filter(Boolean).join('-') : '');
  const f = files.find((x) => x === base + '.svg') ?? files.find((x) => x.startsWith(root + '-') && x.includes(inst.namePath.split('/').filter(Boolean).pop()));
  if (!f) { console.log(proj, inst.namePath, 'no K file'); continue; }
  const k = fs.readFileSync(path.join(dir, 'svg', f), 'utf8');
  const kst = kStats(k);
  const kw = /width="([\d.]+)mm" height="([\d.]+)mm"/.exec(k);
  const ourWires = sc.prims.filter((p) => p.layer === 'wire');
  const wb1 = bbox(kst.wires.flat()), wb2 = bbox(ourWires.flatMap((p) => p.pts.map((q) => [q.x, q.y])));
  const sameBox = JSON.stringify(wb1) === JSON.stringify(wb2);
  const sizeOk = Math.abs(Number(kw[1]) - ms.width) < 0.02 && Math.abs(Number(kw[2]) - ms.height) < 0.02;
  tot++; if (sameBox && sizeOk && kst.wires.length === ourWires.length) ok++;
  console.log(`${proj}${inst.namePath} page ${kw[1]}x${kw[2]} vs ${ms.width}x${ms.height} | wires K=${kst.wires.length} ours=${ourWires.length} bbox ${sameBox ? 'SAME' : JSON.stringify(wb1) + ' vs ' + JSON.stringify(wb2)} | junctions K=${kst.junctions} ours=${inst.doc.junctions().length} | texts K=${kst.texts} ours=${ms.texts} | paths K=${kst.paths} ours=${ms.paths}`);
}
console.log(proj, `sheets fully matching (page size, wire count, wire bbox): ${ok}/${tot}`);
