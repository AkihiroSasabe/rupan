import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addCorrespondenceToState,
  cadPointLabel,
  cadPointsForModel,
  correspondenceEditTargets,
  createAnnotationInstance,
  removeCorrespondenceFromState,
  replaceInstances,
  resolveCorrespondences,
  updateCorrespondenceInState,
  type AnnotationState,
} from "../src/features/annotation/annotationState.ts";
import { cadViewerMarkers } from "../src/features/annotation/cadMarkers.ts";
import { calculateReprojectionError } from "../src/features/annotation/poseMath.ts";
import {
  commitPose,
  redoPose,
  undoPose,
} from "../src/features/annotation/poseHistory.ts";
import type { Camera, Point3, Pose } from "../src/features/annotation/types.ts";

const origin: Point3 = { x: 0, y: 0, z: 0 };
const imagePoint = { x: 10, y: 20 };
const pnpPose: Pose = {
  rotationMatrix: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  translation: [0, 0, 100],
};
const manualPose: Pose = { ...pnpPose, translation: [5, 6, 100] };
const camera: Camera = {
  intrinsics: { fx: 100, fy: 100, cx: 10, cy: 20 },
  imageSize: { width: 640, height: 480 },
  distortion: { k1: 0, k2: 0, k3: 0, p1: 0, p2: 0 },
};

function initialState(): AnnotationState {
  return {
    instances: [
      createAnnotationInstance("first", 0),
      createAnnotationInstance("second", 1),
      createAnnotationInstance("other-cad", 2, "/other.glb", "other.glb"),
    ],
    cadPoints: [],
  };
}

function addPoint(
  state: AnnotationState,
  instanceId: string,
  id: number,
  objectPoint = origin,
): AnnotationState {
  return addCorrespondenceToState(state, instanceId, id, imagePoint, {
    kind: "new",
    id: `point-${id}`,
    objectPoint,
  });
}

function sharedState(): AnnotationState {
  return addCorrespondenceToState(
    addPoint(initialState(), "first", 1),
    "second",
    2,
    {
      x: 30,
      y: 40,
    },
    { kind: "existing", id: "point-1" },
  );
}

test("登録順にAから割り当て、Zの次はAA・AB、AZの次はBAになる", () => {
  assert.deepEqual([0, 1, 25, 26, 27, 51, 52, 701, 702].map(cadPointLabel), [
    "A",
    "B",
    "Z",
    "AA",
    "AB",
    "AZ",
    "BA",
    "ZZ",
    "AAA",
  ]);
});

test("共有点は一度だけ保存し、インスタンスごとに異なる画像座標で参照する", () => {
  const state = sharedState();
  assert.equal(state.cadPoints.length, 1);
  const [first, second] = state.instances.map((instance) =>
    resolveCorrespondences(instance, state.cadPoints),
  );
  assert.equal(first[0].objectPoint, second[0].objectPoint);
  assert.deepEqual(first[0].imagePoint, imagePoint);
  assert.deepEqual(second[0].imagePoint, { x: 30, y: 40 });
  assert.equal(
    cadPointsForModel(state, "/models/sample.glb")[0].instanceCount,
    2,
  );
  assert.equal("objectPoint" in state.instances[0].correspondences[0], false);
});

test("2個目で登録した点を最初のインスタンスでも再利用できる", () => {
  let state = addPoint(initialState(), "second", 1);
  state = addCorrespondenceToState(state, "first", 2, imagePoint, {
    kind: "existing",
    id: "point-1",
  });
  assert.equal(state.instances[0].correspondences[0].cadPointId, "point-1");
  assert.equal(state.cadPoints.length, 1);
});

test("同一インスタンスの重複選択・別CADの点・削除済みの点を登録できない", () => {
  const state = sharedState();
  for (const [instanceId, id] of [
    ["first", "point-1"],
    ["other-cad", "point-1"],
    ["first", "deleted"],
  ]) {
    assert.equal(
      addCorrespondenceToState(state, instanceId, 3, imagePoint, {
        kind: "existing",
        id,
      }),
      state,
    );
  }
  assert.equal(
    addCorrespondenceToState(state, "first", 3, imagePoint, {
      kind: "new",
      id: "point-1",
      objectPoint: origin,
    }),
    state,
  );
});

