import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  CadModelLoader,
  disposeCadObject,
  parseCadMesh,
  prepareCadScene,
  registerCadSource,
  unregisterCadSource,
} from "../src/features/annotation/cadModelResources.ts";

const vertices = [1, 2, 3, 2, 2, 3, 1, 3, 3];
const asciiStl = `solid part
facet normal 0 0 1
outer loop
vertex 1 2 3
vertex 2 2 3
vertex 1 3 3
endloop
endfacet
endsolid part
`;
function buffer(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer;
}
function binaryGlb() {
  const json = JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: 36 }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: "VEC3",
        min: [1, 2, 3],
        max: [2, 3, 3],
      },
    ],
  });
  const chunk = new TextEncoder().encode(
    json.padEnd(Math.ceil(json.length / 4) * 4),
  );
  const data = new ArrayBuffer(12 + 8 + chunk.length + 8 + 36);
  const view = new DataView(data);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, data.byteLength, true);
  view.setUint32(12, chunk.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(data).set(chunk, 20);
  view.setUint32(20 + chunk.length, 36, true);
  view.setUint32(24 + chunk.length, 0x004e4942, true);
  vertices.forEach((value, index) =>
    view.setFloat32(28 + chunk.length + index * 4, value, true),
  );
  return data;
}
function binaryStl() {
  const data = new ArrayBuffer(134);
  const view = new DataView(data);
  view.setUint32(80, 1, true);
  view.setFloat32(92, 1, true);
  vertices.forEach((value, index) =>
    view.setFloat32(96 + index * 4, value, true),
  );
  return data;
}
function plyHeader(format: string, faceCount = 1) {
  return `ply
format ${format} 1.0
element vertex 3
property double x
property double y
property double z
property uchar red
property uchar green
property uchar blue
element face ${faceCount}
property list uchar int vertex_indices
end_header
`;
}
function asciiPly(faces = "3 0 1 2", faceCount = 1) {
  return buffer(
    plyHeader("ascii", faceCount) +
      "1 2 3 255 0 0\n2 2 3 0 255 0\n1 3 3 0 0 255\n" +
      faces +
      "\n",
  );
}
function binaryPly(littleEndian: boolean) {
  const header = new TextEncoder().encode(
    plyHeader(littleEndian ? "binary_little_endian" : "binary_big_endian"),
  );
  const data = new ArrayBuffer(header.length + 3 * 27 + 13);
  new Uint8Array(data).set(header);
  const view = new DataView(data);
  let offset = header.length;
  for (let i = 0; i < 3; i++) {
    for (let axis = 0; axis < 3; axis++) {
      view.setFloat64(offset, vertices[i * 3 + axis]!, littleEndian);
      offset += 8;
    }
    for (let color = 0; color < 3; color++)
      view.setUint8(offset++, color === i ? 255 : 0);
  }
  view.setUint8(offset++, 3);
  for (let i = 0; i < 3; i++) {
    view.setInt32(offset, i, littleEndian);
    offset += 4;
  }
  return data;
}
function bounds(scene: THREE.Object3D) {
  const box = new THREE.Box3().setFromObject(scene, true);
  return [box.min.toArray(), box.max.toArray()];
}

test("ASCII・バイナリSTLとASCII・両エンディアンのPLYを元の原点で読み込む", () => {
  const cases = [
    ["stl", buffer(asciiStl)],
    ["stl", binaryStl()],
    ["ply", asciiPly()],
    ["ply", binaryPly(true)],
    ["ply", binaryPly(false)],
  ] as const;
  for (const [format, data] of cases) {
    const mesh = parseCadMesh(data, format);
    const scene = prepareCadScene(mesh, 10);
    assert.deepEqual(bounds(scene), [
      [10, 20, 30],
      [20, 30, 30],
    ]);
    assert.equal(
      mesh.geometry.getAttribute("position").array instanceof Float32Array,
      true,
    );
    assert.equal(mesh.geometry.getAttribute("normal").count, 3);
    assert.equal(mesh.material.vertexColors, format === "ply");
    scene.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(
      new THREE.Vector3(12, 22, 100),
      new THREE.Vector3(0, 0, -1),
    );
    const hit = ray.intersectObject(scene, true)[0]!;
    assert.ok(hit);
    // 表示と同じmm座標でPnPへ渡す。倍率をworldToLocalで取り消さない。
    assert.ok(
      scene
        .worldToLocal(hit.point.clone())
        .distanceTo(new THREE.Vector3(12, 22, 30)) < 1e-8,
    );
    const poseRoot = new THREE.Group();
    poseRoot.position.set(5, 6, 500);
    poseRoot.add(scene);
    assert.deepEqual(bounds(poseRoot), [
      [15, 26, 530],
      [25, 36, 530],
    ]);
    disposeCadObject(poseRoot);
  }
});

