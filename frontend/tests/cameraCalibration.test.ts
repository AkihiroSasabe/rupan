import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cameraFromCalibration,
  createCameraCalibration,
} from "../src/features/annotation/cameraCalibration.ts";
import type { Camera } from "../src/features/annotation/types.ts";
import {
  cameraFromJson,
  cameraToJson,
} from "../src/features/annotation/types.ts";

const camera: Camera = {
  intrinsics: { fx: 400, fy: 410, cx: 320, cy: 200 },
  distortion: { k1: 0, k2: 0, k3: 0, p1: 0, p2: 0 },
  imageSize: { width: 640, height: 400 },
};

test("カメラのJSONを再読み込みすると同じ設定に戻る", () => {
  const original = {
    ...camera,
    distortion: { k1: -0.1, k2: 0.02, k3: 0.003, p1: 0.004, p2: -0.005 },
  };
  const json = JSON.parse(JSON.stringify(cameraToJson(original)));
  assert.deepEqual(cameraFromJson(json), original);
  assert.deepEqual(json.image_size, camera.imageSize);
});

test("未設定から手動入力でき、値と実画像のサイズがそろうまでカメラを作らない", () => {
  const calibration = createCameraCalibration();
  assert.equal(calibration.intrinsics.fx, "");
  assert.equal(calibration.distortion.k1, "0");
  assert.equal(cameraFromCalibration(calibration, camera.imageSize), null);
  calibration.intrinsics = { fx: "400", fy: "410", cx: "320", cy: "200" };
  assert.equal(cameraFromCalibration(calibration, null), null);
  assert.deepEqual(
    cameraFromCalibration(calibration, camera.imageSize),
    camera,
  );
});

test("空欄・未完成・非有限の値や正でない焦点距離を計算に渡さない", () => {
  for (const value of ["", " ", "1e", "NaN", "Infinity", "0", "-1"]) {
    const calibration = createCameraCalibration(camera);
    calibration.intrinsics.fx = value;
    assert.equal(cameraFromCalibration(calibration, null), null, value);
  }
  const calibration = createCameraCalibration(camera);
  calibration.distortion.k1 = "";
  assert.equal(cameraFromCalibration(calibration, null), null);
  calibration.distortion.k1 = "-0.01";
  calibration.intrinsics.cx = "0";
  assert.equal(cameraFromCalibration(calibration, null)?.intrinsics.cx, 0);
});

test("JSONのカメラ設定は画像なしでも保持し、画像サイズの不一致を隠さない", () => {
  const calibration = createCameraCalibration(camera);
  assert.deepEqual(cameraFromCalibration(calibration, null), camera);
  assert.deepEqual(
    cameraFromCalibration(calibration, { width: 1280, height: 960 }),
    camera,
  );
  for (const width of [0, -1, 0.5, Infinity, NaN]) {
    assert.equal(
      cameraFromCalibration(
        { ...calibration, imageSize: { width, height: 400 } },
        null,
      ),
      null,
    );
  }
});
