import {
  createAnnotationInstance,
  type AnnotationState,
} from "./annotationState.ts";
import type { CameraCalibration } from "./cameraCalibration.ts";

export type ImageFileSource = { name: string } & (
  { file: File; url?: never } | { url: string; file?: never }
);

export type ImagePair = {
  id: string;
  rgb: ImageFileSource;
  depth: ImageFileSource;
};

export type ImageEditorState = {
  annotation: AnnotationState;
  cameraCalibration: CameraCalibration;
  depthScaleMm: number;
  activeInstanceId: string | null;
  previousActiveInstanceId: string | null;
  showAllPoses: boolean;
  nextInstanceNumber: number;
};

export const SAMPLE_IMAGE_PAIR: ImagePair = {
  id: "sample-image",
  rgb: { name: "000350.png", url: "/bop/itodd/val/000001/gray_png/000350.png" },
  depth: {
    name: "000350.png",
    url: "/bop/itodd/val/000001/depth_png_0p1mm/000350.png",
  },
};

// 数値順や端末の言語設定には依存せず、ファイル名の辞書順で比較する。
export function compareFilenames(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sortImageFiles(files: readonly File[]): File[] {
  return [...files].sort((a, b) => compareFilenames(a.name, b.name));
}

function fileIdentity(file: File): string {
  return JSON.stringify([
    file.name,
    file.size,
    file.lastModified,
    file.webkitRelativePath ?? "",
  ]);
}

export function imageImportError(
  rgb: readonly File[],
  depth: readonly File[],
  existing: readonly ImagePair[],
): string | null {
  if (!rgb.length || !depth.length)
    return "Select RGB images and depth maps or point clouds.";
  if (rgb.length !== depth.length)
    return "Select the same number of RGB images and depth maps or point clouds.";
  if (rgb.some((file) => !/\.(png|jpe?g|webp|bmp)$/i.test(file.name))) {
    return "RGB images must be PNG, JPEG, WebP, or BMP files.";
  }
  if (depth.some((file) => !/\.(png|tiff?|ply|pcd)$/i.test(file.name)))
    return "Select PNG/TIFF depth maps or PLY/PCD point clouds.";
  if (
    [rgb, depth].some(
      (files) => new Set(files.map((file) => file.name)).size !== files.length,
    )
  ) {
    return "Filenames must be unique within each selected group.";
  }
  if (
    rgb.some((file) => existing.some((pair) => pair.rgb.name === file.name)) ||
    depth.some((file) => existing.some((pair) => pair.depth.name === file.name))
  ) {
    return "Filenames must be unique among existing images and among existing depth maps or point clouds.";
  }
  const usedRgb = new Set(
    existing.flatMap((pair) =>
      pair.rgb.file ? [fileIdentity(pair.rgb.file)] : [],
    ),
  );
  const usedDepth = new Set(
    existing.flatMap((pair) =>
      pair.depth.file ? [fileIdentity(pair.depth.file)] : [],
    ),
  );
  if (
    rgb.some((file) => usedRgb.has(fileIdentity(file))) ||
    depth.some((file) => usedDepth.has(fileIdentity(file)))
  ) {
    return "Some selected files have already been added. Select only new files.";
  }
  return null;
}

export function pairImageFiles(
  rgb: readonly File[],
  depth: readonly File[],
  existing: readonly ImagePair[],
  createId: () => string,
): ImagePair[] {
  const error = imageImportError(rgb, depth, existing);
  if (error) throw new Error(error);
  const sortedDepth = sortImageFiles(depth);
  return sortImageFiles(rgb).map((file, index) => ({
    id: createId(),
    rgb: { name: file.name, file },
    depth: { name: sortedDepth[index].name, file: sortedDepth[index] },
  }));
}

export function updateImageCollection(
  images: readonly ImagePair[],
  activeId: string | null,
  removedIds: readonly string[],
  added: readonly ImagePair[],
): { images: ImagePair[]; activeId: string | null } {
  const removed = new Set(removedIds);
  const remaining = images.filter((image) => !removed.has(image.id));
  const activeIndex = images.findIndex((image) => image.id === activeId);
  // 選択中のペアを消す場合は、元の一覧の次、前、新規追加の順で移動する。
  const next =
    remaining.find((image) => image.id === activeId) ??
    images.slice(activeIndex + 1).find((image) => !removed.has(image.id)) ??
    images
      .slice(0, Math.max(0, activeIndex))
      .reverse()
      .find((image) => !removed.has(image.id)) ??
    added[0];
  return {
    images: [...remaining, ...added].sort((a, b) =>
      compareFilenames(a.rgb.name, b.rgb.name),
    ),
    activeId: next?.id ?? null,
  };
}

export function createImageEditor(
  instanceId: string,
  cameraCalibration: CameraCalibration,
  depthScaleMm: number,
  cadModelUrl?: string,
  cadFileName?: string,
): ImageEditorState {
  return {
    annotation: {
      instances: [
        createAnnotationInstance(instanceId, 0, cadModelUrl, cadFileName),
      ],
      cadPoints: [],
    },
    cameraCalibration,
    depthScaleMm,
    activeInstanceId: instanceId,
    previousActiveInstanceId: instanceId,
    showAllPoses: false,
    nextInstanceNumber: 1,
  };
}

// 画素や点群は保存せず、注釈と履歴だけを残す。中断した計算は再開しない。
export function pauseImageEditor(editor: ImageEditorState): ImageEditorState {
  return {
    ...editor,
    annotation: {
      ...editor.annotation,
      instances: editor.annotation.instances.map((instance) => ({
        ...instance,
        isSolving: false,
        isDepthRefining: false,
      })),
    },
  };
}
