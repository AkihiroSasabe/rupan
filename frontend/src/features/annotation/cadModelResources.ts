import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";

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

const acquire = createCadModelPool(
  async (url) => (await new GLTFLoader().loadAsync(url)).scene,
);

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
