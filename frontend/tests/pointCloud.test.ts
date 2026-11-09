import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decodePointCloud,
  MAX_POINT_CLOUD_POINTS,
  projectPointCloudToDepth,
} from "../src/features/annotation/pointCloudData.ts";
import { decodeObservationData } from "../src/features/annotation/observationData.ts";
import { createImportedPointCloudGeometry } from "../src/features/annotation/pointCloudGeometry.ts";
import {
  analyzeDepthResiduals,
  createMaskCentroidRayPose,
} from "../src/features/annotation/depthTranslationRefinement.ts";
import { pairImageFiles } from "../src/features/annotation/imageCollection.ts";
import { depthPng, depthTiff } from "./depthFixtures.ts";

const text = (value: string) => new TextEncoder().encode(value);
const camera = {
  intrinsics: { fx: 2, fy: 2, cx: 1, cy: 1 },
  imageSize: { width: 4, height: 3 },
  distortion: { k1: 0, k2: 0, k3: 0, p1: 0, p2: 0 },
};

function ply(format = "ascii") {
  const header = text(
    `ply\nformat ${format} 1.0\nelement vertex 3\nproperty double x\nproperty double y\nproperty double z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n`,
  );
  const points = [
    [0, 0, 1.25],
    [0.25, 0.5, 2.5],
    [-0.5, -0.25, 4],
  ];
  if (format === "ascii")
    return Buffer.concat([
      header,
      text(
        points
          .map(
            (p, i) =>
              `${p.join(" ")} ${i === 0 ? 255 : 0} ${i === 1 ? 255 : 0} ${i === 2 ? 255 : 0}`,
          )
          .join("\n") + "\n3 0 1 2\n",
      ),
    ]);
  const payload = Buffer.alloc(3 * 27 + 13);
  const little = format === "binary_little_endian";
  const view = new DataView(
    payload.buffer,
    payload.byteOffset,
    payload.byteLength,
  );
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++)
      view.setFloat64(i * 27 + j * 8, points[i][j], little);
    payload[i * 27 + 24 + i] = 255;
  }
  payload[81] = 3;
  for (let i = 0; i < 3; i++) view.setInt32(82 + i * 4, i, little);
  return Buffer.concat([header, payload]);
}

function pcd(format = "ascii") {
  // XYZの前に複数値の属性を置き、COUNTによるオフセットも検証する。
  const header = text(
    `VERSION 0.7\nFIELDS histogram z x y rgba\nSIZE 4 8 4 4 4\nTYPE F F F F U\nCOUNT 2 1 1 1 1\nWIDTH 2\nHEIGHT 1\nVIEWPOINT 100 200 300 0 1 0 0\nPOINTS 2\nDATA ${format}\n`,
  );
  if (format === "ascii")
    return Buffer.concat([
      header,
      text("9 8 1.25 0 0 4294901760\r\n7\t6\t2.5\t0.25\t0.5\t4278255360\n"),
    ]);
  const rows = [
    [9, 8, 1.25, 0, 0, 4294901760],
    [7, 6, 2.5, 0.25, 0.5, 4278255360],
  ];
  const raw = Buffer.alloc(56);
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const sizes = [4, 4, 8, 4, 4, 4];
  const offsets =
    format === "binary" ? [0, 4, 8, 16, 20, 24] : [0, 4, 16, 32, 40, 48];
  rows.forEach((row, i) =>
    row.forEach((value, j) => {
      const offset =
        format === "binary"
          ? i * 28 + offsets[j]
          : offsets[j] + i * (j < 2 ? 8 : sizes[j]);
      if (j === 2) view.setFloat64(offset, value, true);
      else if (j === 5) view.setUint32(offset, value, true);
      else view.setFloat32(offset, value, true);
    }),
  );
  if (format === "binary") return Buffer.concat([header, raw]);
  // LZFのリテラルブロックで、圧縮PCDの属性ごとの配列配置を検証する。
  const compressed = Buffer.concat([
    Buffer.from([31]),
    raw.subarray(0, 32),
    Buffer.from([23]),
    raw.subarray(32),
  ]);
  const lengths = Buffer.alloc(8);
  lengths.writeUInt32LE(compressed.length);
  lengths.writeUInt32LE(raw.length, 4);
  return Buffer.concat([header, lengths, compressed]);
}

