import type { DepthImage } from "./depthPng";
import type { Camera, Point2, Pose } from "./types";

export type CadDepthMap = {
  width: number;
  height: number;
  // OpenCVカメラ座標系の正のZを、CADと同じ長さ単位で保持する。
  values: Float32Array;
  // CADがレンダリングされた画素を1、それ以外を0にする。
  mask: Uint8Array;
};

export type DepthResidualStatistics = {
  maskPixelCount: number;
  validDepthPixelCount: number;
  validDepthRatio: number;
  maskCentroid: Point2;
  medianErrorMm: number;
  medianAbsoluteErrorMm: number;
};

export type DepthTranslationRefinementResult = {
  deltaZMm: number;
  maskCentroid: Point2;
  translationOffsetMm: [number, number, number];
  initialStatistics: DepthResidualStatistics;
  refinedPose: Pose;
  refinedStatistics: DepthResidualStatistics;
};

function median(values: number[]): number {
  if (values.length === 0) {
    throw new Error("中央値を計算できる値がありません。");
  }

  values.sort((left, right) => left - right);
  const upperIndex = Math.floor(values.length / 2);
  if (values.length % 2 === 1) {
    return values[upperIndex];
  }

  return (values[upperIndex - 1] + values[upperIndex]) / 2;
}

export function analyzeDepthResiduals(
  cadDepth: CadDepthMap,
  observedDepth: DepthImage,
  depthScaleMm: number,
): DepthResidualStatistics {
  if (
    cadDepth.width !== observedDepth.width ||
    cadDepth.height !== observedDepth.height
  ) {
    throw new Error("CAD深度と観測深度の画像サイズが一致していません。");
  }
  if (!Number.isFinite(depthScaleMm) || depthScaleMm <= 0) {
    throw new Error("mm / valueには正の数を指定してください。");
  }

  const pixelCount = cadDepth.width * cadDepth.height;
  if (
    cadDepth.values.length !== pixelCount ||
    cadDepth.mask.length !== pixelCount ||
    observedDepth.values.length !== pixelCount
  ) {
    throw new Error("深度配列の要素数が画像サイズと一致していません。");
  }

  let maskPixelCount = 0;
  let validDepthPixelCount = 0;
  let centroidXSum = 0;
  let centroidYSum = 0;
  const residuals: number[] = [];
  const absoluteResiduals: number[] = [];

  for (let index = 0; index < pixelCount; index += 1) {
    if (cadDepth.mask[index] === 0) {
      continue;
    }

    const x = index % cadDepth.width;
    const y = Math.floor(index / cadDepth.width);
    maskPixelCount += 1;
    // WebGLのフラグメントは画素中心に生成されるため、0.5を加えた座標で重心を求める。
    centroidXSum += x + 0.5;
    centroidYSum += y + 0.5;

    const observedValue = observedDepth.values[index];
    const renderedDepth = cadDepth.values[index];
    if (
      observedValue === 0 ||
      !Number.isFinite(renderedDepth) ||
      renderedDepth <= 0
    ) {
      continue;
    }

    const observedDepthMm = observedValue * depthScaleMm;
    const residual = observedDepthMm - renderedDepth;
    residuals.push(residual);
    absoluteResiduals.push(Math.abs(residual));
    validDepthPixelCount += 1;
  }

  if (maskPixelCount === 0) {
    throw new Error("CADが深度画像内にレンダリングされませんでした。");
  }
  if (validDepthPixelCount === 0) {
    throw new Error("CADマスク内に有効な観測深度がありません。");
  }

  return {
    maskPixelCount,
    validDepthPixelCount,
    validDepthRatio: validDepthPixelCount / maskPixelCount,
    maskCentroid: {
      x: centroidXSum / maskPixelCount,
      y: centroidYSum / maskPixelCount,
    },
    medianErrorMm: median(residuals),
    medianAbsoluteErrorMm: median(absoluteResiduals),
  };
}

function poseWithTranslation(
  pose: Pose,
  translation: [number, number, number],
): Pose {
  return {
    rotationMatrix: [
      [...pose.rotationMatrix[0]],
      [...pose.rotationMatrix[1]],
      [...pose.rotationMatrix[2]],
    ],
    translation,
  };
}

export function createMaskCentroidRayPose(
  initialPose: Pose,
  camera: Camera,
  statistics: DepthResidualStatistics,
): Pose {
  const deltaZMm = statistics.medianErrorMm;
  const [translationX, translationY, translationZ] = initialPose.translation;
  const { fx, fy, cx, cy } = camera.intrinsics;
  const rayXPerZ = (statistics.maskCentroid.x - cx) / fx;
  const rayYPerZ = (statistics.maskCentroid.y - cy) / fy;

  return poseWithTranslation(initialPose, [
    translationX + deltaZMm * rayXPerZ,
    translationY + deltaZMm * rayYPerZ,
    translationZ + deltaZMm,
  ]);
}