test("既存GLBの倍率1は寸法を維持し、倍率指定時は内部の移動も同じ比率で変換する", async () => {
  const model = (await new GLTFLoader().parseAsync(binaryGlb(), "")).scene;
  const original = bounds(model);
  const scene = prepareCadScene(model, 1);
  assert.deepEqual(bounds(scene), original);
  disposeCadObject(scene);
  const group = new THREE.Group();
  group.position.set(1, 2, 3);
  group.add(
    new THREE.Mesh(
      new THREE.BoxGeometry(2, 2, 2),
      new THREE.MeshBasicMaterial(),
    ),
  );
  const scaled = prepareCadScene(group, 1000);
  assert.deepEqual(bounds(scaled), [
    [0, 1000, 2000],
    [2000, 3000, 4000],
  ]);
  assert.deepEqual(scaled.scale.toArray(), [1, 1, 1]);
  disposeCadObject(scaled);
});

test("点群のみ・面欠落・未対応多角形・壊れたPLYは理由付きで拒否する", () => {
  assert.throws(() => parseCadMesh(asciiPly("", 0), "ply"), /only points/);
  assert.throws(
    () => parseCadMesh(asciiPly("5 0 1 2 0 1"), "ply"),
    /triangles or quads/,
  );
  assert.throws(
    () => parseCadMesh(asciiPly("3 0 1 2\n5 0 1 2 0 1", 2), "ply"),
    /triangles or quads/,
  );
  assert.throws(
    () => parseCadMesh(asciiPly("3 0 1 9"), "ply"),
    /invalid face indices/,
  );
  assert.throws(() => parseCadMesh(asciiPly("3 0"), "ply"), /Truncated/);
  assert.throws(
    () => parseCadMesh(binaryPly(true).slice(0, -1), "ply"),
    /Truncated/,
  );
  assert.throws(() => parseCadMesh(buffer("invalid"), "ply"), /header/);
  const invalid = new TextDecoder()
    .decode(asciiPly())
    .replace("1 2 3 255", "NaN 2 3 255");
  assert.throws(
    () => prepareCadScene(parseCadMesh(buffer(invalid), "ply"), 1),
    /invalid coordinates/,
  );
});

test("四角形PLYは三角形に展開し、法線がない面も表示できる", () => {
  const data = new TextDecoder()
    .decode(asciiPly("4 0 1 2 3"))
    .replace("element vertex 3", "element vertex 4")
    .replace("4 0 1 2 3", "2 3 3 255 255 255\n4 0 1 2 3");
  const mesh = parseCadMesh(buffer(data), "ply");
  const scene = prepareCadScene(mesh, 1);
  assert.equal(mesh.geometry.index?.count, 6);
  assert.ok(mesh.geometry.hasAttribute("normal"));
  disposeCadObject(scene);
});

test("倍精度のPLY頂点色もWebGLで描画できる単精度に変換する", () => {
  const data = new TextDecoder()
    .decode(asciiPly())
    .replaceAll("property uchar", "property double")
    .replaceAll("255", "1");
  const mesh = parseCadMesh(buffer(data), "ply");
  const scene = prepareCadScene(mesh, 1);
  const colors = mesh.geometry.getAttribute("color");
  assert.equal(colors.array instanceof Float32Array, true);
  assert.equal(colors.getX(0), 1);
  assert.equal(colors.getY(0), 0);
  assert.equal(colors.getY(1), 1);
  disposeCadObject(scene);
});

test("拡張子のない一時URLでも登録形式と倍率を共有し、解放後の再読込で倍率を重複適用しない", async () => {
  const url = URL.createObjectURL(new Blob([asciiPly()]));
  registerCadSource(url, { format: "ply", scaleMm: 1000 });
  try {
    const loader = new CadModelLoader();
    const [{ scene: a }, { scene: b }] = await Promise.all([
      loader.loadAsync(url),
      loader.loadAsync(url),
    ]);
    assert.deepEqual(bounds(a), [
      [1000, 2000, 3000],
      [2000, 3000, 3000],
    ]);
    assert.deepEqual(bounds(b), bounds(a));
    disposeCadObject(a);
    disposeCadObject(b);
    const { scene: c } = await loader.loadAsync(url);
    assert.deepEqual(bounds(c), [
      [1000, 2000, 3000],
      [2000, 3000, 3000],
    ]);
    disposeCadObject(c);
    unregisterCadSource(url);
    await assert.rejects(loader.loadAsync(url), /format is unknown/);
  } finally {
    unregisterCadSource(url);
    URL.revokeObjectURL(url);
  }
});
