import fs from 'node:fs';
import path from 'node:path';
import { ProjectDoc, SchematicDoc, LibTable } from '@webos/eda-core';
import { loadDesign } from '../index.ts';

/** 載入專案目錄中的根圖與子圖（含 .kicad_pro、庫表）。 */
export function loadProject(dir, rootFile) {
  const cache = new Map();
  const load = (f) => {
    if (!cache.has(f)) {
      const p = path.join(dir, f);
      cache.set(f, fs.existsSync(p) ? SchematicDoc.parse(fs.readFileSync(p, 'utf8')) : undefined);
    }
    return cache.get(f);
  };
  const proPath = path.join(dir, rootFile.replace(/\.kicad_sch$/, '.kicad_pro'));
  const project = fs.existsSync(proPath) ? ProjectDoc.parse(fs.readFileSync(proPath, 'utf8')) : undefined;
  const design = loadDesign(load(rootFile), load, { rootFile, project });
  const libNames = (f) => {
    const p = path.join(dir, f);
    return fs.existsSync(p) ? new Set(LibTable.parse(fs.readFileSync(p, 'utf8')).entries().map((e) => e.name)) : new Set();
  };
  const context = { symLibs: libNames('sym-lib-table'), fpLibs: libNames('fp-lib-table'), annotationChecks: false, textVariables: new Map(project?.textVariables() ?? []) };
  return { design, project, context };
}
