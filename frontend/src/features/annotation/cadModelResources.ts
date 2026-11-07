import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";
import { cadFormat, cadScaleError, type CadFormat } from "./cadLibrary.ts";
import { validatePlyFaces } from "./cadPlyValidation.ts";

const sharedGeometries = new WeakSet<THREE.BufferGeometry>();
const releases = new WeakMap<THREE.Object3D, () => void>();
const disposed = new WeakSet<THREE.Object3D>();

function disposeBase(model: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  model.traverse((object) => {
    if (!(
      object instanceof THREE.Mesh ||
      object instanceof THREE.Line ||
      object instanceof THREE.Points
    ))
      return;
    geometries.add(object.geometry);
    for (const material of Array.isArray(object.material)
      ? object.material
      : [object.material]) {
      materials.add(material);
      for (const value of Object.values(material))
        if (value instanceof THREE.Texture) textures.add(value);
    }
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
  textures.forEach((texture) => {
    texture.dispose();
    if (
      typeof ImageBitmap !== "undefined" &&
      texture.image instanceof ImageBitmap
    )
      texture.image.close();
  });
}

// 同じモデルを複数のViewerやインスタンスで使っても、取得と形状の展開は共有する。
export function createCadModelPool(
  load: (url: string) => Promise<THREE.Object3D>,
) {
  const entries = new Map<
    string,
    { users: number; promise: Promise<THREE.Object3D> }
  >();
  return async (url: string): Promise<THREE.Object3D> => {
    let entry = entries.get(url);
    if (!entry) {
      entry = { users: 0, promise: load(url) };
      entries.set(url, entry);
    }
    const current = entry;
    current.users += 1;
    let base: THREE.Object3D;
    try {
      base = await current.promise;
    } catch (error) {
      current.users -= 1;
      if (current.users === 0 && entries.get(url) === current)
        entries.delete(url);
      throw error;
    }
    let model: THREE.Object3D;
    try {
      model = clone(base);
      model.traverse((object) => {
        if (!(
          object instanceof THREE.Mesh ||
          object instanceof THREE.Line ||
          object instanceof THREE.Points
        ))
          return;
        sharedGeometries.add(object.geometry);
        // 形状とテクスチャを共有し、透明度などの表示設定は各表示で独立させる。
        object.material = Array.isArray(object.material)
          ? object.material.map((material) => material.clone())
          : object.material.clone();
      });
    } catch (error) {
      current.users -= 1;
      if (current.users === 0) {
        entries.delete(url);
        disposeBase(base);
      }
      throw error;
    }
    releases.set(model, () => {
      current.users -= 1;
      if (current.users === 0) {
        entries.delete(url);
        disposeBase(base);
      }
    });
    return model;
  };
}

// 最後の表示が不要になった時点で、共有形状・テクスチャも解放する。
export function disposeCadObject(object: THREE.Object3D) {
  const callbacks: Array<() => void> = [];
  const materials = new Set<THREE.Material>();
  object.traverse((child) => {
    if (disposed.has(child)) return;
    disposed.add(child);
    const release = releases.get(child);
    if (release) {
      callbacks.push(release);
      releases.delete(child);
    }
    if (!(
      child instanceof THREE.Mesh ||
      child instanceof THREE.Line ||
      child instanceof THREE.Points
    ))
      return;
    if (!sharedGeometries.has(child.geometry)) child.geometry.dispose();
    for (const material of Array.isArray(child.material)
      ? child.material
      : [child.material])
      materials.add(material);
    if (child instanceof THREE.SkinnedMesh) child.skeleton.dispose();
  });
  materials.forEach((material) => material.dispose());
  callbacks.forEach((release) => release());
}

type CadSource = { format: CadFormat; scaleMm: number };
// 一時URLには拡張子がないため、登録時の形式と倍率をURLに対応付ける。
const sources = new Map<string, CadSource>();

export function registerCadSource(url: string, source: CadSource) {
  const error = cadScaleError(source.scaleMm);
  if (error) throw new Error(error);
  sources.set(url, { ...source });
}

export function unregisterCadSource(url: string) {
  sources.delete(url);
}

export function parseCadMesh(data: ArrayBuffer, format: "stl" | "ply") {
  if (format === "ply") validatePlyFaces(data);
  const geometry =
    format === "stl"
      ? new STLLoader().parse(data)
      : new PLYLoader().parse(data);
  try {
    // PLYの整数・倍精度座標も、WebGLで描画できる単精度座標に統一する。
    const positions = geometry.getAttribute("position");
    if (!positions || positions.count === 0)
      throw new Error("The CAD model has no vertices.");
    const values = new Float32Array(positions.count * 3);
    for (let i = 0; i < positions.count; i++) {
      values[i * 3] = positions.getX(i);
      values[i * 3 + 1] = positions.getY(i);
      values[i * 3 + 2] = positions.getZ(i);
    }
    geometry.setAttribute("position", new THREE.BufferAttribute(values, 3));
    const colors = geometry.getAttribute("color");
    if (colors) {
      if (colors.count !== positions.count)
        throw new Error("The CAD model has invalid vertex colors.");
      const colorValues = new Float32Array(colors.count * 3);
      for (let i = 0; i < colors.count; i++) {
        colorValues[i * 3] = colors.getX(i);
        colorValues[i * 3 + 1] = colors.getY(i);
        colorValues[i * 3 + 2] = colors.getZ(i);
      }
      geometry.setAttribute("color", new THREE.BufferAttribute(colorValues, 3));
    }
    // STLの面の法線とPLYの滑らかな頂点法線を保ち、不足・不正な場合だけ再計算する。
    const normals = geometry.getAttribute("normal");
    let validNormals = normals?.count === positions.count;
    const normalValues = new Float32Array(values.length);
    if (normals && validNormals) {
      for (let i = 0; i < normals.count; i++) {
        const normal = new THREE.Vector3(
          normals.getX(i),
          normals.getY(i),
          normals.getZ(i),
        );
        if (!Number.isFinite(normal.lengthSq()) || normal.lengthSq() === 0) {
          validNormals = false;
          break;
        }
        normal.normalize().toArray(normalValues, i * 3);
      }
    }
    if (validNormals)
      geometry.setAttribute(
        "normal",
        new THREE.BufferAttribute(normalValues, 3),
      );
    else {
      geometry.deleteAttribute("normal");
      geometry.computeVertexNormals();
    }
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        color: geometry.hasAttribute("color") ? 0xffffff : 0xb9c4d0,
        vertexColors: geometry.hasAttribute("color"),
        roughness: 0.65,
        metalness: 0,
        side: THREE.DoubleSide,
        // PLYの保存済み頂点法線に依存せず、形状から面の陰影を描く。
        flatShading: format === "ply",
      }),
    );
    mesh.userData.cadFormat = format;
    return mesh;
  } catch (error) {
    geometry.dispose();
    throw error;
  }
}

