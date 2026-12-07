// oracle 測試共用的輔助函式（複製專案、載入設計、12 個官方示範專案清單）。
import { LibTable, ProjectDoc, SchematicDoc } from '@webos/eda-core';
import { fs, path } from '@webos/eda-core/testing/env';
import { loadDesign, netclassNamesFromProject, type Design, type ErcContext } from './index';

export const read = (f: string): string => fs.readFileSync(f, 'utf8');
export const exists = (f: string): boolean => fs.existsSync(f);

/** 只複製專案頂層的原理圖、專案檔、庫表與庫目錄（不複製電路板與 3D 模型）。 */
export function copyProject(src: string, dst: string): void {
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    // 庫表指到的目錄要存在，footprint_link_issues 才不會報「庫不存在」；3D 模型目錄不需要
    if (e.isDirectory() && !/3d|shapes/i.test(e.name)) fs.cpSync(path.join(src, e.name), path.join(dst, e.name), { recursive: true });
    else if (e.isFile() && (/\.(kicad_sch|kicad_pro|kicad_sym|kicad_wks)$/.test(e.name) || e.name === 'sym-lib-table' || e.name === 'fp-lib-table')) fs.copyFileSync(path.join(src, e.name), path.join(dst, e.name));
  }
}

export function loadFrom(dir: string, rootFile: string): { design: Design; project?: ProjectDoc; context: ErcContext } {
  const cache = new Map<string, SchematicDoc | undefined>();
  const load = (f: string): SchematicDoc | undefined => {
    if (!cache.has(f)) cache.set(f, exists(path.join(dir, f)) ? SchematicDoc.parse(read(path.join(dir, f))) : undefined);
    return cache.get(f);
  };
  const proPath = path.join(dir, rootFile.replace(/\.kicad_sch$/, '.kicad_pro'));
  const project = exists(proPath) ? ProjectDoc.parse(read(proPath)) : undefined;
  const names = (f: string): Set<string> => (exists(path.join(dir, f)) ? new Set(LibTable.parse(read(path.join(dir, f))).entries().map((e) => e.name)) : new Set());
  return {
    design: loadDesign(load(rootFile)!, load, { rootFile, project }),
    project,
    context: { symLibs: names('sym-lib-table'), fpLibs: names('fp-lib-table'), annotationChecks: false, textVariables: new Map(project?.textVariables() ?? []), netclasses: netclassNamesFromProject(project) },
  };
}

export const PROJECTS = [
  'complex_hierarchy/complex_hierarchy',
  'ecc83/ecc83-pp',
  'interf_u/interf_u',
  'kit-dev-coldfire-xilinx_5213/kit-dev-coldfire-xilinx_5213',
  'multichannel/multichannel_mixer',
  'openair-max/One-Air-Max',
  'pic_programmer/pic_programmer',
  'stickhub/StickHub',
  'tiny_tapeout/tinytapeout-demo',
  'video/video',
  'cm5_minima/CM5_MINIMA_3',
  'simulation/subsheets/mainsheet',
];
