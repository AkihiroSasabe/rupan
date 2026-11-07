import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { createCadShadingController } from "../src/features/annotation/cadShading.ts";
import {
  createCadModelPool,
  disposeCadObject,
  parseCadMesh,
} from "../src/features/annotation/cadModelResources.ts";

function meshFixture() {
  // 平面、30度傾いた面、90度の側面。保存済み法線は意図的に形状と異なる向きにする。
  const text = `ply
format ascii 1.0
element vertex 6
property float x
property float y
property float z
property float nx
property float ny
property float nz
property uchar red
property uchar green
property uchar blue
element face 3
property list uchar int vertex_indices
end_header
0 0 0 0 -1 0 255 0 0
1 0 0 0 -1 0 0 255 0
0 1 0 0 -1 0 0 0 255
-0.8660254 0 0.5 0 -1 0 255 255 0
0 0 1 0 -1 0 0 255 255
0 -1 0 0 -1 0 255 0 255
3 0 1 2
3 0 2 3
3 0 4 5
`;
  return parseCadMesh(new TextEncoder().encode(text).buffer, "ply");
}

test("PLYはFlatで読み込み、Smoothでは保存済み法線を置き換えて緩い曲面だけをつなぐ", () => {
  for (const indexed of [true, false]) {
    for (const scale of [1, 0.00001]) {
      const mesh = meshFixture();
      if (!indexed) {
        const original = mesh.geometry;
        mesh.geometry = original.toNonIndexed();
        original.dispose();
      }
      mesh.geometry.scale(scale, scale, scale);
      assert.equal(mesh.material.flatShading, true);
      const original = mesh.geometry;
      const expanded = original.index
        ? original.toNonIndexed()
        : original.clone();
      const controller = createCadShadingController(mesh);
      assert.equal(controller.supported, true);
      controller.setMode("smooth");
      const normal = (index: number) =>
        new THREE.Vector3().fromBufferAttribute(
          mesh.geometry.getAttribute("normal"),
          index,
        );
      assert.ok(
        normal(0).distanceTo(
          new THREE.Vector3(Math.sin(Math.PI / 12), 0, Math.cos(Math.PI / 12)),
        ) < 1e-6,
      );
      assert.ok(normal(0).distanceTo(normal(3)) < 1e-6);
      assert.ok(normal(6).distanceTo(new THREE.Vector3(1, 0, 0)) < 1e-6);
      assert.equal(mesh.material.flatShading, false);
      // 描画・クリックに使う座標と色は、法線の再計算で変わらない。
      for (const attribute of ["position", "color"]) {
        assert.deepEqual(
          mesh.geometry.getAttribute(attribute).array,
          expanded.getAttribute(attribute).array,
        );
      }
      const smooth = mesh.geometry;
      let disposals = 0;
      smooth.addEventListener("dispose", () => disposals++);
      controller.setMode("flat");
      assert.equal(mesh.geometry, original);
      controller.setMode("smooth");
      assert.equal(mesh.geometry, smooth);
      controller.dispose();
      controller.dispose();
      assert.equal(disposals, 1);
      assert.equal(mesh.geometry, original);
      expanded.dispose();
      disposeCadObject(mesh);
    }
  }
});

test("陰影の切り替えは共有形状・別Viewerの材質・対応点の座標を変更しない", async () => {
  let sharedDisposals = 0;
  const acquire = createCadModelPool(async () => {
    const mesh = meshFixture();
    mesh.geometry.addEventListener("dispose", () => sharedDisposals++);
    return mesh;
  });
  const a = (await acquire("part")) as ReturnType<typeof meshFixture>;
  const b = (await acquire("part")) as typeof a;
  const original = a.geometry;
  const controller = createCadShadingController(a);
  const ray = new THREE.Raycaster(
    new THREE.Vector3(0.25, 0.25, 2),
    new THREE.Vector3(0, 0, -1),
  );
  const before = ray.intersectObject(a)[0]!.point.clone();
  controller.setMode("smooth");
  assert.ok(ray.intersectObject(a)[0]!.point.distanceTo(before) < 1e-8);
  assert.equal(b.geometry, original);
  assert.equal(b.material.flatShading, true);
  assert.deepEqual(
    Array.from(original.getAttribute("normal").array).slice(0, 3),
    [0, -1, 0],
  );
  controller.dispose();
  disposeCadObject(a);
  assert.equal(sharedDisposals, 0);
  disposeCadObject(b);
  assert.equal(sharedDisposals, 1);
});

test("GLB・STLの表示設定は切り替え対象に含めない", () => {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(),
    new THREE.MeshStandardMaterial(),
  );
  mesh.userData.cadFormat = "stl";
  const geometry = mesh.geometry;
  const controller = createCadShadingController(mesh);
  assert.equal(controller.supported, false);
  controller.setMode("smooth");
  controller.setMode("flat");
  assert.equal(mesh.geometry, geometry);
  assert.equal(mesh.material.flatShading, false);
  controller.dispose();
  disposeCadObject(mesh);
});
