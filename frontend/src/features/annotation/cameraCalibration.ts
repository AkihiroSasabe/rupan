import type { Camera, ImageSize } from "./types.ts";

// 入力途中の空欄も保持し、計算に使えるカメラとは分けて管理する。
export type CameraCalibration = {
  intrinsics: Record<keyof Camera["intrinsics"], string>;
  distortion: Record<keyof Camera["distortion"], string>;
  imageSize: ImageSize | null;
};

export function createCameraCalibration(
  camera: Camera | null = null,
): CameraCalibration {
  return {
    intrinsics: {
      fx: camera ? String(camera.intrinsics.fx) : "",
      fy: camera ? String(camera.intrinsics.fy) : "",
      cx: camera ? String(camera.intrinsics.cx) : "",
      cy: camera ? String(camera.intrinsics.cy) : "",
    },
    distortion: {
      k1: String(camera?.distortion.k1 ?? 0),
      k2: String(camera?.distortion.k2 ?? 0),
      k3: String(camera?.distortion.k3 ?? 0),
      p1: String(camera?.distortion.p1 ?? 0),
      p2: String(camera?.distortion.p2 ?? 0),
    },
    imageSize: camera?.imageSize ?? null,
  };
}

export function cameraFromCalibration(
  calibration: CameraCalibration,
  imageSize: ImageSize | null,
): Camera | null {
  const values = [
    ...Object.values(calibration.intrinsics),
    ...Object.values(calibration.distortion),
  ];
  if (
    values.some((value) => !value.trim() || !Number.isFinite(Number(value)))
  ) {
    return null;
  }
  const { fx, fy, cx, cy } = calibration.intrinsics;
  const { k1, k2, k3, p1, p2 } = calibration.distortion;
  // JSONの画像サイズは維持し、手動入力だけの場合は実画像から取得する。
  const size = calibration.imageSize ?? imageSize;
  if (
    Number(fx) <= 0 ||
    Number(fy) <= 0 ||
    !size ||
    !Number.isInteger(size.width) ||
    !Number.isInteger(size.height) ||
    size.width <= 0 ||
    size.height <= 0
  ) {
    return null;
  }
  return {
    intrinsics: {
      fx: Number(fx),
      fy: Number(fy),
      cx: Number(cx),
      cy: Number(cy),
    },
    distortion: {
      k1: Number(k1),
      k2: Number(k2),
      k3: Number(k3),
      p1: Number(p1),
      p2: Number(p2),
    },
    imageSize: size,
  };
}