test("CAD座標の保存は全参照先に連動し、他インスタンスの2D座標は変えない", () => {
  const before = sharedState();
  const updated = {
    ...resolveCorrespondences(before.instances[0], before.cadPoints)[0],
    imagePoint: { x: 11, y: 21 },
    objectPoint: { x: 1, y: 2, z: 3 },
  };
  assert.deepEqual(correspondenceEditTargets(before, "first", updated), [
    "first",
    "second",
  ]);
  const after = updateCorrespondenceInState(before, "first", updated);
  const first = resolveCorrespondences(after.instances[0], after.cadPoints)[0];
  const second = resolveCorrespondences(after.instances[1], after.cadPoints)[0];
  assert.deepEqual(first.objectPoint, updated.objectPoint);
  assert.equal(first.objectPoint, second.objectPoint);
  assert.deepEqual(first.imagePoint, updated.imagePoint);
  assert.deepEqual(second.imagePoint, { x: 30, y: 40 });
  assert.deepEqual(before.cadPoints[0].objectPoint, origin);
});

test("画像座標だけの編集は他インスタンスの計算に影響しない", () => {
  const before = sharedState();
  before.instances[1] = { ...before.instances[1], isSolving: true };
  const updated = {
    ...resolveCorrespondences(before.instances[0], before.cadPoints)[0],
    imagePoint: { x: 99, y: 88 },
  };
  assert.deepEqual(correspondenceEditTargets(before, "first", updated), [
    "first",
  ]);
  const after = updateCorrespondenceInState(before, "first", updated);
  assert.equal(after.instances[1], before.instances[1]);
  assert.equal(after.instances[1].isSolving, true);
});

test("最後の参照を削除したときだけ共有点が消え、残った文字を詰め直す", () => {
  let state = sharedState();
  state = addPoint(state, "first", 3);
  state = addPoint(state, "first", 4);
  state = removeCorrespondenceFromState(state, "first", 1);
  assert.equal(state.cadPoints.length, 3);
  state = removeCorrespondenceFromState(state, "second", 2);
  assert.deepEqual(
    cadPointsForModel(state, "/models/sample.glb").map((point) => [
      point.id,
      point.label,
    ]),
    [
      ["point-3", "A"],
      ["point-4", "B"],
    ],
  );
  state = addPoint(state, "second", 5);
  assert.deepEqual(
    cadPointsForModel(state, "/models/sample.glb").map((point) => point.label),
    ["A", "B", "C"],
  );
  assert.equal(state.instances[0].correspondences[0].cadPointId, "point-3");
  assert.equal(
    resolveCorrespondences(state.instances[0], state.cadPoints)[0].cadPointId,
    "point-3",
  );
});

test("インスタンス削除・CAD変更・画像変更でも未使用点を残さず、CADごとに文字を割り当てる", () => {
  let state = addPoint(sharedState(), "first", 3);
  state = addPoint(state, "other-cad", 4);
  assert.deepEqual(
    cadPointsForModel(state, "/other.glb").map((point) => point.label),
    ["A"],
  );
  state = replaceInstances(
    state,
    state.instances.filter((instance) => instance.id !== "first"),
  );
  assert.deepEqual(
    state.cadPoints.map((point) => point.id),
    ["point-1", "point-4"],
  );
  state = replaceInstances(
    state,
    state.instances.map((instance) =>
      instance.id === "second"
        ? createAnnotationInstance(
            "second",
            1,
            "/different.glb",
            "different.glb",
          )
        : instance,
    ),
  );
  assert.deepEqual(
    state.cadPoints.map((point) => point.id),
    ["point-4"],
  );
  state = replaceInstances(state, [createAnnotationInstance("new-image", 0)]);
  assert.deepEqual(state.cadPoints, []);
});

test("共有点の表示名が変わっても既存の参照とCAD選択をIDで維持できる", () => {
  let state = addPoint(initialState(), "first", 1);
  state = addPoint(state, "first", 2, { x: 2, y: 3, z: 4 });
  state = addCorrespondenceToState(state, "second", 3, imagePoint, {
    kind: "existing",
    id: "point-2",
  });
  state = removeCorrespondenceFromState(state, "first", 1);
  assert.equal(cadPointsForModel(state, "/models/sample.glb")[0].label, "A");
  const updated = {
    ...resolveCorrespondences(state.instances[1], state.cadPoints)[0],
    objectPoint: { x: 9, y: 8, z: 7 },
  };
  state = updateCorrespondenceInState(state, "second", updated);
  assert.deepEqual(
    resolveCorrespondences(state.instances[0], state.cadPoints)[0].objectPoint,
    updated.objectPoint,
  );
});

