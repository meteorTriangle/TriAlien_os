// 開發用：與 pcbnew 的填充結果（scripts/kicad-oracle/zonefill.py 的 fill.json）逐 zone、逐層比對面積與 XOR。
// WEBOS_ZONEFILL_DIRS＝以冒號分隔的目錄，每個目錄有 in.kicad_pcb、（可有）in.kicad_pro、fill.json。沒設就跳過。
// 結果寫到各目錄的 compare.txt。
import { describe, it } from 'vitest';
import { fs, path } from '@webos/eda-core/testing/env';
import { parse, readLayers } from '@webos/eda-core';
import { createGeom, type Path } from '@webos/geom';
import { fillZones, zoneFillProject, fracture } from './zone-fill';

const dirs = (process.env.WEBOS_ZONEFILL_DIRS ?? '').split(':').filter(Boolean);

interface KZone {
  index: number;
  uuid: string;
  net: string;
  name: string;
  layers: Record<string, { area: number; polys: { outline: [number, number][]; holes: [number, number][][] }[] }>;
}

describe.skipIf(!dirs.length)('zone fill vs pcbnew', () => {
  for (const dir of dirs) {
    it(path.basename(dir), async () => {
      const root = parse(fs.readFileSync(path.join(dir, 'in.kicad_pcb'), 'utf8'));
      const proFile = path.join(dir, 'in.kicad_pro');
      const pro = fs.existsSync(proFile) ? JSON.parse(fs.readFileSync(proFile, 'utf8')) : undefined;
      const kicad = JSON.parse(fs.readFileSync(path.join(dir, 'fill.json'), 'utf8')) as { zones: KZone[] };
      const t0 = Date.now();
      const ours = await fillZones(root, zoneFillProject(pro));
      const ms = Date.now() - t0;
      const top = root.lists().filter((c) => c.head === 'zone');
      const user = new Map(readLayers(root).map((l) => [l.userName ?? l.name, l.name] as const));
      const geom = await createGeom({ precision: 6 });
      const rows: string[] = [];
      let sumK = 0;
      let sumO = 0;
      let sumX = 0;
      let worst = 0;
      for (const kz of kicad.zones) {
        // board.Zones() 的順序＝檔案裡頂層 zone 的順序（沒有 uuid 的淚滴也一樣）
        const node = top[kz.index];
        const oz = ours.find((z) => z.zone === node);
        for (const [ln, kl] of Object.entries(kz.layers)) {
          const layer = user.get(ln) ?? ln;
          const ol = oz?.layers.find((l) => l.layer === layer);
          const oa = ol?.area ?? 0;
          const kp: Path[] = kl.polys.map((p) => p.outline.map(([x, y]) => ({ x, y })));
          const op: Path[] = (ol?.polys ?? []).map((p) => fracture(p));
          const x = Math.abs(geom.area(geom.xor(op, kp, 'nonzero')));
          sumK += kl.area;
          sumO += oa;
          sumX += x;
          const rel = kl.area > 0 ? (oa - kl.area) / kl.area : oa > 0 ? 1 : 0;
          worst = Math.max(worst, Math.abs(rel));
          if (Math.abs(rel) > 1e-4 || x > 0.01 * Math.max(1, kl.area) * 0.01 || process.env.WEBOS_ZONEFILL_ALL)
            rows.push(`${(kz.name || '#' + kz.index).padEnd(12)} ${kz.net.slice(0, 14).padEnd(14)} ${layer.padEnd(6)} K ${kl.area.toFixed(4).padStart(11)} (${kl.polys.length}) O ${oa.toFixed(4).padStart(11)} (${ol?.polys.length ?? 0}) rel ${(rel * 100).toFixed(4).padStart(9)}% xor ${x.toFixed(4)}`);
        }
      }
      if (process.env.WEBOS_ZONEFILL_DUMP) {
        // 我們的填充，格式同 fill.json（除錯用）
        const oj = { zones: kicad.zones.map((kz) => { const oz = ours.find((z) => z.zone === top[kz.index]); return { index: kz.index, net: kz.net, layers: Object.fromEntries(Object.keys(kz.layers).map((ln) => { const ol = oz?.layers.find((l) => l.layer === (user.get(ln) ?? ln)); return [ln, { polys: (ol?.polys ?? []).map((p) => ({ outline: p.outer.map((v) => [v.x, v.y]), holes: p.holes.map((h) => h.map((v) => [v.x, v.y])) })) }]; })) }; }) };
        fs.writeFileSync(path.join(dir, 'ours.json'), JSON.stringify(oj));
      }
      fs.writeFileSync(
        path.join(dir, 'compare.txt'),
        `== ${path.basename(dir)}: ${ms} ms, zones ${kicad.zones.length}, area K ${sumK.toFixed(3)} O ${sumO.toFixed(3)} (${(((sumO - sumK) / Math.max(sumK, 1e-9)) * 100).toFixed(4)}%), xor ${sumX.toFixed(3)} (${((sumX / Math.max(sumK, 1e-9)) * 100).toFixed(4)}%), worst ${(worst * 100).toFixed(4)}%\n${rows.join('\n')}`,
      );
    }, 600_000);
  }
});