export function prepareCadScene(model: THREE.Object3D, scaleMm: number) {
  const error = cadScaleError(scaleMm);
  if (error) throw new Error(error);
  // 外側のルートは単位行列に保ち、worldToLocalで取得する対応点もmm座標にする。
  // 内側だけを拡縮することで、元の原点・向き・GLB内部の変換を保持する。
  const scene = new THREE.Group();
  const units = new THREE.Group();
  units.scale.setScalar(scaleMm);
  units.add(model);
  scene.add(units);
  try {
    let triangles = 0;
    scene.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const positions = child.geometry.getAttribute("position");
      if (!positions || positions.itemSize !== 3 || positions.count === 0)
        throw new Error("The CAD model has no valid vertices.");
      for (let i = 0; i < positions.count; i++) {
        if (
          !Number.isFinite(positions.getX(i)) ||
          !Number.isFinite(positions.getY(i)) ||
          !Number.isFinite(positions.getZ(i))
        )
          throw new Error("The CAD model contains invalid coordinates.");
      }
      const indices = child.geometry.index;
      const count = indices?.count ?? positions.count;
      if (count % 3 !== 0)
        throw new Error("The CAD model has invalid triangle faces.");
      if (indices) {
        for (let i = 0; i < indices.count; i++) {
          const index = indices.getX(i);
          if (!Number.isInteger(index) || index < 0 || index >= positions.count)
            throw new Error("The CAD model has invalid face indices.");
        }
      }
      triangles += count / 3;
    });
    if (!triangles) throw new Error("The CAD model has no surface faces.");
    const bounds = new THREE.Box3().setFromObject(scene, true);
    if (
      bounds.isEmpty() ||
      ![...bounds.min, ...bounds.max].every(Number.isFinite) ||
      bounds.min.equals(bounds.max)
    )
      throw new Error("The CAD model has invalid or empty dimensions.");
    return scene;
  } catch (error) {
    disposeBase(scene);
    throw error;
  }
}

const acquire = createCadModelPool(async (url) => {
  const source = sources.get(url) ?? { format: cadFormat(url), scaleMm: 1 };
  if (!source.format)
    throw new Error(
      "The CAD model format is unknown. Register the file again.",
    );
  try {
    let model: THREE.Object3D;
    if (source.format === "glb")
      model = (await new GLTFLoader().loadAsync(url)).scene;
    else {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      model = parseCadMesh(await response.arrayBuffer(), source.format);
    }
    return prepareCadScene(model, source.scaleMm);
  } catch (error) {
    throw new Error(
      `Failed to load ${source.format.toUpperCase()} CAD: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
});

export class CadModelLoader {
  async loadAsync(url: string): Promise<{ scene: THREE.Object3D }> {
    return { scene: await acquire(url) };
  }

  load(
    url: string,
    onLoad: (gltf: { scene: THREE.Object3D }) => void,
    _onProgress?: unknown,
    onError?: (error: unknown) => void,
  ) {
    void this.loadAsync(url).then(
      (gltf) => {
        try {
          onLoad(gltf);
        } catch (error) {
          disposeCadObject(gltf.scene);
          onError?.(error);
        }
      },
      (error) => onError?.(error),
    );
  }
}
