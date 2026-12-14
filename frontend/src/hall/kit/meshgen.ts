/**
 * 积木几何生成（纯计算）。
 *
 * 运行时用它拼出 PlayCanvas 网格，导出脚本用同一份数据写 GLB，
 * 两边看到的东西因此完全一致。所有形状都以自身包围盒中心为原点。
 * 支持按画质档位（high / medium / low）降低曲面细分以减少低配顶点开销。
 */
import type { BlockDef, BlockPart, ColliderDef, ShapeKind, Vec3Tuple } from '../types';
import type { MeshDetail } from '../engine/quality';

export interface RawMesh {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
  /** 可选逐顶点 RGBA（0–255），供合批后的多色小人部件使用 */
  colors?: number[];
}

type Mat3 = [number, number, number, number, number, number, number, number, number];

const DEG = Math.PI / 180;

/**
 * 欧拉角（度）→ 旋转矩阵。
 * 与 PlayCanvas 的 setLocalEulerAngles（XYZ）一致：R = Rz·Ry·Rx，
 * 即对向量依次绕 X、Y、Z 轴旋转。
 */
export function eulerToMat3(rx: number, ry: number, rz: number): Mat3 {
  const cx = Math.cos(rx * DEG);
  const sx = Math.sin(rx * DEG);
  const cy = Math.cos(ry * DEG);
  const sy = Math.sin(ry * DEG);
  const cz = Math.cos(rz * DEG);
  const sz = Math.sin(rz * DEG);
  return [
    cz * cy,
    -sz * cx + cz * sy * sx,
    sz * sx + cz * sy * cx,
    sz * cy,
    cz * cx + sz * sy * sx,
    -cz * sx + sz * sy * cx,
    -sy,
    cy * sx,
    cy * cx,
  ];
}

export function mulMat3(a: Mat3, b: Mat3): Mat3 {
  const out = new Array<number>(9) as Mat3;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }
  return out;
}

function applyMat3(m: Mat3, x: number, y: number, z: number): [number, number, number] {
  return [
    m[0] * x + m[1] * y + m[2] * z,
    m[3] * x + m[4] * y + m[5] * z,
    m[6] * x + m[7] * y + m[8] * z,
  ];
}

/** 原地对 RawMesh 应用局部旋转与平移，方便合批 */
export function transformRawMesh(
  mesh: RawMesh,
  pos: Vec3Tuple,
  rot?: Vec3Tuple,
): RawMesh {
  const mat = rot ? eulerToMat3(rot[0], rot[1], rot[2]) : null;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const p = mat
      ? applyMat3(mat, mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2])
      : ([mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]] as [number, number, number]);
    mesh.positions[i] = p[0] + pos[0];
    mesh.positions[i + 1] = p[1] + pos[1];
    mesh.positions[i + 2] = p[2] + pos[2];
    if (mat) {
      const n = applyMat3(mat, mesh.normals[i], mesh.normals[i + 1], mesh.normals[i + 2]);
      mesh.normals[i] = n[0];
      mesh.normals[i + 1] = n[1];
      mesh.normals[i + 2] = n[2];
    }
  }
  return mesh;
}

/** 给 RawMesh 填充统一顶点色（RGBA 0–255） */
export function tintRawMesh(mesh: RawMesh, r: number, g: number, b: number, a = 255): RawMesh {
  const count = mesh.positions.length / 3;
  const colors = new Array<number>(count * 4);
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    colors[o] = r;
    colors[o + 1] = g;
    colors[o + 2] = b;
    colors[o + 3] = a;
  }
  mesh.colors = colors;
  return mesh;
}

interface DetailSubdivisions {
  cylinder: number;
  sphereLat: number;
  sphereLon: number;
  capsuleRings: number;
  capsuleLon: number;
  torusSegments: number;
  torusSides: number;
  roundBoxCap: number;
}

