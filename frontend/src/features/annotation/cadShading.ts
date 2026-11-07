import * as THREE from "three";

export type CadShadingMode = "flat" | "smooth";

const creaseCosine = Math.cos(THREE.MathUtils.degToRad(45));

function createSmoothGeometry(source: THREE.BufferGeometry) {
  const geometry = source.index ? source.toNonIndexed() : source.clone();
  const positions = geometry.getAttribute("position");
  const faceNormals: THREE.Vector3[] = [];
  const adjacentNormals = new Map<string, THREE.Vector3[]>();
  const keys: string[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();

  // 同じ座標に集まる面を調べる。固定幅の丸めを避け、元ファイルの単位に依存させない。
  for (let i = 0; i < positions.count; i += 3) {
    a.fromBufferAttribute(positions, i);
    b.fromBufferAttribute(positions, i + 1);
    c.fromBufferAttribute(positions, i + 2);
    const normal = b.sub(a).cross(c.sub(a)).normalize().clone();
    faceNormals.push(normal);
    for (let corner = i; corner < i + 3; corner++) {
      const key = `${positions.getX(corner)},${positions.getY(corner)},${positions.getZ(corner)}`;
      keys.push(key);
      const normals = adjacentNormals.get(key);
      if (normals) normals.push(normal);
      else adjacentNormals.set(key, [normal]);
    }
  }

  const normals = new Float32Array(positions.count * 3);
  const smoothNormal = new THREE.Vector3();
  for (let i = 0; i < positions.count; i++) {
    smoothNormal.set(0, 0, 0);
    const faceNormal = faceNormals[Math.floor(i / 3)];
    // 45度以上の角をまたいで平均せず、曲面だけを滑らかにつなぐ。
    for (const neighbor of adjacentNormals.get(keys[i])!) {
      if (faceNormal.dot(neighbor) > creaseCosine) smoothNormal.add(neighbor);
    }
    smoothNormal.normalize().toArray(normals, i * 3);
  }
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  return geometry;
}

export function createCadShadingController(model: THREE.Object3D) {
  const entries: {
    mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    original: THREE.BufferGeometry;
    smooth?: THREE.BufferGeometry;
  }[] = [];
  model.traverse((child) => {
    if (
      child instanceof THREE.Mesh &&
      child.userData.cadFormat === "ply" &&
      child.material instanceof THREE.MeshStandardMaterial
    ) {
      entries.push({ mesh: child, original: child.geometry });
    }
  });

  return {
    supported: entries.length > 0,
    setMode(mode: CadShadingMode) {
      for (const entry of entries) {
        // Smooth用の形状は初回だけ作り、別Viewerと共有している形状を変更しない。
        if (mode === "smooth")
          entry.smooth ??= createSmoothGeometry(entry.original);
        entry.mesh.geometry =
          mode === "smooth" ? entry.smooth! : entry.original;
        const flatShading = mode === "flat";
        if (entry.mesh.material.flatShading !== flatShading) {
          entry.mesh.material.flatShading = flatShading;
          entry.mesh.material.needsUpdate = true;
        }
      }
    },
    dispose() {
      for (const entry of entries) {
        // 共有リソースの解放処理へ返す前に、元の形状へ戻す。
        entry.mesh.geometry = entry.original;
        entry.smooth?.dispose();
      }
      entries.length = 0;
    },
  };
}
