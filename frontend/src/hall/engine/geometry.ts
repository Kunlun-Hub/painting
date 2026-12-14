/**
 * PlayCanvas 网格与渲染实体的小工具。
 */
import * as pc from 'playcanvas';
import type { RawMesh } from '../kit/meshgen';

export function meshFromRaw(device: pc.GraphicsDevice, raw: RawMesh): pc.Mesh {
  const mesh = new pc.Mesh(device);
  mesh.setPositions(raw.positions);
  mesh.setNormals(raw.normals);
  mesh.setUvs(0, raw.uvs);
  if (raw.colors) {
    mesh.setColors32(raw.colors);
  }
  mesh.setIndices(raw.indices);
  mesh.update(pc.PRIMITIVE_TRIANGLES);
  return mesh;
}

export interface RenderOptions {
  castShadows?: boolean;
  receiveShadows?: boolean;
}

export function meshEntity(
  name: string,
  mesh: pc.Mesh,
  material: pc.Material,
  opts: RenderOptions = {},
): pc.Entity {
  const entity = new pc.Entity(name);
  entity.addComponent('render', {
    meshInstances: [new pc.MeshInstance(mesh, material)],
    castShadows: opts.castShadows ?? true,
    receiveShadows: opts.receiveShadows ?? true,
  });
  return entity;
}