const SUBDIVISIONS: Record<MeshDetail, DetailSubdivisions> = {
  high: {
    cylinder: 24,
    sphereLat: 14,
    sphereLon: 24,
    capsuleRings: 14,
    capsuleLon: 20,
    torusSegments: 32,
    torusSides: 12,
    roundBoxCap: 3,
  },
  medium: {
    cylinder: 16,
    sphereLat: 10,
    sphereLon: 16,
    capsuleRings: 10,
    capsuleLon: 14,
    torusSegments: 20,
    torusSides: 10,
    roundBoxCap: 2,
  },
  low: {
    cylinder: 10,
    sphereLat: 8,
    sphereLon: 12,
    capsuleRings: 6,
    capsuleLon: 10,
    torusSegments: 14,
    torusSides: 8,
    roundBoxCap: 1,
  },
};

class MeshBuilder {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  indices: number[] = [];

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number {
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.uvs.push(u, v);
    return this.positions.length / 3 - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  build(): RawMesh {
    return { positions: this.positions, normals: this.normals, uvs: this.uvs, indices: this.indices };
  }
}

function addBox(mb: MeshBuilder, size: Vec3Tuple, tile: number): void {
  const hx = size[0] / 2;
  const hy = size[1] / 2;
  const hz = size[2] / 2;
  const faces: Array<{ n: Vec3Tuple; u: Vec3Tuple; v: Vec3Tuple; hn: number; hu: number; hv: number }> = [
    { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0], hn: hx, hu: hz, hv: hy },
    { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0], hn: hx, hu: hz, hv: hy },
    { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1], hn: hy, hu: hx, hv: hz },
    { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], hn: hy, hu: hx, hv: hz },
    { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], hn: hz, hu: hx, hv: hy },
    { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0], hn: hz, hu: hx, hv: hy },
  ];
  for (const f of faces) {
    const base = mb.positions.length / 3;
    const corners: Array<[number, number]> = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    for (const [su, sv] of corners) {
      const x = f.n[0] * f.hn + f.u[0] * su * f.hu + f.v[0] * sv * f.hv;
      const y = f.n[1] * f.hn + f.u[1] * su * f.hu + f.v[1] * sv * f.hv;
      const z = f.n[2] * f.hn + f.u[2] * su * f.hu + f.v[2] * sv * f.hv;
      mb.vertex(x, y, z, f.n[0], f.n[1], f.n[2], ((su + 1) * f.hu) / tile, ((sv + 1) * f.hv) / tile);
    }
    mb.tri(base, base + 1, base + 2);
    mb.tri(base, base + 2, base + 3);
  }
}

function addCap(mb: MeshBuilder, radius: number, y: number, up: boolean, tile: number, segments: number): void {
  const center = mb.vertex(0, y, 0, 0, up ? 1 : -1, 0, radius / tile, radius / tile);
  const ring: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;
    ring.push(mb.vertex(x, y, z, 0, up ? 1 : -1, 0, (x + radius) / tile, (z + radius) / tile));
  }
  for (let i = 0; i < segments; i++) {
    if (up) mb.tri(center, ring[i + 1], ring[i]);
    else mb.tri(center, ring[i], ring[i + 1]);
  }
}

function addCylinder(
  mb: MeshBuilder,
  diameter: number,
  height: number,
  tile: number,
  topRadius: number,
  segments: number,
): void {
  const r = diameter / 2;
  const hy = height / 2;
  const slope = (r - topRadius) / height;
  const inv = 1 / Math.sqrt(1 + slope * slope);
  const base = mb.positions.length / 3;
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const u = ((i / segments) * Math.PI * diameter) / tile;
    mb.vertex(c * r, -hy, s * r, c * inv, slope * inv, s * inv, u, 0);
    mb.vertex(c * topRadius, hy, s * topRadius, c * inv, slope * inv, s * inv, u, height / tile);
  }
  for (let i = 0; i < segments; i++) {
    const b0 = base + i * 2;
    const t0 = b0 + 1;
    const b1 = b0 + 2;
    const t1 = b0 + 3;
    mb.tri(b0, t0, t1);
    mb.tri(b0, t1, b1);
  }
  addCap(mb, r, -hy, false, tile, segments);
  if (topRadius > 0.001) addCap(mb, topRadius, hy, true, tile, segments);
}

