import * as THREE from "three";
import { isValidDepth, type DepthImage } from "./depthImage.ts";
import type { Camera } from "./types.ts";
import type { PointCloudData } from "./pointCloudData.ts";

type PointCloudGeometry = {
  geometry: THREE.BufferGeometry;
  pointCount: number;
};

export function createImportedPointCloudGeometry(
  cloud: PointCloudData,
  scaleMm: number,
  stride: number,
  useOriginalColors = true,
): PointCloudGeometry {
  if (!Number.isFinite(scaleMm) || scaleMm <= 0)
    throw new Error("mm/value must be a positive number.");
  const source = cloud.positions;
  let minDepth = Infinity;
  let maxDepth = -Infinity;
  let pointCount = 0;
  function valid(index: number) {
    return (
      Number.isFinite(Math.fround(source[index] * scaleMm)) &&
      Number.isFinite(Math.fround(source[index + 1] * scaleMm)) &&
      Number.isFinite(Math.fround(source[index + 2] * scaleMm))
    );
  }
  for (let i = 0; i < source.length; i += stride * 3) {
    if (!valid(i)) continue;
    minDepth = Math.min(minDepth, source[i + 2]);
    maxDepth = Math.max(maxDepth, source[i + 2]);
    pointCount++;
  }
  const positions = new Float32Array(pointCount * 3);
  const colors = new Float32Array(pointCount * 3);
  const range = Math.max(maxDepth - minDepth, Number.EPSILON);
  let target = 0;
  for (let i = 0; i < source.length; i += stride * 3) {
    if (!valid(i)) continue;
    // 投影した深度から復元せず、元のXYZをmmへ換算して表示する。
    positions[target] = source[i] * scaleMm;
    positions[target + 1] = -source[i + 1] * scaleMm;
    positions[target + 2] = -source[i + 2] * scaleMm;
    const originalColor = useOriginalColors
      ? cloud.colors?.subarray(i, i + 3)
      : null;
    if (originalColor?.every(Number.isFinite))
      colors.set(originalColor, target);
    else if (useOriginalColors && cloud.colors)
      colors.set([0.5, 0.5, 0.5], target);
    else {
      const depth = (source[i + 2] - minDepth) / range;
      colors.set(
        [0.2 + depth * 0.8, 0.85 - depth * 0.55, 1 - depth * 0.65],
        target,
      );
    }
    target += 3;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.computeBoundingBox();
  return { geometry, pointCount };
}

export function createPointCloudGeometry(
  depthImage: DepthImage,
  camera: Camera,
  depthScaleMm: number,
  stride: number,
): PointCloudGeometry {
  if (!Number.isFinite(depthScaleMm) || depthScaleMm <= 0) {
    throw new Error("mm/value must be a positive number.");
  }
  const { width, height, values } = depthImage;
  const { fx, fy, cx, cy } = camera.intrinsics;
  let pointCount = 0;
  let minDepth = Number.POSITIVE_INFINITY;
  let maxDepth = Number.NEGATIVE_INFINITY;

  // まず有効な点の数と、色付けに使う深度範囲を数える。
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const depthValue = values[y * width + x];
      if (
        !isValidDepth(depthValue) ||
        !isValidDepth(depthValue * depthScaleMm)
      ) {
        continue;
      }
      const depthMm = depthValue * depthScaleMm;
      minDepth = Math.min(minDepth, depthMm);
      maxDepth = Math.max(maxDepth, depthMm);
      pointCount += 1;
    }
  }

  const positions = new Float32Array(pointCount * 3);
  const colors = new Float32Array(pointCount * 3);
  const depthRange = Math.max(maxDepth - minDepth, Number.EPSILON);
  let pointIndex = 0;

  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const depthValue = values[y * width + x];
      if (
        !isValidDepth(depthValue) ||
        !isValidDepth(depthValue * depthScaleMm)
      ) {
        continue;
      }

      const depthMm = depthValue * depthScaleMm;
      const cameraX = ((x - cx) * depthMm) / fx;
      const cameraY = ((y - cy) * depthMm) / fy;

      // OpenCV座標系（Y下向き、Z前向き）をThree.js座標系へ変換する。
      positions[pointIndex * 3] = cameraX;
      positions[pointIndex * 3 + 1] = -cameraY;
      positions[pointIndex * 3 + 2] = -depthMm;

      // 手前を暖色、奥を寒色にして、形状と奥行きを読み取りやすくする。
      const normalizedDepth = (depthMm - minDepth) / depthRange;
      colors[pointIndex * 3] = 0.2 + normalizedDepth * 0.8;
      colors[pointIndex * 3 + 1] = 0.85 - normalizedDepth * 0.55;
      colors[pointIndex * 3 + 2] = 1 - normalizedDepth * 0.65;
      pointIndex += 1;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.computeBoundingBox();

  return { geometry, pointCount };
}