test("PLYのASCII・両バイト順バイナリを読み、面に関係なく元のXYZと色を保持する", () => {
  for (const format of ["ascii", "binary_little_endian", "binary_big_endian"]) {
    const cloud = decodePointCloud(ply(format));
    assert.deepEqual(
      [...cloud.positions],
      [0, 0, 1.25, 0.25, 0.5, 2.5, -0.5, -0.25, 4],
    );
    assert.deepEqual([...cloud.colors!], [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  }
});

test("PCDのASCII・バイナリ・LZF圧縮、COUNT属性、RGBA、VIEWPOINTを扱う", () => {
  for (const format of ["ascii", "binary", "binary_compressed"]) {
    const cloud = decodePointCloud(pcd(format));
    assert.deepEqual([...cloud.positions], [0, 0, 1.25, 0.25, 0.5, 2.5]);
    assert.deepEqual([...cloud.colors!], [1, 0, 0, 0, 1, 0]);
  }
});

test("LZFの重複する後方参照を展開し、壊れた参照・サイズを拒否する", () => {
  const header = text(
    "FIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nWIDTH 1\nHEIGHT 1\nPOINTS 1\nDATA binary_compressed\n",
  );
  const lengths = Buffer.alloc(8);
  lengths.writeUInt32LE(9);
  lengths.writeUInt32LE(12, 4);
  const compressed = Buffer.from([0, 0, 160, 0, 3, 0, 0, 128, 63]);
  assert.deepEqual(
    [
      ...decodePointCloud(Buffer.concat([header, lengths, compressed]))
        .positions,
    ],
    [0, 0, 1],
  );
  const corrupt = compressed.slice();
  corrupt[3] = 10;
  assert.throws(
    () => decodePointCloud(Buffer.concat([header, lengths, corrupt])),
    /compressed PCD/,
  );
  assert.throws(
    () =>
      decodePointCloud(
        Buffer.concat([header, lengths, compressed.subarray(1)]),
      ),
    /compressed PCD size/,
  );
});

test("点群のみのPLY、無効XYZ、カメラ後方の点、部分バッファを扱う", () => {
  const source = text(
    "ply\r\nformat ascii 1.0\r\nelement vertex 5\r\nproperty float x\r\nproperty float y\r\nproperty float z\r\nend_header\r\n0 0 1\nNaN 0 1\n0 inf 1\n0 0 -1\n1 2 0\n",
  );
  const padded = new Uint8Array(source.length + 20);
  padded.set(source, 10);
  const cloud = decodePointCloud(padded.subarray(10, 10 + source.length));
  assert.deepEqual([...cloud.positions], [0, 0, 1, 0, 0, -1, 1, 2, 0]);
  assert.equal(cloud.colors, null);
  const projected = projectPointCloudToDepth(cloud, camera, camera.imageSize);
  assert.equal([...projected.values].filter((v) => v > 0).length, 1);
});

test("壊れたヘッダー、欠損XYZ、途中で切れたファイル、過大点数を拒否する", () => {
  assert.throws(() => decodePointCloud(text("unknown")), /header/);
  const ascii = new TextDecoder().decode(ply());
  assert.throws(
    () =>
      decodePointCloud(
        text(ascii.replace("property double x", "property double w")),
      ),
    /scalar x, y and z/,
  );
  assert.throws(
    () =>
      decodePointCloud(
        text(
          ascii.replace(
            "element vertex 3",
            `element vertex ${MAX_POINT_CLOUD_POINTS + 1}`,
          ),
        ),
      ),
    /oversized/,
  );
  assert.throws(
    () => decodePointCloud(ply("binary_big_endian").subarray(0, -1)),
    /Truncated/,
  );
  assert.throws(
    () => decodePointCloud(pcd("binary").subarray(0, -1)),
    /Truncated/,
  );
  assert.throws(
    () =>
      decodePointCloud(
        text(new TextDecoder().decode(pcd()).replace("WIDTH 2", "WIDTH 3")),
      ),
    /dimensions/,
  );
  assert.throws(
    () => decodePointCloud(text(ascii.replace("3 0 1 2", "3 0"))),
    /Truncated/,
  );
});

test("投影は最前面のZを採用し、欠損を補間せず、画面外・後方・無効点を除外する", () => {
  const cloud = {
    positions: new Float32Array([
      0,
      0,
      2.5,
      0,
      0,
      1.25,
      1,
      0,
      1,
      -1,
      0,
      1,
      100,
      0,
      1,
      0,
      0,
      -1,
      0,
      0,
      NaN,
    ]),
    colors: null,
  };
  const depth = projectPointCloudToDepth(cloud, camera, camera.imageSize);
  assert.deepEqual([...depth.values], [0, 0, 0, 0, 0, 1.25, 0, 1, 0, 0, 0, 0]);
  const reversed = {
    ...cloud,
    positions: new Float32Array([0, 0, 1.25, 0, 0, 2.5]),
  };
  assert.equal(
    projectPointCloudToDepth(reversed, camera, camera.imageSize).values[5],
    1.25,
  );
  const changed = projectPointCloudToDepth(
    cloud,
    { ...camera, intrinsics: { ...camera.intrinsics, cx: 2 } },
    camera.imageSize,
  );
  assert.equal(changed.values[6], 1.25);
  assert.equal(changed.values[5], 0);
});

test("深度画像の整数画素から作った点群は、小数の丸め誤差があっても同じ画素へ戻る", () => {
  const calibration = {
    ...camera,
    intrinsics: { fx: 2989.76, fy: 3001.13, cx: 632.842, cy: 489.313 },
    imageSize: { width: 1280, height: 960 },
  };
  const z = 1.25;
  const x = 600;
  const y = 450;
  const cloud = {
    positions: new Float32Array([
      ((x - calibration.intrinsics.cx) / calibration.intrinsics.fx) * z,
      ((y - calibration.intrinsics.cy) / calibration.intrinsics.fy) * z,
      z,
    ]),
    colors: null,
  };
  const depth = projectPointCloudToDepth(
    cloud,
    calibration,
    calibration.imageSize,
  );
  assert.equal(depth.values[y * depth.width + x], z);
  assert.equal([...depth.values].filter((value) => value > 0).length, 1);
});

test("投影深度はm/mmで同じ補正結果になり、描画の間引きは補正用の深度に影響しない", () => {
  const meters = {
    positions: new Float32Array([0, 0, 1.25, 0.625, 0, 1.25]),
    colors: null,
  };
  const millimeters = {
    ...meters,
    positions: Float32Array.from(meters.positions, (v) => v * 1000),
  };
  const a = projectPointCloudToDepth(meters, camera, camera.imageSize);
  const b = projectPointCloudToDepth(millimeters, camera, camera.imageSize);
  const cad = {
    width: 4,
    height: 3,
    values: new Float32Array(12).fill(1000),
    mask: new Uint8Array(12).fill(1),
  };
  const stats = analyzeDepthResiduals(cad, a, 1000);
  assert.deepEqual(stats, analyzeDepthResiduals(cad, b, 1));
  assert.equal(stats.validDepthPixelCount, 2);
  assert.equal(stats.medianErrorMm, 250);
  const initial = {
    rotationMatrix: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    translation: [0, 0, 1000],
  };
  assert.equal(
    createMaskCentroidRayPose(initial, camera, stats).translation[2],
    1250,
  );
  const fine = createImportedPointCloudGeometry(meters, 1000, 1);
  const sparse = createImportedPointCloudGeometry(millimeters, 1, 3);
  try {
    assert.deepEqual(
      [...fine.geometry.getAttribute("position").array],
      [0, -0, -1250, 625, -0, -1250],
    );
    assert.equal(sparse.pointCount, 1);
    assert.deepEqual(
      projectPointCloudToDepth(meters, camera, camera.imageSize),
      a,
    );
  } finally {
    fine.geometry.dispose();
    sparse.geometry.dispose();
  }
});

test("画像寸法・内部パラメータ・歪みを検証し、有効深度のない補正を拒否する", () => {
  const cloud = { positions: new Float32Array([0, 0, -1]), colors: null };
  assert.throws(
    () => projectPointCloudToDepth(cloud, camera, { width: 5, height: 3 }),
    /sizes/,
  );
  assert.throws(
    () =>
      projectPointCloudToDepth(
        cloud,
        { ...camera, intrinsics: { ...camera.intrinsics, fx: 0 } },
        camera.imageSize,
      ),
    /intrinsics/,
  );
  assert.throws(
    () =>
      projectPointCloudToDepth(
        cloud,
        { ...camera, distortion: { ...camera.distortion, k1: 0.1 } },
        camera.imageSize,
      ),
    /zero distortion/,
  );
  assert.throws(
    () =>
      projectPointCloudToDepth(cloud, camera, { width: 16777217, height: 1 }),
    /pixels/,
  );
  const depth = projectPointCloudToDepth(cloud, camera, camera.imageSize);
  assert.throws(
    () =>
      analyzeDepthResiduals(
        {
          ...depth,
          mask: new Uint8Array(12).fill(1),
          values: new Float32Array(12).fill(1),
        },
        depth,
        1,
      ),
    /no valid observed depth/,
  );
});

test("PNG/TIFF/PLY/PCDの混在登録と内容による識別、読み込みのキャンセルに対応する", async () => {
  const pairs = pairImageFiles(
    ["1", "2", "3", "4"].map((n) => new File([], `${n}.png`)),
    ["4.PCD", "2.tiff", "1.png", "3.PLY"].map((n) => new File([], n)),
    [],
    () => crypto.randomUUID(),
  );
  assert.deepEqual(
    pairs.map((p) => p.depth.name),
    ["1.png", "2.tiff", "3.PLY", "4.PCD"],
  );
  for (const bytes of [depthPng([100]), depthTiff([1.25])])
    assert.equal((await decodeObservationData(bytes)).kind, "depth");
  for (const bytes of [ply(), pcd()])
    assert.equal((await decodeObservationData(bytes)).kind, "point-cloud");
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(decodeObservationData(ply(), controller.signal), {
    name: "AbortError",
  });
});
