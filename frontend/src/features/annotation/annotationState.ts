import { createPoseHistory, type PoseHistory } from "./poseHistory.ts";
import type {
  CadPoint,
  CadPointOption,
  CorrespondenceReference,
  LinkedCorrespondence,
  Point2,
  Point3,
} from "./types.ts";

export type AnnotationInstance = {
  id: string;
  number: number;
  cadModelUrl: string;
  cadFileName: string;
  correspondences: CorrespondenceReference[];
  poseHistory: PoseHistory;
  depthRefinementError: string | null;
  isDepthRefining: boolean;
  pnpError: string | null;
  isSolving: boolean;
};

export type AnnotationState = {
  instances: AnnotationInstance[];
  cadPoints: CadPoint[];
};

export type CadPointSelection =
  | { kind: "new"; id: string; objectPoint: Point3 }
  | { kind: "existing"; id: string };

export function createAnnotationInstance(
  id: string,
  number: number,
  cadModelUrl = "/models/sample.glb",
  cadFileName = "sample.glb",
): AnnotationInstance {
  return {
    id,
    number,
    cadModelUrl,
    cadFileName,
    correspondences: [],
    poseHistory: createPoseHistory(),
    depthRefinementError: null,
    isDepthRefining: false,
    pnpError: null,
    isSolving: false,
  };
}

export function cadPointLabel(index: number): string {
  let label = "";
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) {
    label = String.fromCharCode(65 + ((value - 1) % 26)) + label;
  }
  return label;
}

export function pointsEqual(a: Point3, b: Point3): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

export function cadPointsForModel(
  state: AnnotationState,
  cadModelUrl: string,
): CadPointOption[] {
  return state.cadPoints
    .filter((point) => point.cadModelUrl === cadModelUrl)
    .map((point, index) => ({
      ...point,
      label: cadPointLabel(index),
      instanceCount: state.instances.filter(
        (instance) =>
          instance.cadModelUrl === cadModelUrl &&
          instance.correspondences.some((item) => item.cadPointId === point.id),
      ).length,
    }));
}

export function resolveCorrespondences(
  instance: AnnotationInstance | null,
  cadPoints: CadPoint[],
): LinkedCorrespondence[] {
  if (!instance) return [];
  const pointsById = new Map(cadPoints.map((point) => [point.id, point]));
  return instance.correspondences.map((reference) => {
    const point = pointsById.get(reference.cadPointId);
    if (!point || point.cadModelUrl !== instance.cadModelUrl) {
      throw new Error("CAD point reference is invalid.");
    }
    return { ...reference, objectPoint: point.objectPoint };
  });
}

export function replaceInstances(
  state: AnnotationState,
  instances: AnnotationInstance[],
): AnnotationState {
  // 対応点・インスタンス・CADの削除や画像の切り替えで、未使用になった点を同時に除去する。
  const usedIds = new Set(
    instances.flatMap((instance) =>
      instance.correspondences.map((item) => item.cadPointId),
    ),
  );
  const cadPoints = state.cadPoints.filter((point) => usedIds.has(point.id));
  return {
    instances,
    cadPoints:
      cadPoints.length === state.cadPoints.length ? state.cadPoints : cadPoints,
  };
}

function stopPoseCalculation(instance: AnnotationInstance): AnnotationInstance {
  // 入力条件が変わっても、現在の姿勢・PnP基準・Undo/Redo履歴はそのまま残す。
  return {
    ...instance,
    isSolving: false,
    pnpError: null,
    isDepthRefining: false,
    depthRefinementError: null,
  };
}

export function addCorrespondenceToState(
  state: AnnotationState,
  instanceId: string,
  id: number,
  imagePoint: Point2,
  selection: CadPointSelection,
): AnnotationState {
  const instance = state.instances.find((item) => item.id === instanceId);
  if (!instance) return state;
  if (
    instance.correspondences.some((item) => item.cadPointId === selection.id)
  ) {
    return state;
  }

  let cadPoints = state.cadPoints;
  if (selection.kind === "existing") {
    if (
      !cadPoints.some(
        (point) =>
          point.id === selection.id &&
          point.cadModelUrl === instance.cadModelUrl,
      )
    )
      return state;
  } else {
    if (cadPoints.some((point) => point.id === selection.id)) return state;
    cadPoints = [
      ...cadPoints,
      {
        id: selection.id,
        cadModelUrl: instance.cadModelUrl,
        objectPoint: selection.objectPoint,
      },
    ];
  }

  return {
    cadPoints,
    instances: state.instances.map((item) =>
      item.id === instanceId
        ? {
            ...stopPoseCalculation(item),
            correspondences: [
              ...item.correspondences,
              {
                id,
                imagePoint,
                cadPointId: selection.id,
              },
            ],
          }
        : item,
    ),
  };
}

export function removeCorrespondenceFromState(
  state: AnnotationState,
  instanceId: string,
  id: number,
): AnnotationState {
  return replaceInstances(
    state,
    state.instances.map((instance) =>
      instance.id === instanceId
        ? {
            ...stopPoseCalculation(instance),
            correspondences: instance.correspondences.filter(
              (item) => item.id !== id,
            ),
          }
        : instance,
    ),
  );
}

export function correspondenceEditTargets(
  state: AnnotationState,
  instanceId: string,
  updated: LinkedCorrespondence,
): string[] {
  const reference = state.instances
    .find((item) => item.id === instanceId)
    ?.correspondences.find((item) => item.id === updated.id);
  if (!reference || reference.cadPointId !== updated.cadPointId) return [];
  const point = state.cadPoints.find(
    (item) => item.id === reference.cadPointId,
  );
  if (!point) return [];
  if (pointsEqual(point.objectPoint, updated.objectPoint)) return [instanceId];
  return state.instances
    .filter((instance) =>
      instance.correspondences.some((item) => item.cadPointId === point.id),
    )
    .map((instance) => instance.id);
}

export function updateCorrespondenceInState(
  state: AnnotationState,
  instanceId: string,
  updated: LinkedCorrespondence,
): AnnotationState {
  const targets = new Set(
    correspondenceEditTargets(state, instanceId, updated),
  );
  if (targets.size === 0) return state;
  return {
    cadPoints: state.cadPoints.map((point) =>
      point.id === updated.cadPointId &&
      !pointsEqual(point.objectPoint, updated.objectPoint)
        ? { ...point, objectPoint: updated.objectPoint }
        : point,
    ),
    instances: state.instances.map((instance) => {
      if (!targets.has(instance.id)) return instance;
      return {
        ...stopPoseCalculation(instance),
        correspondences:
          instance.id === instanceId
            ? instance.correspondences.map((item) =>
                item.id === updated.id
                  ? { ...item, imagePoint: updated.imagePoint }
                  : item,
              )
            : instance.correspondences,
      };
    }),
  };
}
