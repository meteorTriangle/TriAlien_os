// 測試用的 AP214 STEP 產生器（手寫、無依賴）：多面體實體 ＋ 顏色。產生的檔案可被 OpenCascade 讀取；
// 用於單元測試的小型夾具與大型合成檔（效能測試）。不屬於執行期 API。
export type Rgb = [number, number, number];

export interface Solid {
  name: string;
  /** STEP 內的顏色值（0–1）。 */
  color?: Rgb;
  vertices: Array<[number, number, number]>;
  /** 每個面的頂點索引，從外側看為逆時針。 */
  faces: number[][];
}

export function boxSolid(name: string, x: number, y: number, z: number, dx: number, dy: number, dz: number, color?: Rgb): Solid {
  const v: Solid['vertices'] = [
    [x, y, z], [x + dx, y, z], [x + dx, y + dy, z], [x, y + dy, z],
    [x, y, z + dz], [x + dx, y, z + dz], [x + dx, y + dy, z + dz], [x, y + dy, z + dz],
  ];
  return { name, color, vertices: v, faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]] };
}

/** 正 N 邊形柱（沿 Z）。 */
export function prismSolid(name: string, cx: number, cy: number, z: number, radius: number, height: number, sides: number, color?: Rgb): Solid {
  const vertices: Solid['vertices'] = [];
  for (let i = 0; i < sides; i++) {
    const a = (2 * Math.PI * i) / sides;
    vertices.push([cx + radius * Math.cos(a), cy + radius * Math.sin(a), z]);
  }
  for (let i = 0; i < sides; i++) vertices.push([vertices[i]![0], vertices[i]![1], z + height]);
  const faces: number[][] = [Array.from({ length: sides }, (_, i) => sides - 1 - i), Array.from({ length: sides }, (_, i) => sides + i)];
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    faces.push([i, j, sides + j, sides + i]);
  }
  return { name, color, vertices, faces };
}

const f = (n: number) => {
  const s = (Math.abs(n) < 1e-12 ? 0 : Number(n.toPrecision(10))).toString();
  return s.replace(/^(-?\d+)(e|$)/, '$1.$2').toUpperCase();
};

