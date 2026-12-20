import * as THREE from "three";
import type { Camera } from "./types.ts";

export type PointColorMode = "depth" | "image" | "normal";
export type ColorImage = {
  width: number;
  height: number;
  data: Uint8ClampedArray;
};

// 表示座標をカメラ座標に戻して、元画像の画素へ投影する。
export function imagePointColor(
  x: number,
  y: number,
  z: number,
  camera: Camera,
  image: ColorImage,
  applyDistortion = true,
): [number, number, number] | null {
  if (!(z > 0)) return null;
  const nx = x / z,
    ny = y / z;
  const { k1, k2, k3, p1, p2 } = applyDistortion
    ? camera.distortion
    : { k1: 0, k2: 0, k3: 0, p1: 0, p2: 0 };
  const r2 = nx * nx + ny * ny;
  const radial = 1 + k1 * r2 + k2 * r2 * r2 + k3 * r2 * r2 * r2;
  const u = Math.round(
    camera.intrinsics.fx *
      (nx * radial + 2 * p1 * nx * ny + p2 * (r2 + 2 * nx * nx)) +
      camera.intrinsics.cx,
  );
  const v = Math.round(
    camera.intrinsics.fy *
      (ny * radial + p1 * (r2 + 2 * ny * ny) + 2 * p2 * nx * ny) +
      camera.intrinsics.cy,
  );
  if (
    !Number.isFinite(u) ||
    !Number.isFinite(v) ||
    u < 0 ||
    v < 0 ||
    u >= image.width ||
    v >= image.height
  )
    return null;
  const i = (v * image.width + u) * 4;
  const color = new THREE.Color().setRGB(
    image.data[i] / 255,
    image.data[i + 1] / 255,
    image.data[i + 2] / 255,
    THREE.SRGBColorSpace,
  );
  return [color.r, color.g, color.b];
}

// 対称行列の最小固有値に対応する方向をヤコビ法で求める。
function smallestEigenvector(
  matrix: number[],
): [number, number, number] | null {
  const vectors = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (let iteration = 0; iteration < 16; iteration++) {
    let p = 0,
      q = 1;
    if (Math.abs(matrix[2]) > Math.abs(matrix[p * 3 + q])) {
      p = 0;
      q = 2;
    }
    if (Math.abs(matrix[5]) > Math.abs(matrix[p * 3 + q])) {
      p = 1;
      q = 2;
    }
    const pq = matrix[p * 3 + q];
    if (
      Math.abs(pq) <=
      Number.EPSILON *
        Math.max(Math.abs(matrix[0]), Math.abs(matrix[4]), Math.abs(matrix[8]))
    )
      break;
    const angle =
      0.5 * Math.atan2(2 * pq, matrix[q * 3 + q] - matrix[p * 3 + p]);
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const pp = matrix[p * 3 + p],
      qq = matrix[q * 3 + q];
    for (let k = 0; k < 3; k++) {
      if (k === p || k === q) continue;
      const kp = matrix[k * 3 + p],
        kq = matrix[k * 3 + q];
      matrix[k * 3 + p] = matrix[p * 3 + k] = c * kp - s * kq;
      matrix[k * 3 + q] = matrix[q * 3 + k] = s * kp + c * kq;
    }
    matrix[p * 3 + p] = c * c * pp - 2 * s * c * pq + s * s * qq;
    matrix[q * 3 + q] = s * s * pp + 2 * s * c * pq + c * c * qq;
    matrix[p * 3 + q] = matrix[q * 3 + p] = 0;
    for (let k = 0; k < 3; k++) {
      const vp = vectors[k * 3 + p],
        vq = vectors[k * 3 + q];
      vectors[k * 3 + p] = c * vp - s * vq;
      vectors[k * 3 + q] = s * vp + c * vq;
    }
  }
  const order = [0, 1, 2].sort((a, b) => matrix[a * 3 + a] - matrix[b * 3 + b]);
  // 直線状の近傍は面の向きを一意に決められない。
  if (
    !(matrix[order[1] * 3 + order[1]] > matrix[order[2] * 3 + order[2]] * 1e-6)
  )
    return null;
  const i = order[0];
  return [vectors[i], vectors[3 + i], vectors[6 + i]];
}

