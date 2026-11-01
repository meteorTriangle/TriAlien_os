// 轉換器與 GLB 寫入器共用的中介格式。座標單位一律是 mm，座標軸沿用來源檔（STEP／KiCad WRL 皆為 Z 向上）。

export type Vec3 = [number, number, number];
/** 欄優先（column-major）的 4x4 矩陣，與 glTF／three.js 相同。 */
export type Mat4 = number[];

export interface Material3D {
  name?: string;
  /** 線性 RGB（0–1）＋ alpha；與 glTF baseColorFactor 相同。 */
  baseColor: [number, number, number, number];
  metallic?: number;
  roughness?: number;
}

export interface MeshPart {
  name: string;
  /** xyz 三元組。 */
  positions: Float32Array;
  /** 與 positions 等長；沒有時由檢視器依幾何計算。 */
  normals?: Float32Array;
  /** 三角形索引。 */
  indices: Uint32Array;
  material: Material3D;
}

export interface SceneNode {
  name: string;
  matrix?: Mat4;
  /** `Model3D.meshes` 的索引。 */
  meshes?: number[];
  children?: SceneNode[];
}

export interface Model3D {
  name?: string;
  meshes: MeshPart[];
  root: SceneNode;
}

export const DEFAULT_MATERIAL: Material3D = { name: 'default', baseColor: [0.8, 0.8, 0.8, 1], metallic: 0, roughness: 0.6 };

export interface ModelStats {
  meshes: number;
  vertices: number;
  triangles: number;
  nodes: number;
  materials: number;
}

export function modelStats(m: Model3D): ModelStats {
  let vertices = 0;
  let triangles = 0;
  const mats = new Set<string>();
  for (const p of m.meshes) {
    vertices += p.positions.length / 3;
    triangles += p.indices.length / 3;
    mats.add(JSON.stringify(p.material));
  }
  let nodes = 0;
  const walk = (n: SceneNode) => {
    nodes++;
    n.children?.forEach(walk);
  };
  walk(m.root);
  return { meshes: m.meshes.length, vertices, triangles, nodes, materials: mats.size };
}
