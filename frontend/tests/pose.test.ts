import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calculateReprojectionError,
  eulerXyzFromRotation,
  extrinsicXyzFromRotation,
  rotationFromEulerXyz,
  rotationFromExtrinsicXyz,
} from "../src/features/annotation/poseMath.ts";
import {
  clearRefinementHistory,
  commitPose,
  createPoseHistory,
  redoPose,
  undoPose,
} from "../src/features/annotation/poseHistory.ts";
import {
  analyzeDepthResiduals,
  createMaskCentroidRayPose,
} from "../src/features/annotation/depthTranslationRefinement.ts";
import type { Camera, Pose } from "../src/features/annotation/types.ts";

const identity: Pose["rotationMatrix"] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];
const camera: Camera = {
  intrinsics: { fx: 100, fy: 200, cx: 10, cy: 20 },
  imageSize: { width: 2, height: 2 },
  distortion: { k1: 0, k2: 0, k3: 0, p1: 0, p2: 0 },
};
const pose: Pose = { rotationMatrix: identity, translation: [0, 0, 100] };
function near(actual: number, expected: number, tolerance = 1e-8) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} ≠ ${expected}`);
}
function matrixNear(
  actual: Pose["rotationMatrix"],
  expected: Pose["rotationMatrix"],
) {
  actual.flat().forEach((value, i) => near(value, expected.flat()[i]));
}

test("外因性XYZは固定軸の順番で回転する", () => {
  // Xで90°回転したY軸はZ軸へ移り、その後のYで90°回転するとX軸になる。
  const rotation = rotationFromExtrinsicXyz([90, 90, 0]);
  near(rotation[0][1], 1);
  near(rotation[1][1], 0);
  near(rotation[2][1], 0);
});

test("一般角度・±90°・特異点付近の変換で元の回転を保つ", () => {
  for (const angles of [
    [23, -47, 81],
    [-170, 45, 179],
    [32, 90, -15],
    [32, -90, -15],
    [0, 89.99999, 150],
    [20, 130, 70],
  ]) {
    const rotation = rotationFromExtrinsicXyz(
      angles as [number, number, number],
    );
    matrixNear(
      rotationFromExtrinsicXyz(extrinsicXyzFromRotation(rotation)),
      rotation,
    );
  }
});

test("再投影はMeanとRMSEをそれぞれ計算し、手動の移動も反映する", () => {
  const correspondences = [
    { id: 1, objectPoint: { x: 0, y: 0, z: 0 }, imagePoint: { x: 13, y: 24 } },
    { id: 2, objectPoint: { x: 10, y: 0, z: 0 }, imagePoint: { x: 20, y: 20 } },
  ];
  const initial = calculateReprojectionError(pose, camera, correspondences)!;
  assert.deepEqual(initial.perPointPx, [5, 0]);
  near(initial.meanPx, 2.5);
  near(initial.rmsePx, Math.sqrt(12.5));
  const moved = calculateReprojectionError(
    { ...pose, translation: [10, 0, 100] },
    camera,
    correspondences,
  )!;
  near(moved.perPointPx[0], Math.sqrt(65));
  near(moved.perPointPx[1], 10);
});

test("再投影は回転と全5個の歪み係数を反映する", () => {
  const distorted = {
    ...camera,
    distortion: { k1: 0.1, k2: 0.2, k3: 0.3, p1: 0.01, p2: 0.02 },
  };
  // 正規化座標(0.1, 0.2)、r²=0.05。歪み後は(0.10235375, 0.2032075)。
  const result = calculateReprojectionError(
    { ...pose, rotationMatrix: rotationFromExtrinsicXyz([0, 0, 90]) },
    distorted,
    [
      {
        id: 1,
        objectPoint: { x: 20, y: -10, z: 0 },
        imagePoint: { x: 20.235375, y: 60.6415 },
      },
    ],
  )!;
  near(result.meanPx, 0);
});

test("対応点なし・後方の点・不正な投影は通常の誤差として表示しない", () => {
  assert.equal(calculateReprojectionError(pose, camera, []), null);
  const points = [
    { id: 1, objectPoint: { x: 0, y: 0, z: -100 }, imagePoint: { x: 0, y: 0 } },
  ];
  assert.equal(calculateReprojectionError(pose, camera, points), null);
  assert.equal(
    calculateReprojectionError(
      { ...pose, translation: [NaN, 0, 100] },
      camera,
      points,
    ),
    null,
  );
});

test("Undo/RedoはPnP・手動調整・復元を往復し、PnP基準も復元する", () => {
  const pnp = { pnpPose: pose, pose, refinement: null };
  const adjusted = {
    ...pnp,
    pose: { ...pose, translation: [1, 2, 100] as [number, number, number] },
  };
  let history = commitPose(createPoseHistory(), pnp);
  history = commitPose(history, adjusted);
  history = commitPose(history, pnp);
  history = undoPose(history);
  assert.equal(history.present, adjusted);
  history = undoPose(history);
  assert.equal(history.present, pnp);
  history = undoPose(history);
  assert.equal(history.present.pose, null);
  history = redoPose(redoPose(redoPose(history)));
  assert.equal(history.present, pnp);
  const secondPnp = { ...pnp, pnpPose: adjusted.pose, pose: adjusted.pose };
  history = commitPose(history, secondPnp);
  assert.equal(undoPose(history).present.pnpPose, pose);
  assert.equal(redoPose(undoPose(history)).present.pnpPose, adjusted.pose);
});

test("Undo後の新しい編集でRedo履歴を消し、無変更は履歴に追加しない", () => {
  let history = commitPose(createPoseHistory(), {
    pnpPose: pose,
    pose,
    refinement: null,
  });
  history = commitPose(history, {
    ...history.present,
    pose: { ...pose, translation: [1, 0, 100] },
  });
  history = undoPose(history);
  history = commitPose(history, {
    ...history.present,
    pose: { ...pose, translation: [2, 0, 100] },
  });
  assert.equal(history.future.length, 0);
  assert.equal(
    commitPose(history, { ...history.present }).past.length,
    history.past.length,
  );
  assert.equal(undoPose(createPoseHistory()).past.length, 0);
  assert.equal(redoPose(createPoseHistory()).future.length, 0);
});

test("Depth補正は手動の現在姿勢から移動し、回転を維持する。補正後の誤差も再評価できる", () => {
  const cad = {
    width: 2,
    height: 2,
    values: new Float32Array([100, 100, 100, 100]),
    mask: new Uint8Array([1, 1, 1, 1]),
  };
  const observed = {
    width: 2,
    height: 2,
    values: new Uint16Array([110, 110, 110, 0]),
  };
  const before = analyzeDepthResiduals(cad, observed, 1);
  const manualPose: Pose = {
    rotationMatrix: rotationFromExtrinsicXyz([12, 23, 34]),
    translation: [5, 6, 100],
  };
  const refined = createMaskCentroidRayPose(manualPose, camera, before);
  assert.deepEqual(refined.rotationMatrix, manualPose.rotationMatrix);
  near(refined.translation[0], 4.1);
  near(refined.translation[1], 5.05);
  near(refined.translation[2], 110);
  const after = analyzeDepthResiduals(
    { ...cad, values: new Float32Array([110, 110, 110, 110]) },
    observed,
    1,
  );
  near(after.medianAbsoluteErrorMm, 0);
  const afterManualMove = analyzeDepthResiduals(
    { ...cad, values: new Float32Array([115, 115, 115, 115]) },
    observed,
    1,
  );
  near(afterManualMove.medianAbsoluteErrorMm, 5);
  near(afterManualMove.medianErrorMm, -5);
  const refinement = {
    deltaZMm: 10,
    maskCentroid: before.maskCentroid,
    translationOffsetMm: [-0.9, -0.95, 10] as [number, number, number],
    initialStatistics: before,
    refinedPose: refined,
    refinedStatistics: after,
  };
  let history = commitPose(createPoseHistory(), {
    pnpPose: pose,
    pose: manualPose,
    refinement: null,
  });
  history = commitPose(history, {
    ...history.present,
    pose: refined,
    refinement,
  });
  assert.equal(redoPose(undoPose(history)).present.refinement, refinement);
  history = clearRefinementHistory(undoPose(history));
  assert.equal(redoPose(history).present.refinement, null);
});

test("Residual medianとMedian |error|は別々に評価する", () => {
  const statistics = analyzeDepthResiduals(
    {
      width: 3,
      height: 1,
      values: new Float32Array([100, 100, 100]),
      mask: new Uint8Array([1, 1, 1]),
    },
    { width: 3, height: 1, values: new Uint16Array([90, 100, 110]) },
    1,
  );
  assert.equal(statistics.medianErrorMm, 0);
  assert.equal(statistics.medianAbsoluteErrorMm, 10);
});

test("内因性XYZは移動軸まわりの回転で、外因性XYZとは異なる", () => {
  const intrinsic = rotationFromEulerXyz([90, 90, 0], "intrinsic");
  // Y軸をY回転で維持した後、X回転でZ軸へ移す。
  near(intrinsic[0][1], 0);
  near(intrinsic[1][1], 0);
  near(intrinsic[2][1], 1);
  const extrinsic = rotationFromEulerXyz([90, 90, 0], "extrinsic");
  near(extrinsic[0][1], 1);
});

test("内因性・外因性の切り替えと特異点でも同じ姿勢を表現できる", () => {
  for (const convention of ["intrinsic", "extrinsic"] as const) {
    for (const angles of [
      [23, -47, 81],
      [-170, 45, 179],
      [32, 90, -15],
      [32, -90, -15],
      [0, 89.99999, 150],
      [20, 130, 70],
    ]) {
      const rotation = rotationFromEulerXyz(
        angles as [number, number, number],
        convention,
      );
      for (const representation of ["intrinsic", "extrinsic"] as const) {
        matrixNear(
          rotationFromEulerXyz(
            eulerXyzFromRotation(rotation, representation),
            representation,
          ),
          rotation,
        );
      }
    }
  }
});

test("連続した数値の即時反映をUndoの1操作にまとめ、Redoで最終値に戻す", () => {
  let history = commitPose(createPoseHistory(), {
    pnpPose: pose,
    pose,
    refinement: null,
  });
  const initialHistoryLength = history.past.length;
  for (const x of [0.1, 0.2, 0.3]) {
    history = commitPose(
      history,
      { ...history.present, pose: { ...pose, translation: [x, 0, 100] } },
      x !== 0.1,
    );
    near(history.present.pose!.translation[0], x);
  }
  assert.equal(history.past.length, initialHistoryLength + 1);
  const restored = undoPose(history);
  assert.equal(restored.present.pose, pose);
  near(redoPose(restored).present.pose!.translation[0], 0.3);
  history = commitPose(history, {
    ...history.present,
    pose: { ...pose, translation: [0.3, 1, 100] },
  });
  assert.equal(history.past.length, initialHistoryLength + 2);
  near(undoPose(history).present.pose!.translation[1], 0);
});
