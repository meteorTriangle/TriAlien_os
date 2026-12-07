import { buildSchConnectivity, type SchConnectivity } from '@webos/eda-core';
import type { Design } from './design';

/** 連通性（eda-core，已與 kicad-cli 比對）；`includeOffBoard` 預設 false，與 kicad-cli 網表一致。 */
export function designConnectivity(design: Design, opts: { includeOffBoard?: boolean } = {}): SchConnectivity {
  return buildSchConnectivity(design.root, { loadSheet: design.loadSheet, projectName: design.projectName, includeOffBoard: opts.includeOffBoard });
}
