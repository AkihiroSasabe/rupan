import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeDepthImage } from "../src/features/annotation/depthDecoder.ts";
import {
  calculateDepthStatistics,
  MAX_DEPTH_PIXELS,
} from "../src/features/annotation/depthImage.ts";
import { analyzeDepthResiduals } from "../src/features/annotation/depthTranslationRefinement.ts";
import { createPointCloudGeometry } from "../src/features/annotation/pointCloudGeometry.ts";
import { depthPng, depthTiff } from "./depthFixtures.ts";

test("PNGは16-bitの値と画素順をそのまま保持する", async () => {
  const values = [65535, 0, 256, 1];
  const image = await decodeDepthImage(depthPng(values, 2));
  assert.equal(image.width, 2);
  assert.equal(image.height, 2);
  assert.ok(image.values instanceof Uint16Array);
  assert.deepEqual([...image.values], values);
});

test("TIFFは小数と無効値を保持し、両バイト順と対応圧縮方式を読み込む", async () => {
  const values = [100.125, 0, NaN, 1234.75, Infinity, -1, 0.0625, 65536.5];
  for (const littleEndian of [true, false]) {
    for (const compression of [1, 5, 8, 32946]) {
      const image = await decodeDepthImage(
        depthTiff(values, { width: 4, littleEndian, compression }),
      );
      assert.equal(image.width, 4);
      assert.equal(image.height, 2);
      assert.ok(image.values instanceof Float32Array);
      assert.deepEqual([...image.values], values);
    }
  }
});

test("DeflateとLZWの浮動小数点予測子を復元する", async () => {
  const values = [0.125, 1.5, 350.25, 0, 2.25, 2500.5];
  for (const compression of [5, 8]) {
    const image = await decodeDepthImage(
      depthTiff(values, { width: 3, compression, predictor: 3 }),
    );
    assert.deepEqual([...image.values], values);
  }
});

test("TIFFの部分バッファでも前後の無関係なバイトを読まない", async () => {
  const tiff = depthTiff([1.25, 2.5]);
  const padded = new Uint8Array(tiff.length + 16);
  padded.set(tiff, 8);
  const image = await decodeDepthImage(padded.subarray(8, 8 + tiff.length));
  assert.deepEqual([...image.values], [1.25, 2.5]);
});

test("縮小画像への参照が付属するTIFFも元解像度だけを読み込む", async () => {
  const image = await decodeDepthImage(
    depthTiff([1.25, 2.5], { subImage: true }),
  );
  assert.equal(image.width, 2);
  assert.deepEqual([...image.values], [1.25, 2.5]);
});

test("非対応TIFFの型・ページ数・向き・圧縮・過大画像は展開前に拒否する", async () => {
  for (const [options, message] of [
    [{ bits: 64 }, /32-bit floating-point/],
    [{ sampleFormat: 1 }, /32-bit floating-point/],
    [{ samples: 3 }, /single-channel/],
    [{ multiplePages: true }, /exactly one page/],
    [{ orientation: 4 }, /top-left/],
    [{ photometric: 0 }, /BlackIsZero/],
    [{ compression: 7 }, /compression/],
    [{ predictor: 2, compression: 8 }, /predictor/],
    [{ width: MAX_DEPTH_PIXELS + 1, height: 1 }, /pixels/],
    [{ width: 0, height: 1 }, /pixels/],
  ] as const) {
    await assert.rejects(decodeDepthImage(depthTiff([1], options)), message);
  }
});

test("破損ファイル・未知の形式・キャンセル済みの読み込みを拒否する", async () => {
  await assert.rejects(
    decodeDepthImage(new Uint8Array()),
    /PNG or a float32 TIFF/,
  );
  await assert.rejects(decodeDepthImage(depthTiff([1]).slice(0, 20)));
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(decodeDepthImage(depthTiff([1]), controller.signal), {
    name: "AbortError",
  });
});

test("uint16とfloatの中央値は偶数・奇数・重複に対応し、元の配列を変更しない", () => {
  for (const values of [
    new Uint16Array([0, 65535, 2, 2, 4]),
    new Float32Array([0, NaN, Infinity, -Infinity, -1, 65535, 2, 2, 4]),
  ]) {
    const original = values.slice();
    assert.deepEqual(
      calculateDepthStatistics({ width: values.length, height: 1, values }),
      {
        minValue: 2,
        medianValue: 3,
        maxValue: 65535,
      },
    );
    assert.deepEqual(values, original);
  }
  assert.deepEqual(
    calculateDepthStatistics({
      width: 4,
      height: 1,
      values: new Float32Array([1.25, 0, 8.5, 2.75]),
    }),
    {
      minValue: 1.25,
      medianValue: 2.75,
      maxValue: 8.5,
    },
  );
  for (const values of [
    new Uint16Array([0]),
    new Float32Array([NaN, 0, -1, Infinity]),
  ]) {
    assert.equal(
      calculateDepthStatistics({ width: values.length, height: 1, values }),
      null,
    );
  }
});

test("点群と誤差計算は同じ無効値を除外し、mmとmの入力で同じ結果になる", () => {
  const camera = {
    intrinsics: { fx: 100, fy: 100, cx: 0, cy: 0 },
    distortion: { k1: 0, k2: 0, k3: 0, p1: 0, p2: 0 },
  };
  const invalid = [0, NaN, Infinity, -Infinity, -1];
  const cad = {
    width: 7,
    height: 1,
    values: new Float32Array(7).fill(1000),
    mask: new Uint8Array(7).fill(1),
  };
  const millimeters = {
    width: 7,
    height: 1,
    values: new Float32Array([1250, 1500, ...invalid]),
  };
  const meters = {
    ...millimeters,
    values: new Float32Array([1.25, 1.5, ...invalid]),
  };
  const a = createPointCloudGeometry(millimeters, camera, 1, 1);
  const b = createPointCloudGeometry(meters, camera, 1000, 1);
  try {
    assert.equal(a.pointCount, 2);
    assert.deepEqual(
      a.geometry.getAttribute("position").array,
      b.geometry.getAttribute("position").array,
    );
    assert.deepEqual(
      [...a.geometry.getAttribute("position").array],
      [0, -0, -1250, 15, -0, -1500],
    );
    assert.ok(
      [...a.geometry.getAttribute("color").array].every(Number.isFinite),
    );
    const statistics = analyzeDepthResiduals(cad, millimeters, 1);
    assert.deepEqual(statistics, analyzeDepthResiduals(cad, meters, 1000));
    assert.equal(statistics.validDepthPixelCount, 2);
    assert.equal(statistics.medianErrorMm, 375);
    assert.equal(statistics.medianAbsoluteErrorMm, 375);
  } finally {
    a.geometry.dispose();
    b.geometry.dispose();
  }
  const empty = {
    width: invalid.length,
    height: 1,
    values: new Float32Array(invalid),
  };
  const cloud = createPointCloudGeometry(empty, camera, 1, 1);
  assert.equal(cloud.pointCount, 0);
  cloud.geometry.dispose();
  assert.throws(
    () =>
      analyzeDepthResiduals(
        {
          ...cad,
          width: invalid.length,
          values: cad.values.slice(0, invalid.length),
          mask: cad.mask.slice(0, invalid.length),
        },
        empty,
        1,
      ),
    /no valid observed depth/,
  );
  assert.throws(
    () => analyzeDepthResiduals(cad, { ...millimeters, width: 8 }, 1),
    /sizes do not match/,
  );
});
