import type { Pose } from "./types";

export type IcpStep = {
  pose: Pose;
  count: number;
  candidates: number;
  rmse: number;
  weak: boolean;
  translationMm: number;
  rotationDegrees: number;
};

// カメラ座標系で求めた補正を、objectからcameraへの既存姿勢に左から合成する。
export function composeIcpStep(pose: Pose, result: number[]): IcpStep {
  const r = [result.slice(5, 8), result.slice(8, 11), result.slice(11, 14)];
  const t = result.slice(14, 17);
  const rotationMatrix = r.map((row) =>
    [0, 1, 2].map((column) =>
      row.reduce((sum, v, k) => sum + v * pose.rotationMatrix[k][column], 0),
    ),
  ) as Pose["rotationMatrix"];
  const translation = r.map((row, i) =>
    row.reduce((sum, v, k) => sum + v * pose.translation[k], t[i]),
  ) as Pose["translation"];
  const translationMm = Math.hypot(
    ...translation.map((v, i) => v - pose.translation[i]),
  );
  const cos = Math.max(-1, Math.min(1, (r[0][0] + r[1][1] + r[2][2] - 1) / 2));
  return {
    pose: { rotationMatrix, translation },
    count: result[1],
    candidates: result[2],
    rmse: result[3],
    weak: result[4] !== 0,
    translationMm,
    rotationDegrees: (Math.acos(cos) * 180) / Math.PI,
  };
}
