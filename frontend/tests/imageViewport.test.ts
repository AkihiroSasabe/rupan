import assert from "node:assert/strict";
import { test } from "node:test";
import {
  displayToImage,
  fitImageRegion,
  imageRegionFromDrag,
  imageToDisplay,
  isInsideImage,
  panImageFromDrag,
  regionFromTransform,
  zoomImageAtPoint,
} from "../src/features/annotation/imageViewport.ts";

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`);
}

test("全体表示・範囲拡大・編集時の8倍拡大で、同じ特徴点を元画像座標へ戻せる", () => {
  const point = { x: 403.25, y: 298.75 };
  const viewport = { width: 800, height: 600 };
  for (const region of [
    { x: 0, y: 0, width: 1600, height: 1200 },
    { x: 300, y: 200, width: 250, height: 180 },
    { x: point.x - 100, y: point.y - 75, width: 200, height: 150 },
  ]) {
    const transform = fitImageRegion(viewport, region);
    const displayPoint = imageToDisplay(point, transform);
    const recovered = displayToImage(displayPoint, transform);
    near(recovered.x, point.x);
    near(recovered.y, point.y);
  }
});

test("ドラッグで画像を動かし、画像端と動かせない軸では止める", () => {
  const viewport = { width: 800, height: 600 };
  const image = { width: 1600, height: 1200 };
  const initial = { scale: 1, offsetX: -400, offsetY: -300 };
  const moved = panImageFromDrag(viewport, image, initial, { x: 100, y: -50 });
  assert.deepEqual(moved, { scale: 1, offsetX: -300, offsetY: -350 });
  const originalPoint = { x: 600, y: 450 };
  assert.deepEqual(imageToDisplay(originalPoint, moved), { x: 300, y: 100 });
  assert.deepEqual(displayToImage({ x: 300, y: 100 }, moved), originalPoint);
  assert.deepEqual(
    panImageFromDrag(viewport, image, initial, { x: 1000, y: -1000 }),
    {
      scale: 1,
      offsetX: 0,
      offsetY: -600,
    },
  );
  const narrowImage = { width: 400, height: 1200 };
  assert.deepEqual(
    panImageFromDrag(
      viewport,
      narrowImage,
      { scale: 1, offsetX: 200, offsetY: -300 },
      { x: 100, y: 100 },
    ),
    {
      scale: 1,
      offsetX: 200,
      offsetY: -200,
    },
  );
});

test("編集時に画像端の外側が見えていても、ドラッグ開始時に飛ばない", () => {
  const viewport = { width: 800, height: 600 };
  const image = { width: 1600, height: 1200 };
  const initial = { scale: 1, offsetX: 100, offsetY: -700 };
  assert.deepEqual(
    panImageFromDrag(viewport, image, initial, { x: -10, y: 10 }),
    {
      scale: 1,
      offsetX: 90,
      offsetY: -690,
    },
  );
  assert.deepEqual(
    panImageFromDrag(viewport, image, initial, { x: 10, y: -10 }),
    initial,
  );
});

test("ホイール拡大ではポインター下の元画像座標を保ち、端では移動を制限する", () => {
  const viewport = { width: 800, height: 600 };
  const image = { width: 1600, height: 1200 };
  const initial = fitImageRegion(viewport, { x: 0, y: 0, ...image });
  const point = { x: 300, y: 250 };
  const anchor = displayToImage(point, initial);
  const zoomed = zoomImageAtPoint(viewport, image, initial, point, 2);
  const after = displayToImage(point, zoomed);
  near(after.x, anchor.x);
  near(after.y, anchor.y);
  assert.deepEqual(
    fitImageRegion(viewport, regionFromTransform(viewport, zoomed)),
    zoomed,
  );
  const edge = zoomImageAtPoint(
    viewport,
    image,
    zoomed,
    { x: 800, y: 600 },
    0.5,
  );
  near(edge.offsetX, 0);
  near(edge.offsetY, 0);
  near(edge.scale, initial.scale);
  near(
    zoomImageAtPoint(viewport, image, initial, point, 1000).scale,
    initial.scale * 32,
  );
});

test("縦長の選択範囲は変形させず、全体を中央へ収める", () => {
  const transform = fitImageRegion(
    { width: 800, height: 600 },
    { x: 100, y: 200, width: 100, height: 300 },
  );
  assert.deepEqual(imageToDisplay({ x: 100, y: 200 }, transform), {
    x: 300,
    y: 0,
  });
  assert.deepEqual(imageToDisplay({ x: 200, y: 500 }, transform), {
    x: 500,
    y: 600,
  });
});

test("拡大後のクリックは、選択範囲の左上位置を含む元画像座標になる", () => {
  const transform = fitImageRegion(
    { width: 800, height: 600 },
    { x: 300, y: 200, width: 400, height: 300 },
  );
  assert.deepEqual(displayToImage({ x: 250, y: 150 }, transform), {
    x: 425,
    y: 275,
  });
});

test("画面サイズが変わっても、選択範囲と対応点の元画像座標は変わらない", () => {
  const region = { x: 180, y: 250, width: 320, height: 120 };
  for (const viewport of [
    { width: 800, height: 600 },
    { width: 360, height: 270 },
  ]) {
    const transform = fitImageRegion(viewport, region);
    const center = imageToDisplay({ x: 340, y: 310 }, transform);
    near(center.x, viewport.width / 2);
    near(center.y, viewport.height / 2);
    const recovered = displayToImage(center, transform);
    near(recovered.x, 340);
    near(recovered.y, 310);
  }
});

test("右下から左上へのドラッグでも、画像外を切り詰めて範囲を求める", () => {
  const image = { width: 1600, height: 1200 };
  assert.deepEqual(
    imageRegionFromDrag({ x: 1700, y: 1300 }, { x: -10, y: 200 }, image),
    { x: 0, y: 200, width: 1600, height: 1000 },
  );
  assert.deepEqual(
    imageRegionFromDrag({ x: 400, y: 300 }, { x: 400, y: 300 }, image),
    { x: 400, y: 300, width: 0, height: 0 },
  );
});

test("画像端の付近を拡大したとき、余白のクリックを対応点にしない", () => {
  const image = { width: 1600, height: 1200 };
  const transform = fitImageRegion(
    { width: 800, height: 600 },
    { x: -90, y: -65, width: 200, height: 150 },
  );
  assert.equal(
    isInsideImage(displayToImage({ x: 0, y: 0 }, transform), image),
    false,
  );
  assert.equal(
    isInsideImage(displayToImage({ x: 400, y: 300 }, transform), image),
    true,
  );
});
