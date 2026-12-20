import assert from "node:assert/strict";
import { test } from "node:test";
import {
  imagePointColor,
  normalColors,
} from "../src/features/annotation/pointCloudColors.ts";
import { createImportedPointCloudGeometry } from "../src/features/annotation/pointCloudGeometry.ts";

const camera = {
  intrinsics: { fx: 1, fy: 1, cx: 0, cy: 0 },
  imageSize: { width: 2, height: 1 },
  distortion: { k1: 0, k2: 0, k3: 0, p1: 0, p2: 0 },
};

test("画像の対応画素を線形色へ変換し、範囲外は取得しない", () => {
  const image = {
    width: 2,
    height: 1,
    data: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]),
  };
  assert.deepEqual(imagePointColor(1, 0, 1, camera, image), [0, 1, 0]);
  assert.equal(imagePointColor(2, 0, 1, camera, image), null);
  assert.equal(imagePointColor(0, 0, -1, camera, image), null);
});

test("点群ファイルの色と深度色を切り替えられる", () => {
  const cloud = {
    positions: new Float32Array([0, 0, 1, 0, 0, 2]),
    colors: new Float32Array([1, 0, 0, 0, 1, 0]),
  };
  const image = createImportedPointCloudGeometry(cloud, 1, 1, true);
  const depth = createImportedPointCloudGeometry(cloud, 1, 1, false);
  assert.deepEqual(
    Array.from(image.geometry.getAttribute("color").array),
    [1, 0, 0, 0, 1, 0],
  );
  assert.notDeepEqual(
    Array.from(depth.geometry.getAttribute("color").array),
    [1, 0, 0, 0, 1, 0],
  );
});

test("カメラ座標の平面法線を青系で表し、孤立点は灰色にする", () => {
  const colors = normalColors(
    new Float32Array([0, 0, -1, 1, 0, -1, 0, -1, -1, 1, -1, -1]),
  );
  assert.deepEqual(Array.from(colors.slice(0, 3)), [0.5, 0.5, 1]);
  assert.deepEqual(
    Array.from(normalColors(new Float32Array([0, 0, 0]))),
    [0.5, 0.5, 0.5],
  );
});

test("傾いた平面の複数点から法線を推定し、点の順序が変わっても向きが一致する", () => {
  const points: number[][] = [];
  for (let y = -2; y <= 2; y++) {
    for (let x = -2; x <= 2; x++) {
      // カメラ座標で z = 10 + 0.2x + 0.4y の平面を作る。
      points.push([x, -y, -(10 + 0.2 * x + 0.4 * y)]);
    }
  }
  const check = (order: number[][], index: number) => {
    const color = normalColors(new Float32Array(order.flat())).slice(
      index * 3,
      index * 3 + 3,
    );
    const length = Math.hypot(0.2, 0.4, 1);
    assert.ok(Math.abs(color[0] - (1 - 0.2 / length) / 2) < 0.001);
    assert.ok(Math.abs(color[1] - (1 - 0.4 / length) / 2) < 0.001);
    assert.ok(Math.abs(color[2] - (1 + 1 / length) / 2) < 0.001);
  };
  check(points, 12);
  check(points.toReversed(), 12);
});

test("一直線上にしか近傍点がない場合は法線を決めない", () => {
  const colors = normalColors(
    new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0]),
  );
  assert.deepEqual(Array.from(colors), Array(12).fill(0.5));
});