function addSphere(mb: MeshBuilder, diameter: number, tile: number, lat: number, lon: number): void {
  const r = diameter / 2;
  const base = mb.positions.length / 3;
  for (let j = 0; j <= lat; j++) {
    const theta = (j / lat) * Math.PI;
    const st = Math.sin(theta);
    const ct = Math.cos(theta);
    for (let i = 0; i <= lon; i++) {
      const phi = (i / lon) * Math.PI * 2;
      const nx = st * Math.cos(phi);
      const nz = st * Math.sin(phi);
      mb.vertex(
        nx * r,
        ct * r,
        nz * r,
        nx,
        ct,
        nz,
        ((i / lon) * Math.PI * diameter) / tile,
        ((j / lat) * Math.PI * r) / tile,
      );
    }
  }
  const row = lon + 1;
  for (let j = 0; j < lat; j++) {
    for (let i = 0; i < lon; i++) {
      const a = base + j * row + i;
      const b = a + row;
      mb.tri(a, a + 1, b);
      mb.tri(b, a + 1, b + 1);
    }
  }
}

function addCapsule(
  mb: MeshBuilder,
  diameter: number,
  height: number,
  tile: number,
  rings: number,
  lon: number,
): void {
  const r = diameter / 2;
  const hb = Math.max(0, height / 2 - r);
  const base = mb.positions.length / 3;
  const ringCount = rings + 2;
  for (let k = 0; k < ringCount; k++) {
    const upper = k <= rings / 2;
    const step = upper ? k : k - 1;
    const theta = upper
      ? (step / (rings / 2)) * (Math.PI / 2)
      : Math.PI / 2 + (step / (rings / 2)) * (Math.PI / 2);
    const st = Math.sin(theta);
    const ct = Math.cos(theta);
    const y = ct * r + (upper ? hb : -hb);
    for (let i = 0; i <= lon; i++) {
      const phi = (i / lon) * Math.PI * 2;
      const nx = st * Math.cos(phi);
      const nz = st * Math.sin(phi);
      mb.vertex(nx * r, y, nz * r, nx, ct, nz, ((i / lon) * Math.PI * diameter) / tile, (y + height / 2) / tile);
    }
  }
  const row = lon + 1;
  for (let k = 0; k < ringCount - 1; k++) {
    for (let i = 0; i < lon; i++) {
      const a = base + k * row + i;
      const b = a + row;
      mb.tri(a, a + 1, b);
      mb.tri(b, a + 1, b + 1);
    }
  }
}

/** 圆环默认躺在 XZ 平面 */
function addTorus(
  mb: MeshBuilder,
  ringDiameter: number,
  tubeDiameter: number,
  tile: number,
  segments: number,
  sides: number,
): void {
  const R = ringDiameter / 2;
  const r = tubeDiameter / 2;
  const base = mb.positions.length / 3;
  for (let i = 0; i <= segments; i++) {
    const phi = (i / segments) * Math.PI * 2;
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    for (let j = 0; j <= sides; j++) {
      const theta = (j / sides) * Math.PI * 2;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      mb.vertex(
        (R + r * ct) * cp,
        r * st,
        (R + r * ct) * sp,
        ct * cp,
        st,
        ct * sp,
        ((i / segments) * Math.PI * ringDiameter) / tile,
        ((j / sides) * Math.PI * tubeDiameter) / tile,
      );
    }
  }
  const row = sides + 1;
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < sides; j++) {
      const a = base + i * row + j;
      const b = a + row;
      mb.tri(a, a + 1, b);
      mb.tri(b, a + 1, b + 1);
    }
  }
}

/** 单个形状的网格。tile 为贴图一次重复对应的米数；detail 可按画质降低曲面细分 */
export function shapeMesh(
  shape: ShapeKind,
  size: Vec3Tuple,
  tile: number,
  detail: MeshDetail = 'high',
): RawMesh {
  const sub = SUBDIVISIONS[detail];
  const mb = new MeshBuilder();
  switch (shape) {
    case 'box':
      addBox(mb, size, tile);
      break;
    case 'cylinder':
      addCylinder(mb, size[0], size[1], tile, size[0] / 2, sub.cylinder);
      break;
    case 'cone':
      addCylinder(mb, size[0], size[1], tile, 0, sub.cylinder);
      break;
    case 'sphere':
      addSphere(mb, size[0], tile, sub.sphereLat, sub.sphereLon);
      break;
    case 'capsule':
      addCapsule(mb, size[0], size[1], tile, sub.capsuleRings, sub.capsuleLon);
      break;
    case 'torus':
      addTorus(mb, size[0], size[1], tile, sub.torusSegments, sub.torusSides);
      break;
  }
  return mb.build();
}

