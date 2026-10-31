import type { DepthTranslationRefinementResult } from "./depthTranslationRefinement";
import { posesEqual } from "./poseMath.ts";
import type { Pose } from "./types";

export type PoseSnapshot = {
  pnpPose: Pose | null;
  pose: Pose | null;
  refinement: DepthTranslationRefinementResult | null;
};

export type PoseHistory = {
  present: PoseSnapshot;
  past: PoseSnapshot[];
  future: PoseSnapshot[];
};

export function createPoseHistory(): PoseHistory {
  return {
    present: { pnpPose: null, pose: null, refinement: null },
    past: [],
    future: [],
  };
}

export function commitPose(
  history: PoseHistory,
  next: PoseSnapshot,
  replaceCurrent = false,
): PoseHistory {
  if (
    posesEqual(history.present.pose, next.pose) &&
    posesEqual(history.present.pnpPose, next.pnpPose)
  ) {
    return { ...history, present: next };
  }
  // 数値欄の編集中は姿勢を即時更新し、Undoでは編集開始前に戻れるようにする。
  const previous = history.past.at(-1);
  if (replaceCurrent && previous) {
    return {
      present: next,
      past: history.past,
      future: [],
    };
  }
  return {
    present: next,
    past: [...history.past.slice(-99), history.present],
    future: [],
  };
}

export function undoPose(history: PoseHistory): PoseHistory {
  const previous = history.past.at(-1);
  if (!previous) return history;
  return {
    present: previous,
    past: history.past.slice(0, -1),
    future: [history.present, ...history.future],
  };
}

export function redoPose(history: PoseHistory): PoseHistory {
  const next = history.future[0];
  if (!next) return history;
  return {
    present: next,
    past: [...history.past, history.present],
    future: history.future.slice(1),
  };
}

// 深度画像やカメラの変更後は、以前の補正結果を新しい条件の結果として扱わない。
export function clearRefinementHistory(history: PoseHistory): PoseHistory {
  const clear = (snapshot: PoseSnapshot): PoseSnapshot => ({
    ...snapshot,
    refinement: null,
  });
  return {
    present: clear(history.present),
    past: history.past.map(clear),
    future: history.future.map(clear),
  };
}