// 点の空間格子から近傍を探し、複数点に最もよく合う面の法線を求める。
export function normalColors(positions: Float32Array): Float32Array {
  const count = positions.length / 3;
  const colors = new Float32Array(positions.length).fill(0.5);
  if (count < 3) return colors;
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    minX = Math.min(minX, positions[i]);
    maxX = Math.max(maxX, positions[i]);
    minY = Math.min(minY, positions[i + 1]);
    maxY = Math.max(maxY, positions[i + 1]);
    minZ = Math.min(minZ, positions[i + 2]);
    maxZ = Math.max(maxZ, positions[i + 2]);
  }
  const extent = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
  if (!(extent > 0)) return colors;
  // 平面状の点群にも近傍が入るよう、体積ではなく面積を基準に格子幅を決める。
  const volume = (maxX - minX) * (maxY - minY) * (maxZ - minZ);
  const cell =
    Math.max(
      extent / Math.max(1, Math.sqrt(count)),
      Math.cbrt(volume / count),
    ) * 3;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  const coord = (v: number, min: number) => Math.floor((v - min) / cell);
  for (let i = 0; i < count; i++) {
    const p = i * 3,
      k = key(
        coord(positions[p], minX),
        coord(positions[p + 1], minY),
        coord(positions[p + 2], minZ),
      );
    const bucket = grid.get(k);
    if (bucket) bucket.push(i);
    else grid.set(k, [i]);
  }
  for (let i = 0; i < count; i++) {
    const p = i * 3,
      gx = coord(positions[p], minX),
      gy = coord(positions[p + 1], minY),
      gz = coord(positions[p + 2], minZ);
    const neighbors: { d: number; x: number; y: number; z: number }[] = [];
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = grid.get(key(gx + dx, gy + dy, gz + dz));
          if (!bucket) continue;
          // 密集した格子での処理量を制限する。
          const step = Math.max(1, Math.ceil(bucket.length / 256));
          for (let j = 0; j < bucket.length; j += step) {
            const q = bucket[j] * 3;
            if (q === p) continue;
            const x = positions[q] - positions[p],
              y = -(positions[q + 1] - positions[p + 1]),
              z = -(positions[q + 2] - positions[p + 2]);
            const d = x * x + y * y + z * z;
            if (d > 0 && d <= cell * cell * 4) neighbors.push({ d, x, y, z });
          }
        }
    neighbors.sort((a, b) => a.d - b.d);
    if (neighbors.length < 2) continue;
    // 最も近い16点と対象点の重心・共分散から局所的な平面を推定する。
    const nearest = neighbors.slice(0, 16);
    const size = nearest.length + 1;
    let cx = 0,
      cy = 0,
      cz = 0;
    for (const n of nearest) {
      cx += n.x;
      cy += n.y;
      cz += n.z;
    }
    cx /= size;
    cy /= size;
    cz /= size;
    let xx = cx * cx,
      xy = cx * cy,
      xz = cx * cz;
    let yy = cy * cy,
      yz = cy * cz,
      zz = cz * cz;
    for (const n of nearest) {
      const x = n.x - cx,
        y = n.y - cy,
        z = n.z - cz;
      xx += x * x;
      xy += x * y;
      xz += x * z;
      yy += y * y;
      yz += y * z;
      zz += z * z;
    }
    const normal = smallestEigenvector([xx, xy, xz, xy, yy, yz, xz, yz, zz]);
    if (!normal) continue;
    let [x, y, z] = normal;
    // 符号をカメラ座標のZ正方向に揃え、視点操作で色が変わらないようにする。
    if (z < 0 || (z === 0 && (y < 0 || (y === 0 && x < 0)))) {
      x = -x;
      y = -y;
      z = -z;
    }
    colors[p] = (x + 1) / 2;
    colors[p + 1] = (y + 1) / 2;
    colors[p + 2] = (z + 1) / 2;
  }
  return colors;
}