/**
 * 圆角长方体：size 是外包围盒尺寸，radius 是圆角半径。
 * detail 可按画质限制圆角细分。
 */
export function roundBoxMesh(
  size: Vec3Tuple,
  radius: number,
  tile: number,
  segments = 3,
  detail: MeshDetail = 'high',
): RawMesh {
  const seg = Math.max(1, Math.min(segments, SUBDIVISIONS[detail].roundBoxCap));
  const hx = size[0] / 2;
  const hy = size[1] / 2;
  const hz = size[2] / 2;
  const r = Math.max(0.0005, Math.min(radius, hx, hy, hz));
  const mb = new MeshBuilder();

  const axisCoords = (half: number): number[] => {
    const inner = half - r;
    const coords: number[] = [];
    for (let i = 0; i <= seg; i++) {
      coords.push(-inner - r * Math.tan((Math.PI / 4) * (1 - i / seg)));
    }
    for (let i = seg; i >= 0; i--) {
      coords.push(inner + r * Math.tan((Math.PI / 4) * (1 - i / seg)));
    }
    return coords;
  };
  const inner = [hx - r, hy - r, hz - r];

  const faces: Array<{ n: Vec3Tuple; u: Vec3Tuple; v: Vec3Tuple; hn: number; hu: number; hv: number }> = [
    { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0], hn: hx, hu: hz, hv: hy },
    { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0], hn: hx, hu: hz, hv: hy },
    { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1], hn: hy, hu: hx, hv: hz },
    { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], hn: hy, hu: hx, hv: hz },
    { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], hn: hz, hu: hx, hv: hy },
    { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0], hn: hz, hu: hx, hv: hy },
  ];

  for (const f of faces) {
    const cu = axisCoords(f.hu);
    const cv = axisCoords(f.hv);
    const base = mb.positions.length / 3;
    for (const sv of cv) {
      for (const su of cu) {
        const p = [
          f.n[0] * f.hn + f.u[0] * su + f.v[0] * sv,
          f.n[1] * f.hn + f.u[1] * su + f.v[1] * sv,
          f.n[2] * f.hn + f.u[2] * su + f.v[2] * sv,
        ];
        const core = [
          Math.max(-inner[0], Math.min(inner[0], p[0])),
          Math.max(-inner[1], Math.min(inner[1], p[1])),
          Math.max(-inner[2], Math.min(inner[2], p[2])),
        ];
        let dx = p[0] - core[0];
        let dy = p[1] - core[1];
        let dz = p[2] - core[2];
        const len = Math.hypot(dx, dy, dz);
        if (len > 1e-6) {
          dx /= len;
          dy /= len;
          dz /= len;
        } else {
          dx = f.n[0];
          dy = f.n[1];
          dz = f.n[2];
        }
        mb.vertex(
          core[0] + dx * r,
          core[1] + dy * r,
          core[2] + dz * r,
          dx,
          dy,
          dz,
          (su + f.hu) / tile,
          (sv + f.hv) / tile,
        );
      }
    }
    const row = cu.length;
    for (let j = 0; j < cv.length - 1; j++) {
      for (let i = 0; i < row - 1; i++) {
        const a = base + j * row + i;
        mb.tri(a, a + 1, a + row + 1);
        mb.tri(a, a + row + 1, a + row);
      }
    }
  }
  return mb.build();
}

/**
 * 朝 +Z 的矩形面片，UV 铺满 0–1（图片顶部在 +Y）。
 * 用于画心、铭牌这类整张贴图的面。
 */
