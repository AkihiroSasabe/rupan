import type { Point2 } from "./types.ts";

export type ImageSize = { width: number; height: number };
export type ImageRegion = Point2 & ImageSize;
export type ImageTransform = {
  scale: number;
  offsetX: number;
  offsetY: number;
};

// 元画像の指定範囲を、縦横比を保ったまま表示領域の中央へ収める。
export function fitImageRegion(
  viewport: ImageSize,
  region: ImageRegion,
): ImageTransform {
  const scale = Math.min(
    viewport.width / region.width,
    viewport.height / region.height,
  );
  return {
    scale,
    offsetX: (viewport.width - region.width * scale) / 2 - region.x * scale,
    offsetY: (viewport.height - region.height * scale) / 2 - region.y * scale,
  };
}

export function imageToDisplay(
  point: Point2,
  transform: ImageTransform,
): Point2 {
  return {
    x: point.x * transform.scale + transform.offsetX,
    y: point.y * transform.scale + transform.offsetY,
  };
}

// 対応点として保存する値は、拡大前の元画像座標に統一する。
export function displayToImage(
  point: Point2,
  transform: ImageTransform,
): Point2 {
  return {
    x: (point.x - transform.offsetX) / transform.scale,
    y: (point.y - transform.offsetY) / transform.scale,
  };
}

// 表示領域全体に対応する元画像上の範囲を求める。
export function regionFromTransform(
  viewport: ImageSize,
  transform: ImageTransform,
): ImageRegion {
  return {
    x: -transform.offsetX / transform.scale,
    y: -transform.offsetY / transform.scale,
    width: viewport.width / transform.scale,
    height: viewport.height / transform.scale,
  };
}

// 画像が表示領域より大きい軸は端で止め、小さい軸は中央に置く。
export function clampImageOffset(
  offset: number,
  viewport: number,
  image: number,
) {
  return image <= viewport
    ? (viewport - image) / 2
    : Math.max(viewport - image, Math.min(0, offset));
}

// 画像端で移動を止めつつ、編集開始時の余白からは滑らかに戻せるようにする。
function panOffset(
  start: number,
  delta: number,
  viewport: number,
  image: number,
) {
  if (image <= viewport + 0.5) return start;
  const minimum = Math.min(viewport - image, start);
  const maximum = Math.max(0, start);
  return Math.max(minimum, Math.min(maximum, start + delta));
}

export function panImageFromDrag(
  viewport: ImageSize,
  image: ImageSize,
  transform: ImageTransform,
  delta: Point2,
): ImageTransform {
  return {
    ...transform,
    offsetX: panOffset(
      transform.offsetX,
      delta.x,
      viewport.width,
      image.width * transform.scale,
    ),
    offsetY: panOffset(
      transform.offsetY,
      delta.y,
      viewport.height,
      image.height * transform.scale,
    ),
  };
}

export function zoomImageAtPoint(
  viewport: ImageSize,
  image: ImageSize,
  transform: ImageTransform,
  point: Point2,
  factor: number,
): ImageTransform {
  const minScale = Math.min(
    viewport.width / image.width,
    viewport.height / image.height,
  );
  const scale = Math.max(
    minScale,
    Math.min(minScale * 32, transform.scale * factor),
  );
  const anchor = displayToImage(point, transform);
  return {
    scale,
    offsetX: clampImageOffset(
      point.x - anchor.x * scale,
      viewport.width,
      image.width * scale,
    ),
    offsetY: clampImageOffset(
      point.y - anchor.y * scale,
      viewport.height,
      image.height * scale,
    ),
  };
}

export function isInsideImage(point: Point2, image: ImageSize): boolean {
  return (
    point.x >= 0 &&
    point.x <= image.width &&
    point.y >= 0 &&
    point.y <= image.height
  );
}

// 逆方向のドラッグも受け付け、画像の外側にはみ出した部分を除く。
export function imageRegionFromDrag(
  start: Point2,
  end: Point2,
  image: ImageSize,
): ImageRegion {
  const left = Math.max(0, Math.min(image.width, Math.min(start.x, end.x)));
  const top = Math.max(0, Math.min(image.height, Math.min(start.y, end.y)));
  const right = Math.max(0, Math.min(image.width, Math.max(start.x, end.x)));
  const bottom = Math.max(0, Math.min(image.height, Math.max(start.y, end.y)));
  return { x: left, y: top, width: right - left, height: bottom - top };
}
