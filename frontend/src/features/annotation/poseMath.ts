import type { Camera, Correspondence, Pose, ReprojectionError } from "./types";

export type Vector3 = [number, number, number];
export type EulerConvention = "extrinsic" | "intrinsic";

// 固定軸X→Y→Zの外因性回転。列ベクトルに対して R = Rz Ry Rx を適用する。
export function rotationFromExtrinsicXyz(
  anglesDegrees: Vector3,
): Pose["rotationMatrix"] {
  const [x, y, z] = anglesDegrees.map(
    (angle) => ((angle % 360) * Math.PI) / 180,
  );
  const [sx, sy, sz] = [Math.sin(x), Math.sin(y), Math.sin(z)];
  const [cx, cy, cz] = [Math.cos(x), Math.cos(y), Math.cos(z)];
  return [
    [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx],
    [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx],
    [-sy, cy * sx, cy * cx],
  ];
}

export function extrinsicXyzFromRotation(
  rotation: Pose["rotationMatrix"],
): Vector3 {
  const y = Math.asin(Math.max(-1, Math.min(1, -rotation[2][0])));
  const singular = Math.abs(Math.cos(y)) < 1e-7;
  // 特異点ではZを0として、同じ回転を表すXを求める。
  const x = singular
    ? Math.atan2(-rotation[1][2], rotation[1][1])
    : Math.atan2(rotation[2][1], rotation[2][2]);
  const z = singular ? 0 : Math.atan2(rotation[1][0], rotation[0][0]);
  return [x, y, z].map((angle) => (angle * 180) / Math.PI) as Vector3;
}

export function rotationFromEulerXyz(
  anglesDegrees: Vector3,
  convention: EulerConvention,
): Pose["rotationMatrix"] {
  if (convention === "extrinsic")
    return rotationFromExtrinsicXyz(anglesDegrees);
  // 移動軸X→Y→Zの内因性回転は R = Rx Ry Rz となる。
  const [x, y, z] = anglesDegrees.map(
    (angle) => ((angle % 360) * Math.PI) / 180,
  );
  const [sx, sy, sz] = [Math.sin(x), Math.sin(y), Math.sin(z)];
  const [cx, cy, cz] = [Math.cos(x), Math.cos(y), Math.cos(z)];
  return [
    [cy * cz, -cy * sz, sy],
    [cx * sz + sx * sy * cz, cx * cz - sx * sy * sz, -sx * cy],
    [sx * sz - cx * sy * cz, sx * cz + cx * sy * sz, cx * cy],
  ];
}

export function eulerXyzFromRotation(
  rotation: Pose["rotationMatrix"],
  convention: EulerConvention,
): Vector3 {
  if (convention === "extrinsic") return extrinsicXyzFromRotation(rotation);
  const y = Math.asin(Math.max(-1, Math.min(1, rotation[0][2])));
  const singular = Math.abs(Math.cos(y)) < 1e-7;
  // 内因性でも特異点ではZを0として、同じ回転を表すXを求める。
  const x = singular
    ? Math.atan2(rotation[2][1], rotation[1][1])
    : Math.atan2(-rotation[1][2], rotation[2][2]);
  const z = singular ? 0 : Math.atan2(-rotation[0][1], rotation[0][0]);
  return [x, y, z].map((angle) => (angle * 180) / Math.PI) as Vector3;
}

export function posesEqual(left: Pose | null, right: Pose | null): boolean {
  if (!left || !right) return left === right;
  return (
    left.translation.every(
      (value, index) => Math.abs(value - right.translation[index]) < 1e-9,
    ) &&
    left.rotationMatrix.every((row, i) =>
      row.every(
        (value, j) => Math.abs(value - right.rotationMatrix[i][j]) < 1e-9,
      ),
    )
  );
}

export function calculateReprojectionError(
  pose: Pose,
  camera: Camera,
  correspondences: Correspondence[],
): ReprojectionError | null {
  if (correspondences.length === 0) return null;
  const { fx, fy, cx, cy } = camera.intrinsics;
  const { k1, k2, k3, p1, p2 } = camera.distortion;
  const perPointPx: number[] = [];
  for (const { objectPoint, imagePoint } of correspondences) {
    const point = [objectPoint.x, objectPoint.y, objectPoint.z];
    const [cameraX, cameraY, cameraZ] = pose.rotationMatrix.map((row, i) =>
      row.reduce(
        (sum, value, j) => sum + value * point[j],
        pose.translation[i],
      ),
    );
    // カメラ後方の点を通常の誤差として表示しない。
    if (cameraZ <= 0) return null;
    const x = cameraX / cameraZ;
    const y = cameraY / cameraZ;
    const r2 = x * x + y * y;
    const radial = 1 + k1 * r2 + k2 * r2 ** 2 + k3 * r2 ** 3;
    const distortedX = x * radial + 2 * p1 * x * y + p2 * (r2 + 2 * x * x);
    const distortedY = y * radial + p1 * (r2 + 2 * y * y) + 2 * p2 * x * y;
    const error = Math.hypot(
      fx * distortedX + cx - imagePoint.x,
      fy * distortedY + cy - imagePoint.y,
    );
    if (!Number.isFinite(error)) return null;
    perPointPx.push(error);
  }
  return {
    perPointPx,
    meanPx:
      perPointPx.reduce((sum, value) => sum + value, 0) / perPointPx.length,
    rmsePx: Math.sqrt(
      perPointPx.reduce((sum, value) => sum + value * value, 0) /
        perPointPx.length,
    ),
  };
}