export function quadMesh(width: number, height: number, repeatU = 1, repeatV = 1): RawMesh {
  const hw = width / 2;
  const hh = height / 2;
  return {
    positions: [-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    uvs: [0, repeatV, repeatU, repeatV, repeatU, 0, 0, 0],
    indices: [0, 1, 2, 0, 2, 3],
  };
}

export function mergeMeshes(meshes: RawMesh[]): RawMesh {
  const hasColors = meshes.some((m) => Boolean(m.colors));
  const out: RawMesh = {
    positions: [],
    normals: [],
    uvs: [],
    indices: [],
    ...(hasColors ? { colors: [] } : {}),
  };
  for (const mesh of meshes) {
    const offset = out.positions.length / 3;
    for (const v of mesh.positions) out.positions.push(v);
    for (const v of mesh.normals) out.normals.push(v);
    for (const v of mesh.uvs) out.uvs.push(v);
    for (const i of mesh.indices) out.indices.push(i + offset);
    if (hasColors && out.colors) {
      if (mesh.colors) {
        for (const c of mesh.colors) out.colors.push(c);
      } else {
        const count = mesh.positions.length / 3;
        for (let k = 0; k < count; k++) out.colors.push(255, 255, 255, 255);
      }
    }
  }
  return out;
}

/** 把部件的局部变换烘焙进网格，并按 role 分组 */
export function buildBlockMeshes(
  block: BlockDef,
  tileOf: (part: BlockPart) => number,
  detail: MeshDetail = 'high',
): Array<{ role: BlockPart['role']; mesh: RawMesh }> {
  const groups = new Map<string, RawMesh[]>();
  for (const part of block.parts) {
    const mesh = shapeMesh(part.shape, part.size, tileOf(part), detail);
    transformRawMesh(mesh, part.pos, part.rot);
    const list = groups.get(part.role);
    if (list) list.push(mesh);
    else groups.set(part.role, [mesh]);
  }
  return [...groups.entries()].map(([role, meshes]) => ({
    role: role as BlockPart['role'],
    mesh: mergeMeshes(meshes),
  }));
}

/** 把一组积木摆放合并成「每个角色一个网格」的几何 + 世界坐标碰撞体 */
export function buildSceneGeometry(
  placements: Array<{ block: BlockDef; pos: Vec3Tuple; rotY?: number }>,
  tileOf: (part: BlockPart) => number,
  detail: MeshDetail = 'high',
): {
  groups: Array<{ role: BlockPart['role']; mesh: RawMesh }>;
  colliders: Array<{ def: ColliderDef; pos: Vec3Tuple; rot: Vec3Tuple }>;
} {
  const perRole = new Map<string, RawMesh[]>();
  const colliders: Array<{ def: ColliderDef; pos: Vec3Tuple; rot: Vec3Tuple }> = [];

  for (const placement of placements) {
    const yaw = eulerToMat3(0, placement.rotY ?? 0, 0);
    for (const { role, mesh } of buildBlockMeshes(placement.block, tileOf, detail)) {
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const p = applyMat3(yaw, mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]);
        mesh.positions[i] = p[0] + placement.pos[0];
        mesh.positions[i + 1] = p[1] + placement.pos[1];
        mesh.positions[i + 2] = p[2] + placement.pos[2];
        const n = applyMat3(yaw, mesh.normals[i], mesh.normals[i + 1], mesh.normals[i + 2]);
        mesh.normals[i] = n[0];
        mesh.normals[i + 1] = n[1];
        mesh.normals[i + 2] = n[2];
      }
      const list = perRole.get(role);
      if (list) list.push(mesh);
      else perRole.set(role, [mesh]);
    }
    for (const def of placement.block.colliders ?? []) {
      const p = applyMat3(yaw, def.pos[0], def.pos[1], def.pos[2]);
      colliders.push({
        def,
        pos: [p[0] + placement.pos[0], p[1] + placement.pos[1], p[2] + placement.pos[2]],
        rot: [0, placement.rotY ?? 0, 0],
      });
    }
  }

  return {
    groups: [...perRole.entries()].map(([role, meshes]) => ({
      role: role as BlockPart['role'],
      mesh: mergeMeshes(meshes),
    })),
    colliders,
  };
}