/** 產生 STEP 文字。 */
export function writeStep(solids: Solid[], productName = 'part'): string {
  const out: string[] = [];
  let id = 0;
  const add = (body: string): number => {
    out.push(`#${++id}=${body};`);
    return id;
  };
  const ref = (n: number) => `#${n}`;
  const refs = (a: number[]) => `(${a.map(ref).join(',')})`;
  const dir = (v: number[]) => {
    const l = Math.hypot(v[0]!, v[1]!, v[2]!) || 1;
    return add(`DIRECTION('',(${f(v[0]! / l)},${f(v[1]! / l)},${f(v[2]! / l)}))`);
  };

  const appCtx = add("APPLICATION_CONTEXT('core data for automotive mechanical design processes')");
  add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2010,${ref(appCtx)})`);
  const prodCtx = add(`PRODUCT_CONTEXT(' ',${ref(appCtx)},'mechanical')`);
  const prod = add(`PRODUCT('${productName}','${productName}',' ',(${ref(prodCtx)}))`);
  const pdf = add(`PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE(' ',' ',${ref(prod)},.NOT_KNOWN.)`);
  const pdc = add(`PRODUCT_DEFINITION_CONTEXT('part definition',${ref(appCtx)},'design')`);
  const pd = add(`PRODUCT_DEFINITION(' ','',${ref(pdf)},${ref(pdc)})`);
  const pds = add(`PRODUCT_DEFINITION_SHAPE('','',${ref(pd)})`);

  const lenUnit = add('(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))');
  const angUnit = add('(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))');
  const solUnit = add('(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())');
  const unc = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-005),${ref(lenUnit)},'DISTANCE_ACCURACY_VALUE','')`);
  const ctx = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${ref(unc)})) GLOBAL_UNIT_ASSIGNED_CONTEXT((${ref(lenUnit)},${ref(angUnit)},${ref(solUnit)})) REPRESENTATION_CONTEXT('${productName}','TOP_LEVEL_ASSEMBLY_PART'))`);

  const origin = add("CARTESIAN_POINT('',(0.,0.,0.))");
  const zdir = dir([0, 0, 1]);
  const xdir = dir([1, 0, 0]);
  const axis0 = add(`AXIS2_PLACEMENT_3D('',${ref(origin)},${ref(zdir)},${ref(xdir)})`);

  const breps: number[] = [];
  const styled: number[] = [];
  for (const s of solids) {
    const vpts = s.vertices.map((p) => add(`CARTESIAN_POINT('',(${f(p[0])},${f(p[1])},${f(p[2])}))`));
    const vtx = vpts.map((p) => add(`VERTEX_POINT('',${ref(p)})`));
    const edges = new Map<string, number>();
    const edgeFor = (a: number, b: number): [number, boolean] => {
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const key = `${lo}:${hi}`;
      let e = edges.get(key);
      if (e === undefined) {
        const pa = s.vertices[lo]!;
        const pb = s.vertices[hi]!;
        const d = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
        const vec = add(`VECTOR('',${ref(dir(d))},${f(Math.hypot(d[0]!, d[1]!, d[2]!))})`);
        const line = add(`LINE('',${ref(vpts[lo]!)},${ref(vec)})`);
        e = add(`EDGE_CURVE('',${ref(vtx[lo]!)},${ref(vtx[hi]!)},${ref(line)},.T.)`);
        edges.set(key, e);
      }
      return [e, a < b];
    };
    const faceIds = s.faces.map((vi) => {
      const p0 = s.vertices[vi[0]!]!;
      const p1 = s.vertices[vi[1]!]!;
      const p2 = s.vertices[vi[2]!]!;
      const u = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
      const w = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
      const n = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
      const plane = add(`PLANE('',${ref(add(`AXIS2_PLACEMENT_3D('',${ref(vpts[vi[0]!]!)},${ref(dir(n))},${ref(dir(u))})`))})`);
      const oriented = vi.map((a, k) => {
        const [e, fwd] = edgeFor(a, vi[(k + 1) % vi.length]!);
        return add(`ORIENTED_EDGE('',*,*,${ref(e)},${fwd ? '.T.' : '.F.'})`);
      });
      const loop = add(`EDGE_LOOP('',${refs(oriented)})`);
      const bound = add(`FACE_OUTER_BOUND('',${ref(loop)},.T.)`);
      return add(`ADVANCED_FACE('',(${ref(bound)}),${ref(plane)},.T.)`);
    });
    const shell = add(`CLOSED_SHELL('',${refs(faceIds)})`);
    const brep = add(`MANIFOLD_SOLID_BREP('${s.name}',${ref(shell)})`);
    breps.push(brep);
    if (s.color) {
      const col = add(`COLOUR_RGB('',${f(s.color[0])},${f(s.color[1])},${f(s.color[2])})`);
      const fill = add(`FILL_AREA_STYLE_COLOUR('',${ref(col)})`);
      const fas = add(`FILL_AREA_STYLE('',(${ref(fill)}))`);
      const sfa = add(`SURFACE_STYLE_FILL_AREA(${ref(fas)})`);
      const ssd = add(`SURFACE_SIDE_STYLE('',(${ref(sfa)}))`);
      const ssu = add(`SURFACE_STYLE_USAGE(.BOTH.,${ref(ssd)})`);
      const psa = add(`PRESENTATION_STYLE_ASSIGNMENT((${ref(ssu)}))`);
      styled.push(add(`STYLED_ITEM('',(${ref(psa)}),${ref(brep)})`));
    }
  }
  const shapeRep = add(`ADVANCED_BREP_SHAPE_REPRESENTATION('${productName}',(${[axis0, ...breps].map(ref).join(',')}),${ref(ctx)})`);
  add(`SHAPE_DEFINITION_REPRESENTATION(${ref(pds)},${ref(shapeRep)})`);
  if (styled.length) add(`MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',${refs(styled)},${ref(ctx)})`);

  return `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((''),'2;1');\nFILE_NAME('${productName}.step','2024-01-01T00:00:00',(''),(''),'webos-model3d testgen','','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 3 1 1 1 }'));\nENDSEC;\nDATA;\n${out.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`;
}

/** 合成大型 STEP：由 count 個彩色多邊形柱（sides 邊）排成格狀，約 count×(sides+2) 個面。 */
export function syntheticStep(count: number, sides = 12): string {
  const solids: Solid[] = [];
  const cols = Math.ceil(Math.sqrt(count));
  const palette: Rgb[] = [[0.8, 0.1, 0.1], [0.1, 0.6, 0.2], [0.2, 0.3, 0.9], [0.9, 0.8, 0.1], [0.5, 0.5, 0.5]];
  for (let i = 0; i < count; i++) {
    solids.push(prismSolid(`p${i}`, (i % cols) * 3, Math.floor(i / cols) * 3, 0, 1, 1 + (i % 5) * 0.3, sides, palette[i % palette.length]));
  }
  return writeStep(solids, 'synthetic');
}
