import * as THREE from "three";
import { CadModelLoader, disposeCadObject } from "./cadModelResources";

// 面積に比例してモデル表面を選び、メッシュの頂点密度による偏りを避ける。
export async function sampleCadSurface(
  url: string,
  count = 20000,
  signal?: AbortSignal,
): Promise<Float32Array> {
  const model = (await new CadModelLoader().loadAsync(url)).scene;
  try {
    model.updateMatrixWorld(true);
    const triangles: {
      a: THREE.Vector3;
      b: THREE.Vector3;
      c: THREE.Vector3;
      normal: THREE.Vector3;
      cumulative: number;
    }[] = [];
    let area = 0;
    const meshes: THREE.Mesh[] = [];
    model.traverse((object) => {
      if (object instanceof THREE.Mesh) meshes.push(object);
    });
    for (const mesh of meshes) {
      if (signal?.aborted) throw new Error("Cancelled");
      const position = mesh.geometry.getAttribute("position");
      if (!position) continue;
      const index = mesh.geometry.getIndex();
      const vertexCount = index ? index.count : position.count;
      for (let i = 0; i + 2 < vertexCount; i += 3) {
        const vertex = (offset: number) =>
          new THREE.Vector3()
            .fromBufferAttribute(
              position,
              index ? index.getX(i + offset) : i + offset,
            )
            .applyMatrix4(mesh.matrixWorld);
        const a = vertex(0),
          b = vertex(1),
          c = vertex(2);
        const normal = new THREE.Vector3().crossVectors(
          b.clone().sub(a),
          c.clone().sub(a),
        );
        const triangleArea = normal.length() / 2;
        if (Number.isFinite(triangleArea) && triangleArea > 1e-12) {
          area += triangleArea;
          triangles.push({
            a,
            b,
            c,
            normal: normal.normalize(),
            cumulative: area,
          });
        }
        if (triangles.length > 1_000_000)
          throw new Error(
            "CAD mesh is too large for full-surface ICP (maximum 1,000,000 triangles).",
          );
        if (i > 0 && i % 30000 === 0) {
          if (signal?.aborted) throw new Error("Cancelled");
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }
    }
    if (!triangles.length || !Number.isFinite(area))
      throw new Error("CAD mesh has no usable triangles.");
    const output = new Float32Array(count * 6);
    const fraction = (n: number) => n - Math.floor(n);
    for (let i = 0; i < count; i++) {
      const wanted = (area * (i + 0.5)) / count;
      let low = 0,
        high = triangles.length - 1;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (triangles[mid].cumulative < wanted) low = mid + 1;
        else high = mid;
      }
      const t = triangles[low];
      const u = Math.sqrt(fraction((i + 1) * 0.754877666));
      const v = fraction((i + 1) * 0.569840296);
      const p = t.a
        .clone()
        .multiplyScalar(1 - u)
        .addScaledVector(t.b, u * (1 - v))
        .addScaledVector(t.c, u * v);
      output.set([p.x, p.y, p.z, t.normal.x, t.normal.y, t.normal.z], i * 6);
    }
    return output;
  } finally {
    disposeCadObject(model);
  }
}
