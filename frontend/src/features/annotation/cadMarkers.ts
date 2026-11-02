import type { CadPointOption, LinkedCorrespondence, Point3 } from "./types.ts";

export type CadMarker = {
  cadPointId: string;
  objectPoint: Point3;
  label: string;
  kind: "shared" | "correspondence" | "editing";
};

export function cadViewerMarkers(
  cadPoints: CadPointOption[],
  correspondences: LinkedCorrespondence[],
  editing: LinkedCorrespondence | null,
): CadMarker[] {
  const usedIds = new Set(correspondences.map((item) => item.cadPointId));
  return [
    ...correspondences.map((item, index): CadMarker => ({
      cadPointId: item.cadPointId,
      objectPoint:
        editing?.id === item.id ? editing.objectPoint : item.objectPoint,
      label: String(index),
      kind: editing?.id === item.id ? "editing" : "correspondence",
    })),
    // 座標の一致ではなく共有点のIDで判定し、使用中の点に黄色を重ねない。
    ...cadPoints
      .filter((point) => !usedIds.has(point.id))
      .map((point): CadMarker => ({
        cadPointId: point.id,
        objectPoint: point.objectPoint,
        label: point.label,
        kind: "shared",
      })),
  ];
}
