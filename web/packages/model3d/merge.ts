// 把同一節點底下材質相同的 mesh 合併成一個（大幅減少 draw call；KiCad 的 .wrl 每個 Shape 都是獨立 mesh）。
import type { MeshPart, Model3D, SceneNode } from './mesh';

// 有法線與沒有法線（平面著色）的不合併：合併後只能全有或全無。
const keyOf = (p: MeshPart) => `${p.material.baseColor.join(',')}|${p.material.metallic ?? 0}|${p.material.roughness ?? 0.6}|${p.material.name ?? ''}|${p.normals ? 'n' : 'flat'}`;

function concat(parts: MeshPart[], name: string): MeshPart {
  let v = 0;
  let i = 0;
  const withNormals = parts.every((p) => p.normals);
  for (const p of parts) {
    v += p.positions.length;
    i += p.indices.length;
  }
  const positions = new Float32Array(v);
  const normals = withNormals ? new Float32Array(v) : undefined;
  const indices = new Uint32Array(i);
  let vo = 0;
  let io = 0;
  for (const p of parts) {
    positions.set(p.positions, vo);
    normals?.set(p.normals!, vo);
    const base = vo / 3;
    for (let k = 0; k < p.indices.length; k++) indices[io + k] = p.indices[k]! + base;
    vo += p.positions.length;
    io += p.indices.length;
  }
  return { name, positions, normals, indices, material: parts[0]!.material };
}

/**
 * 每個節點：自己的 meshes 與「沒有子節點、沒有矩陣」的葉節點的 meshes，依材質分組合併。
 * 有矩陣的節點（Transform）保持獨立，不會把座標系不同的幾何混在一起。
 */
export function mergeByMaterial(model: Model3D): Model3D {
  const out: MeshPart[] = [];
  const visit = (n: SceneNode, depth: number): SceneNode => {
    if (depth > 512) throw new RangeError('scene graph too deep');
    const own: MeshPart[] = (n.meshes ?? []).map((i) => model.meshes[i]!);
    const kids: SceneNode[] = [];
    for (const c of n.children ?? []) {
      if (!c.children?.length && !c.matrix && c.meshes?.length) own.push(...c.meshes.map((i) => model.meshes[i]!));
      else if (!c.children?.length && !c.matrix && !c.meshes?.length) continue;
      else kids.push(visit(c, depth + 1));
    }
    const groups = new Map<string, MeshPart[]>();
    for (const p of own) {
      const k = keyOf(p);
      const g = groups.get(k);
      if (g) g.push(p);
      else groups.set(k, [p]);
    }
    const ids: number[] = [];
    for (const g of groups.values()) {
      out.push(g.length === 1 ? g[0]! : concat(g, g[0]!.material.name ?? 'merged'));
      ids.push(out.length - 1);
    }
    const node: SceneNode = { name: n.name };
    if (n.matrix) node.matrix = n.matrix;
    if (ids.length) node.meshes = ids;
    if (kids.length) node.children = kids;
    return node;
  };
  const root = visit(model.root, 0);
  return { name: model.name, meshes: out, root };
}