test("対応点の追加・削除・共有点編集でも姿勢・PnP基準・Undo/Redo履歴を保持する", () => {
  let state = sharedState();
  state.instances = state.instances.map((instance) => {
    let history = commitPose(instance.poseHistory, {
      pose: pnpPose,
      pnpPose,
      refinement: null,
    });
    history = commitPose(history, { ...history.present, pose: manualPose });
    history = undoPose(history);
    return {
      ...instance,
      poseHistory: history,
      isSolving: true,
      isDepthRefining: true,
    };
  });
  const histories = state.instances.map((instance) => instance.poseHistory);
  state = addPoint(state, "first", 3);
  state = removeCorrespondenceFromState(state, "first", 3);
  const updated = {
    ...resolveCorrespondences(state.instances[0], state.cadPoints)[0],
    objectPoint: { x: 10, y: 20, z: 30 },
  };
  state = updateCorrespondenceInState(state, "first", updated);
  state.instances.forEach((instance, index) =>
    assert.equal(instance.poseHistory, histories[index]),
  );
  for (const instance of state.instances.slice(0, 2)) {
    assert.equal(instance.isSolving, false);
    assert.equal(instance.isDepthRefining, false);
    assert.equal(instance.poseHistory.present.pnpPose, pnpPose);
    assert.equal(redoPose(instance.poseHistory).present.pose, manualPose);
  }
  assert.equal(state.instances[2].isSolving, true);
  state = removeCorrespondenceFromState(state, "first", 1);
  assert.equal(state.instances[0].poseHistory, histories[0]);
  assert.equal(state.instances[0].poseHistory.present.pose, pnpPose);
});

test("手動補正済みの現在姿勢を共有点の編集後も維持し、誤差だけを再計算する", () => {
  let state = sharedState();
  state.instances[0].poseHistory = commitPose(state.instances[0].poseHistory, {
    pose: manualPose,
    pnpPose,
    refinement: null,
  });
  const before = calculateReprojectionError(
    manualPose,
    camera,
    resolveCorrespondences(state.instances[0], state.cadPoints),
  )!;
  state = updateCorrespondenceInState(state, "first", {
    ...resolveCorrespondences(state.instances[0], state.cadPoints)[0],
    objectPoint: { x: 10, y: 0, z: 0 },
  });
  assert.equal(state.instances[0].poseHistory.present.pose, manualPose);
  const after = calculateReprojectionError(
    manualPose,
    camera,
    resolveCorrespondences(state.instances[0], state.cadPoints),
  )!;
  assert.notEqual(before.meanPx, after.meanPx);
  const solved = commitPose(state.instances[0].poseHistory, {
    pose: pnpPose,
    pnpPose,
    refinement: null,
  });
  assert.equal(undoPose(solved).present.pose, manualPose);
  state = removeCorrespondenceFromState(state, "first", 1);
  assert.equal(
    calculateReprojectionError(
      manualPose,
      camera,
      resolveCorrespondences(state.instances[0], state.cadPoints),
    ),
    null,
  );
  assert.equal(state.instances[0].poseHistory.present.pose, manualPose);
});

test("CAD viewerは使用中のDを青い2として表示し、黄色のDを重ねない", () => {
  let state = initialState();
  for (const id of [1, 2, 3, 4]) state = addPoint(state, "first", id);
  for (const id of [1, 2, 4])
    state = addCorrespondenceToState(state, "second", id + 10, imagePoint, {
      kind: "existing",
      id: `point-${id}`,
    });
  const markers = cadViewerMarkers(
    cadPointsForModel(state, "/models/sample.glb"),
    resolveCorrespondences(state.instances[1], state.cadPoints),
    null,
  );
  assert.deepEqual(
    markers.map((marker) => [marker.cadPointId, marker.kind, marker.label]),
    [
      ["point-1", "correspondence", "0"],
      ["point-2", "correspondence", "1"],
      ["point-4", "correspondence", "2"],
      ["point-3", "shared", "C"],
    ],
  );
});

test("座標が同じ別の点は区別し、編集プレビューでは保存前の共有座標を変更しない", () => {
  let state = addPoint(initialState(), "first", 1);
  state = addPoint(state, "first", 2);
  state = addCorrespondenceToState(state, "second", 3, imagePoint, {
    kind: "existing",
    id: "point-1",
  });
  const correspondences = resolveCorrespondences(
    state.instances[1],
    state.cadPoints,
  );
  const points = cadPointsForModel(state, "/models/sample.glb");
  assert.equal(cadViewerMarkers(points, correspondences, null).length, 2);
  const draft = {
    ...correspondences[0],
    objectPoint: { x: 100, y: 200, z: 300 },
  };
  const preview = cadViewerMarkers(points, correspondences, draft);
  assert.deepEqual(preview[0].objectPoint, draft.objectPoint);
  assert.equal(preview[0].kind, "editing");
  assert.equal(
    preview.filter((marker) => marker.cadPointId === draft.cadPointId).length,
    1,
  );
  assert.deepEqual(
    resolveCorrespondences(state.instances[0], state.cadPoints)[0].objectPoint,
    origin,
  );
  assert.deepEqual(
    cadViewerMarkers(points, correspondences, null)[0].objectPoint,
    origin,
  );
});
