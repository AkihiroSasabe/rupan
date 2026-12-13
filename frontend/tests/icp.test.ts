import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { composeIcpStep } from "../src/features/annotation/icpMath.ts";

const bytes = readFileSync(
  new URL("../src/features/annotation/icp.wasm", import.meta.url),
);
const { instance } = await WebAssembly.instantiate(bytes, {});
const wasm = instance.exports as unknown as {
  memory: WebAssembly.Memory;
  icp_alloc: (size: number) => number;
  icp_alloc64: (size: number) => number;
  icp_free: (ptr: number, size: number) => void;
  icp_free64: (ptr: number, size: number) => void;
  icp_step: (
    cad: number,
    depth: number,
    config: number,
    result: number,
  ) => void;
};
function run(
  cad: Float32Array,
  depth: Float32Array,
  plane: boolean,
  maxDistance = 30,
) {
  const p = wasm.icp_alloc(cad.length),
    q = wasm.icp_alloc(depth.length);
  const config = wasm.icp_alloc64(11),
    result = wasm.icp_alloc64(17);
  new Float32Array(wasm.memory.buffer, p, cad.length).set(cad);
  new Float32Array(wasm.memory.buffer, q, depth.length).set(depth);
  new Float64Array(wasm.memory.buffer, config, 11).set([
    64,
    64,
    100,
    100,
    32,
    32,
    1,
    maxDistance,
    1,
    plane ? 1 : 0,
    1,
  ]);
  wasm.icp_step(p, q, config, result);
  const output = Array.from(new Float64Array(wasm.memory.buffer, result, 17));
  wasm.icp_free(p, cad.length);
  wasm.icp_free(q, depth.length);
  wasm.icp_free64(config, 11);
  wasm.icp_free64(result, 17);
  return output;
}

test("Wasmの両方式が平面の深度差を補正し、欠損と遠い点を除く", () => {
  const cad = new Float32Array(64 * 64).fill(100);
  const depth = new Float32Array(64 * 64).fill(105);
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 12; x++) depth[y * 64 + x] = x < 6 ? 0 : 200;
  for (const plane of [true, false]) {
    const r = run(cad, depth, plane);
    assert.equal(r[0], 0);
    assert.ok(r[1] < r[2]);
    assert.ok(Math.abs(r[16] - 5) < 0.03, `${r[16]}`);
  }
});

test("Wasmのpoint-to-planeは傾きを補正し、平面の拘束不足を示す", () => {
  const cad = new Float32Array(64 * 64).fill(100);
  const depth = Float32Array.from(cad, (_, i) => 105 + ((i % 64) - 32) * 0.05);
  const result = run(cad, depth, true);
  assert.equal(result[0], 0);
  assert.equal(result[4], 1);
  assert.ok(result[11] > 0.01);
});

test("対応点不足は成功として扱わない", () => {
  const cad = new Float32Array(64 * 64).fill(100);
  const noMatches = run(cad, new Float32Array(cad.length), false);
  assert.deepEqual(noMatches.slice(0, 3), [-2, 0, cad.length]);
  assert.ok(Number.isNaN(noMatches[3]));

  const sparseCad = new Float32Array(cad.length);
  sparseCad[32 * 64 + 32] = 100;
  const fewMatches = run(
    sparseCad,
    new Float32Array(cad.length).fill(105),
    false,
  );
  assert.deepEqual(fewMatches.slice(0, 3), [-2, 1, 1]);
  assert.ok(fewMatches[3] >= 5 && fewMatches[3] < 6);

  assert.equal(run(cad, new Float32Array(cad.length).fill(200), true)[0], -2);
});

test("ICP補正はカメラ座標系で既存の物体姿勢に合成する", () => {
  const result = [0, 100, 100, 1, 0, 0, -1, 0, 1, 0, 0, 0, 0, 1, 3, 4, 5];
  const next = composeIcpStep(
    {
      rotationMatrix: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
      translation: [10, 20, 30],
    },
    result,
  );
  assert.deepEqual(next.pose.rotationMatrix, [
    [0, -1, 0],
    [1, 0, 0],
    [0, 0, 1],
  ]);
  assert.deepEqual(next.pose.translation, [-17, 14, 35]);
});

test("Wasmの全周囲ICPは画面に依存せず反対側の点も使う", () => {
  const cad: number[] = [],
    cloud: number[] = [];
  for (const z of [0, -40]) {
    for (let y = -10; y < 10; y++)
      for (let x = -10; x < 10; x++) {
        cad.push(x, y, z, 0, 0, 1);
        cloud.push(x, y, z + 105);
      }
  }
  cloud.push(10000, 0, 0);
  const p = wasm.icp_alloc(cad.length),
    q = wasm.icp_alloc(cloud.length);
  const config = wasm.icp_alloc64(15),
    out = wasm.icp_alloc64(17);
  new Float32Array(wasm.memory.buffer, p, cad.length).set(cad);
  new Float32Array(wasm.memory.buffer, q, cloud.length).set(cloud);
  const full = wasm as typeof wasm & {
    icp_full_step: (
      p: number,
      pl: number,
      q: number,
      ql: number,
      c: number,
      o: number,
    ) => void;
  };
  for (const method of [0, 1]) {
    new Float64Array(wasm.memory.buffer, config, 15).set([
      1,
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      1,
      0,
      0,
      100,
      1,
      10,
      method,
    ]);
    full.icp_full_step(p, cad.length, q, cloud.length, config, out);
    const result = Array.from(new Float64Array(wasm.memory.buffer, out, 17));
    assert.equal(result[0], 0);
    assert.equal(result[1], 800);
    assert.ok(Math.abs(result[16] - 5) < 0.02);
  }
  wasm.icp_free(p, cad.length);
  wasm.icp_free(q, cloud.length);
  wasm.icp_free64(config, 15);
  wasm.icp_free64(out, 17);
});
