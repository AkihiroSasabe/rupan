import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import {
  createCadModelPool,
  disposeCadObject,
} from "../src/features/annotation/cadModelResources.ts";

test("同時に使うCADは一度だけ読み込み、形状を共有し、表示設定は独立させる", async () => {
  let loads = 0;
  let geometryDisposals = 0;
  const acquire = createCadModelPool(async () => {
    loads += 1;
    const geometry = new THREE.BoxGeometry();
    geometry.addEventListener("dispose", () => (geometryDisposals += 1));
    const scene = new THREE.Group();
    scene.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial()));
    return scene;
  });
  const [a, b] = await Promise.all([acquire("part"), acquire("part")]);
  const first = a.children[0] as THREE.Mesh<
    THREE.BoxGeometry,
    THREE.MeshBasicMaterial
  >;
  const second = b.children[0] as typeof first;
  assert.equal(loads, 1);
  assert.notEqual(a, b);
  assert.equal(first.geometry, second.geometry);
  assert.notEqual(first.material, second.material);
  first.material.opacity = 0.2;
  assert.equal(second.material.opacity, 1);
  disposeCadObject(a);
  disposeCadObject(a);
  assert.equal(geometryDisposals, 0);
  const c = await acquire("part");
  assert.equal(loads, 1);
  const parent = new THREE.Group();
  parent.add(b, c);
  disposeCadObject(parent);
  assert.equal(geometryDisposals, 1);
  const d = await acquire("part");
  assert.equal(loads, 2);
  disposeCadObject(d);
  assert.equal(geometryDisposals, 2);
});

test("読み込み失敗を保持せず再試行でき、別CADのデータは独立させる", async () => {
  let loads = 0;
  const acquire = createCadModelPool(async (url) => {
    loads += 1;
    if (loads === 1) throw new Error("Invalid GLB");
    const scene = new THREE.Group();
    scene.name = url;
    scene.add(
      new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()),
    );
    return scene;
  });
  await assert.rejects(acquire("part"), /Invalid GLB/);
  const [a, b] = await Promise.all([acquire("part"), acquire("other")]);
  assert.equal(loads, 3);
  assert.notEqual(
    (a.children[0] as THREE.Mesh).geometry,
    (b.children[0] as THREE.Mesh).geometry,
  );
  disposeCadObject(a);
  disposeCadObject(b);
});
