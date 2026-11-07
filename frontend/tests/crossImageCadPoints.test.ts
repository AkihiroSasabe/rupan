import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addCorrespondenceToState,
  cadPointsForModel,
  correspondenceEditTargets,
  createAnnotationInstance,
  removeCorrespondenceFromState,
  replaceImageInstances,
  replaceInstances,
  resolveCorrespondences,
  updateCorrespondenceInState,
  type AnnotationState,
} from "../src/features/annotation/annotationState.ts";
import { commitPose } from "../src/features/annotation/poseHistory.ts";

function initial(): AnnotationState {
  return {
    cadPoints: [],
    instances: [
      createAnnotationInstance(
        "first",
        0,
        "blob:same",
        "part.glb",
        "image-1",
        "cad-1",
      ),
      createAnnotationInstance(
        "second",
        0,
        "blob:same",
        "part.glb",
        "image-2",
        "cad-1",
      ),
      createAnnotationInstance(
        "other",
        1,
        "blob:other",
        "part.glb",
        "image-2",
        "cad-2",
      ),
    ],
  };
}
function shared(): AnnotationState {
  const state = addCorrespondenceToState(
    initial(),
    "first",
    1,
    { x: 10, y: 20 },
    { kind: "new", id: "point-a", objectPoint: { x: 1, y: 2, z: 3 } },
  );
  return addCorrespondenceToState(
    state,
    "second",
    2,
    { x: 100, y: 200 },
    { kind: "existing", id: "point-a" },
  );
}

test("異なる画像でも同一CADの点をIDで共有し、同名の別CADでは再利用できない", () => {
  const state = shared();
  assert.equal(state.cadPoints.length, 1);
  assert.equal(cadPointsForModel(state, "cad-1")[0].instanceCount, 2);
  const first = resolveCorrespondences(state.instances[0], state.cadPoints)[0];
  const second = resolveCorrespondences(state.instances[1], state.cadPoints)[0];
  assert.equal(first.objectPoint, second.objectPoint);
  assert.deepEqual(first.imagePoint, { x: 10, y: 20 });
  assert.deepEqual(second.imagePoint, { x: 100, y: 200 });
  assert.equal(
    addCorrespondenceToState(
      state,
      "other",
      3,
      { x: 0, y: 0 },
      { kind: "existing", id: "point-a" },
    ),
    state,
  );
});

test("一方の画像の対応を削除しても共有点は残り、全画像の最後の参照が消えると自動削除する", () => {
  const state = shared();
  const one = removeCorrespondenceFromState(state, "first", 1);
  assert.equal(one.cadPoints.length, 1);
  assert.equal(cadPointsForModel(one, "cad-1")[0].instanceCount, 1);
  const none = removeCorrespondenceFromState(one, "second", 2);
  assert.equal(none.cadPoints.length, 0);
});

test("画像単位のインスタンス変更では他画像の点を残し、未使用点の削除後はIDを保って表示名を詰める", () => {
  let state = shared();
  state = addCorrespondenceToState(
    state,
    "second",
    3,
    { x: 30, y: 40 },
    { kind: "new", id: "point-b", objectPoint: { x: 4, y: 5, z: 6 } },
  );
  const firstRemoved = replaceImageInstances(state, "image-1", []);
  assert.equal(firstRemoved.cadPoints.length, 2);
  assert.deepEqual(
    cadPointsForModel(firstRemoved, "cad-1").map((point) => point.label),
    ["A", "B"],
  );
  const lastRemoved = removeCorrespondenceFromState(firstRemoved, "second", 2);
  assert.deepEqual(
    cadPointsForModel(lastRemoved, "cad-1").map((point) => [
      point.id,
      point.label,
    ]),
    [["point-b", "A"]],
  );
  assert.equal(
    lastRemoved.instances.find((instance) => instance.id === "second")!
      .correspondences[0].cadPointId,
    "point-b",
  );
  assert.equal(
    replaceImageInstances(lastRemoved, "image-2", []).cadPoints.length,
    0,
  );
});

test("3D編集は全画像に反映し、各画像の2D座標と姿勢・Undo/Redo履歴を保持する", () => {
  const state = shared();
  for (const instance of state.instances.slice(0, 2)) {
    instance.poseHistory = commitPose(instance.poseHistory, {
      pose: {
        rotationMatrix: [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
        translation: [10, 20, 500],
      },
      pnpPose: null,
      refinement: null,
    });
    instance.isSolving = true;
  }
  const updated = {
    ...resolveCorrespondences(state.instances[0], state.cadPoints)[0],
    objectPoint: { x: 7, y: 8, z: 9 },
  };
  assert.deepEqual(correspondenceEditTargets(state, "first", updated), [
    "first",
    "second",
  ]);
  const changed = updateCorrespondenceInState(state, "first", updated);
  for (let index = 0; index < 2; index += 1) {
    assert.equal(
      changed.instances[index].poseHistory,
      state.instances[index].poseHistory,
    );
    assert.equal(changed.instances[index].isSolving, false);
    const point = resolveCorrespondences(
      changed.instances[index],
      changed.cadPoints,
    )[0];
    assert.deepEqual(point.objectPoint, { x: 7, y: 8, z: 9 });
    assert.deepEqual(
      point.imagePoint,
      state.instances[index].correspondences[0].imagePoint,
    );
  }
  const imageOnly = { ...updated, imagePoint: { x: 50, y: 60 } };
  assert.deepEqual(correspondenceEditTargets(changed, "first", imageOnly), [
    "first",
  ]);
});

test("CADを変更した画像の点だけを外し、別画像から参照される点は保持する", () => {
  const state = shared();
  const changed = replaceImageInstances(state, "image-1", [
    {
      ...state.instances[0],
      cadModelId: "cad-2",
      cadModelUrl: "blob:other",
      correspondences: [],
    },
  ]);
  assert.equal(changed.cadPoints.length, 1);
  assert.equal(cadPointsForModel(changed, "cad-1")[0].instanceCount, 1);
  assert.equal(
    replaceInstances(
      changed,
      changed.instances.filter((instance) => instance.id !== "second"),
    ).cadPoints.length,
    0,
  );
});
