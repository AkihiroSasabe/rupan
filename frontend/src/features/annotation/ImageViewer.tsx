import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { MouseEvent, PointerEvent } from "react";
import CadOverlay from "./CadOverlay";
import ViewerFileHeader from "./ViewerFileHeader";
import type { ImagePair } from "./imageCollection";
import {
  displayToImage,
  fitImageRegion,
  imageRegionFromDrag,
  imageToDisplay,
  isInsideImage,
  panImageFromDrag,
  regionFromTransform,
  zoomImageAtPoint,
} from "./imageViewport";
import type { ImageRegion, ImageTransform } from "./imageViewport";
// useState: 値を保存し、値が変わったら画面を更新する仕組み
// useEffect: 外部リソースの後始末などを、状態変化に合わせて実行する仕組み
// ChangeEvent: TypeScript 用の「ファイル入力欄の値が変わったイベント」という型情報

type ImageInfo = {
  width: number;
  height: number;
};

type DisplaySize = {
  width: number;
  height: number;
};

type ImagePointInputValues = Record<keyof Point2, string>;

function pointToInputValues(point: Point2 | null): ImagePointInputValues {
  return {
    x: point?.x.toFixed(1) ?? "",
    y: point?.y.toFixed(1) ?? "",
  };
}

import type {
  AxisDisplayMode,
  Camera,
  Correspondence,
  Point2,
  PoseDisplayInstance,
} from "./types";
type ImageViewerProps = {
  point: Point2 | null;
  correspondences: Correspondence[];
  editingCorrespondence: Correspondence | null;
  editingImageOrigin: Point2 | null;
  camera: Camera | null;
  poseInstances: PoseDisplayInstance[];
  showAllPoses: boolean;
  isPointSelectionEnabled: boolean;
  onPointChange: (point: Point2) => void; // Point2を1個渡すと何か処理してくれる関数
  images: ImagePair[];
  activeImage: ImagePair | null;
  onSelectImage: (id: string) => void;
  onOpen: () => void;
  onImageSizeChange: (size: ImageInfo | null) => void;
};

function ImageViewer({
  point,
  correspondences,
  editingCorrespondence,
  editingImageOrigin,
  camera,
  poseInstances,
  showAllPoses,
  isPointSelectionEnabled,
  onPointChange,
  images,
  activeImage,
  onSelectImage,
  onOpen,
  onImageSizeChange,
}: ImageViewerProps) {
  // imageUrl: ブラウザが画像を表示するための一時 URL
  // fileName: 選択したファイル名
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const fileName = activeImage?.rgb.name ?? null;
  const activeIndex = images.findIndex((image) => image.id === activeImage?.id);
  const [imageError, setImageError] = useState<string | null>(null);
  const [imageInfo, setImageInfo] = useState<ImageInfo | null>(null);
  const [imageDisplaySize, setImageDisplaySize] = useState<DisplaySize | null>(
    null,
  );
  const [overlayOpacity, setOverlayOpacity] = useState(0.5);
  const [gamma, setGamma] = useState(1);
  const gammaFilterId = `image-gamma-${useId().replace(/:/g, "")}`;
  const [axisDisplayMode, setAxisDisplayMode] =
    useState<AxisDisplayMode>("mesh");
  // 数値入力の途中で空欄や小数点だけになっても編集を続けられるよう、文字列で保持する。
  const [pointInputValues, setPointInputValues] =
    useState<ImagePointInputValues>(() => pointToInputValues(point));
  const activePointInputAxisRef = useRef<keyof Point2 | null>(null);
  const imageStageRef = useRef<HTMLDivElement | null>(null);
  const imageContainerRef = useRef<HTMLDivElement | null>(null);
  const horizontalScrollRef = useRef<HTMLDivElement | null>(null);
  const verticalScrollRef = useRef<HTMLDivElement | null>(null);
  const [zoomRegion, setZoomRegion] = useState<ImageRegion | null>(null);
  const [isSelectingRegion, setIsSelectingRegion] = useState(false);
  const [selectionRegion, setSelectionRegion] = useState<ImageRegion | null>(
    null,
  );
  const regionDragRef = useRef<{
    pointerId: number;
    start: Point2;
  } | null>(null);
  const panDragRef = useRef<{
    pointerId: number;
    start: Point2;
    transform: ImageTransform;
  } | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const suppressPointClickRef = useRef(false);
  const editingId = editingCorrespondence?.id ?? null;
  const [editingViewOverride, setEditingViewOverride] = useState<{
    editingId: number;
    region: ImageRegion | null;
  } | null>(null);
  const hasVisiblePose = poseInstances.length > 0;

  // 編集中の表示だけを一時的に切り替え、編集が終わったら元の表示範囲へ戻す。
  const activeRegion =
    editingImageOrigin && imageInfo && editingId !== null
      ? editingViewOverride?.editingId === editingId
        ? editingViewOverride.region
        : {
            x: editingImageOrigin.x - imageInfo.width / 16,
            y: editingImageOrigin.y - imageInfo.height / 16,
            width: imageInfo.width / 8,
            height: imageInfo.height / 8,
          }
      : zoomRegion;
  const imageTransform =
    imageInfo &&
    imageDisplaySize &&
    imageDisplaySize.width > 0 &&
    imageDisplaySize.height > 0
      ? fitImageRegion(
          imageDisplaySize,
          activeRegion ?? { x: 0, y: 0, ...imageInfo },
        )
      : null;
  const stageZoom =
    imageTransform && imageInfo && imageDisplaySize
      ? imageTransform.scale / (imageDisplaySize.width / imageInfo.width)
      : 1;
  const selectionPosition =
    selectionRegion && imageTransform
      ? imageToDisplay(selectionRegion, imageTransform)
      : null;

  function cancelRegionSelection() {
    regionDragRef.current = null;
    setSelectionRegion(null);
    setIsSelectingRegion(false);
  }

  function cancelPan() {
    const drag = panDragRef.current;
    panDragRef.current = null;
    setIsPanning(false);
    const container = imageContainerRef.current;
    if (drag && container?.hasPointerCapture(drag.pointerId)) {
      container.releasePointerCapture(drag.pointerId);
    }
  }

  useEffect(() => {
    setEditingViewOverride(null);
    cancelRegionSelection();
    cancelPan();
  }, [editingId]);

  useEffect(() => {
    if (!isSelectingRegion) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        cancelRegionSelection();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isSelectingRegion]);

  function changeView(region: ImageRegion | null) {
    if (editingImageOrigin && editingId !== null) {
      setEditingViewOverride({ editingId, region });
    } else {
      setZoomRegion(region);
    }
  }

  // スクロールバーの位置を表示中の画像に合わせる。
  useLayoutEffect(() => {
    if (!imageTransform) return;
    const horizontal = horizontalScrollRef.current;
    const vertical = verticalScrollRef.current;
    if (horizontal)
      horizontal.scrollLeft = Math.max(0, -imageTransform.offsetX);
    if (vertical) vertical.scrollTop = Math.max(0, -imageTransform.offsetY);
  });

  useEffect(() => {
    const container = imageContainerRef.current;
    if (!container || !imageTransform || !imageInfo || !imageDisplaySize)
      return;
    function handleWheel(event: WheelEvent) {
      // トラックパッドのピンチは Ctrl 付きのホイール操作として届く場合がある。
      event.preventDefault();
      if (isSelectingRegion || panDragRef.current || event.deltaY === 0) return;
      const rect = container!.getBoundingClientRect();
      const unit =
        event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      const delta = Math.max(-300, Math.min(300, event.deltaY * unit));
      const next = zoomImageAtPoint(
        imageDisplaySize!,
        imageInfo!,
        imageTransform!,
        { x: event.clientX - rect.left, y: event.clientY - rect.top },
        Math.exp(-delta * 0.002),
      );
      const fitScale = Math.min(
        imageDisplaySize!.width / imageInfo!.width,
        imageDisplaySize!.height / imageInfo!.height,
      );
      changeView(
        next.scale <= fitScale * (1 + 1e-10)
          ? null
          : regionFromTransform(imageDisplaySize!, next),
      );
    }
    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => container.removeEventListener("wheel", handleWheel);
  });

  function handleScroll() {
    if (!imageTransform || !imageDisplaySize) return;
    const horizontal = horizontalScrollRef.current;
    const vertical = verticalScrollRef.current;
    if (!horizontal || !vertical) return;
    // 画面との同期で発生したスクロールイベントは再処理しない。
    const expectedX = Math.max(
      0,
      Math.min(
        horizontal.scrollWidth - horizontal.clientWidth,
        -imageTransform.offsetX,
      ),
    );
    const expectedY = Math.max(
      0,
      Math.min(
        vertical.scrollHeight - vertical.clientHeight,
        -imageTransform.offsetY,
      ),
    );
    const movedX = Math.abs(horizontal.scrollLeft - expectedX) >= 1;
    const movedY = Math.abs(vertical.scrollTop - expectedY) >= 1;
    if (!movedX && !movedY) return;
    changeView(
      regionFromTransform(imageDisplaySize, {
        ...imageTransform,
        offsetX: movedX ? -horizontal.scrollLeft : imageTransform.offsetX,
        offsetY: movedY ? -vertical.scrollTop : imageTransform.offsetY,
      }),
    );
  }

  function handleZoomButton() {
    if (isSelectingRegion) {
      cancelRegionSelection();
    } else if (activeRegion) {
      changeView(null);
    } else {
      setIsSelectingRegion(true);
    }
  }

  function pointerToImage(
    event: { clientX: number; clientY: number },
    clamp = false,
  ) {
    const container = imageContainerRef.current;
    if (!container || !imageTransform) return null;
    const rect = container.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    return displayToImage(
      {
        x: clamp ? Math.max(0, Math.min(rect.width, x)) : x,
        y: clamp ? Math.max(0, Math.min(rect.height, y)) : y,
      },
      imageTransform,
    );
  }

  function handleRegionPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary) return;
    if (event.button === 2) {
      if (
        isSelectingRegion ||
        !imageTransform ||
        !imageInfo ||
        !imageDisplaySize
      )
        return;
      if (
        imageInfo.width * imageTransform.scale <=
          imageDisplaySize.width + 0.5 &&
        imageInfo.height * imageTransform.scale <= imageDisplaySize.height + 0.5
      )
        return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      panDragRef.current = {
        pointerId: event.pointerId,
        start: { x: event.clientX, y: event.clientY },
        transform: imageTransform,
      };
      setIsPanning(true);
      return;
    }
    if (event.button !== 0) return;
    suppressPointClickRef.current = isSelectingRegion;
    if (!isSelectingRegion || !imageInfo) return;
    const start = pointerToImage(event);
    if (!start || !isInsideImage(start, imageInfo)) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    regionDragRef.current = { pointerId: event.pointerId, start };
    setSelectionRegion({ ...start, width: 0, height: 0 });
  }

  function handleRegionPointerMove(event: PointerEvent<HTMLDivElement>) {
    const pan = panDragRef.current;
    if (
      pan &&
      pan.pointerId === event.pointerId &&
      imageInfo &&
      imageDisplaySize
    ) {
      const next = panImageFromDrag(
        imageDisplaySize,
        imageInfo,
        pan.transform,
        {
          x: event.clientX - pan.start.x,
          y: event.clientY - pan.start.y,
        },
      );
      changeView(regionFromTransform(imageDisplaySize, next));
      return;
    }
    const drag = regionDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !imageInfo) return;
    const end = pointerToImage(event, true);
    if (end)
      setSelectionRegion(imageRegionFromDrag(drag.start, end, imageInfo));
  }

  function handleRegionPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (panDragRef.current?.pointerId === event.pointerId) {
      cancelPan();
      return;
    }
    const drag = regionDragRef.current;
    if (
      !drag ||
      drag.pointerId !== event.pointerId ||
      !imageInfo ||
      !imageTransform
    )
      return;
    const end = pointerToImage(event, true);
    regionDragRef.current = null;
    setSelectionRegion(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (!end) return;
    const region = imageRegionFromDrag(drag.start, end, imageInfo);
    // クリックやごく短いドラッグによる、意図しない過大な拡大を防ぐ。
    if (
      region.width * imageTransform.scale < 6 ||
      region.height * imageTransform.scale < 6
    )
      return;
    changeView(region);
    setIsSelectingRegion(false);
  }

  function handleRegionPointerCancel(event: PointerEvent<HTMLDivElement>) {
    if (panDragRef.current?.pointerId === event.pointerId) {
      cancelPan();
      return;
    }
    if (regionDragRef.current?.pointerId !== event.pointerId) return;
    regionDragRef.current = null;
    setSelectionRegion(null);
  }

  useEffect(() => {
    const nextValues = pointToInputValues(point);
    setPointInputValues((current) => {
      const activeAxis = activePointInputAxisRef.current;
      return activeAxis
        ? { ...nextValues, [activeAxis]: current[activeAxis] }
        : nextValues;
    });
  }, [point]);

  function handlePointInputChange(axis: keyof Point2, value: string) {
    setPointInputValues((current) => ({ ...current, [axis]: value }));
    if (!point) {
      return;
    }

    const inputValue = value.trim();
    const coordinate = Number(inputValue);
    if (inputValue === "" || !Number.isFinite(coordinate)) {
      return;
    }

    onPointChange({ ...point, [axis]: coordinate });
  }

  function finishPointInput(axis: keyof Point2) {
    activePointInputAxisRef.current = null;
    if (!point) {
      return;
    }

    setPointInputValues((current) => ({
      ...current,
      [axis]: point[axis].toFixed(1),
    }));
  }

  useEffect(() => {
    // 選択中の画像だけに一時URLを作り、切り替え時に解放する。
    if (!activeImage) return;
    const source = activeImage.rgb;
    const url = source.file ? URL.createObjectURL(source.file) : source.url;
    setImageUrl(url);
    return () => {
      if (source.file) URL.revokeObjectURL(url);
    };
  }, [activeImage]);

  useEffect(() => {
    const imageStage = imageStageRef.current;
    if (!imageStage) {
      return;
    }

    const resizeObserver = new ResizeObserver(([entry]) => {
      setImageDisplaySize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      });
    });

    resizeObserver.observe(imageStage);
    return () => {
      resizeObserver.disconnect();
    };
  }, [imageUrl]);

  function handleImageClick(event: MouseEvent<HTMLDivElement>) {
    // 範囲選択を終えた直後に発生するクリックを、対応点の指定に使わない。
    if (isSelectingRegion || suppressPointClickRef.current) {
      suppressPointClickRef.current = false;
      return;
    }
    if (!isPointSelectionEnabled || !imageInfo || event.button !== 0) return;
    const selectedPoint = pointerToImage(event);
    if (selectedPoint && isInsideImage(selectedPoint, imageInfo)) {
      onPointChange(selectedPoint);
    }
  }

  // 画面構造 (JSX) を返す。JSX は HTML によく似た記法。
  return (
    <section className="viewer-panel">
      <div className="viewer-header">
        <ViewerFileHeader
          title="Image"
          fileName={null}
          openLabel="Open images"
          onOpen={onOpen}
        >
          <div className="image-navigation">
            <button
              type="button"
              aria-label="Previous image"
              disabled={activeIndex <= 0}
              onClick={() => onSelectImage(images[activeIndex - 1].id)}
            >
              ‹
            </button>
            <select
              aria-label="Annotation image"
              title={fileName ?? undefined}
              value={activeImage?.id ?? ""}
              disabled={!activeImage}
              onChange={(event) => onSelectImage(event.target.value)}
            >
              {!activeImage && <option value="">No images</option>}
              {images.map((image) => (
                <option key={image.id} value={image.id}>
                  {image.rgb.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label="Next image"
              disabled={!activeImage || activeIndex >= images.length - 1}
              onClick={() => onSelectImage(images[activeIndex + 1].id)}
            >
              ›
            </button>
            <span
              className="image-navigation-count"
              aria-label="Image position"
            >
              {activeIndex + 1}/{images.length}
            </span>
          </div>
        </ViewerFileHeader>

        {(imageInfo || point || hasVisiblePose) && (
          <div className="viewer-details-row">
            {imageInfo && (
              <span className="image-info">
                width: {imageInfo.width}, height: {imageInfo.height}
              </span>
            )}
            {imageInfo && (
              <button
                type="button"
                className="image-zoom-button"
                disabled={!imageTransform}
                aria-pressed={isSelectingRegion}
                onClick={handleZoomButton}
              >
                {isSelectingRegion
                  ? "Cancel zoom"
                  : activeRegion
                    ? "Fit image"
                    : "Zoom to region"}
              </button>
            )}
            {imageInfo && (
              <div className="image-gamma-control">
                <label>
                  Gamma
                  <input
                    type="range"
                    min="0.2"
                    max="3"
                    step="0.05"
                    value={gamma}
                    onChange={(event) => setGamma(Number(event.target.value))}
                  />
                  <span>{gamma.toFixed(2)}</span>
                </label>
                <button
                  type="button"
                  onClick={() => setGamma(1)}
                  disabled={gamma === 1}
                  aria-label="Reset gamma"
                >
                  Reset
                </button>
              </div>
            )}
            {isSelectingRegion && (
              <span className="image-zoom-hint" role="status">
                Drag to select a region. Press Esc to cancel.
              </span>
            )}
            {point && (
              <span className="image-point-info selected-point-control">
                selected: (
                {(["x", "y"] as const).map((axis, index) => (
                  <span key={axis}>
                    {index > 0 && ", "}
                    <input
                      className="viewer-coordinate-input"
                      type="number"
                      step="0.1"
                      aria-label={`Selected point ${axis.toUpperCase()}`}
                      value={pointInputValues[axis]}
                      onFocus={() => {
                        activePointInputAxisRef.current = axis;
                      }}
                      onChange={(event) =>
                        handlePointInputChange(axis, event.target.value)
                      }
                      onBlur={() => finishPointInput(axis)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.currentTarget.blur();
                        }
                      }}
                    />
                  </span>
                ))}
                )
              </span>
            )}
            {hasVisiblePose && (
              <>
                <label className="overlay-opacity">
                  Overlay
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={overlayOpacity}
                    onChange={(event) => {
                      setOverlayOpacity(Number(event.target.value));
                    }}
                  />
                  {overlayOpacity.toFixed(2)}
                </label>
                <label className="axis-display-control">
                  Axes
                  <select
                    value={axisDisplayMode}
                    onChange={(event) =>
                      setAxisDisplayMode(event.target.value as AxisDisplayMode)
                    }
                  >
                    <option value="mesh">Arrows</option>
                    <option value="lines">Lines</option>
                    <option value="hidden">Hidden</option>
                  </select>
                </label>
              </>
            )}
          </div>
        )}
      </div>

      <div className="viewer-content">
        <svg className="image-gamma-filter" aria-hidden="true">
          <filter id={gammaFilterId} colorInterpolationFilters="sRGB">
            <feComponentTransfer>
              <feFuncR type="gamma" amplitude="1" exponent={gamma} offset="0" />
              <feFuncG type="gamma" amplitude="1" exponent={gamma} offset="0" />
              <feFuncB type="gamma" amplitude="1" exponent={gamma} offset="0" />
            </feComponentTransfer>
          </filter>
        </svg>
        {imageError ? (
          <p role="alert">{imageError}</p>
        ) : imageUrl ? (
          <div className="image-viewport">
            <div
              ref={imageContainerRef}
              className={`image-container${isSelectingRegion ? " is-selecting-region" : ""}${isPanning ? " is-panning" : ""}`}
              onPointerDown={handleRegionPointerDown}
              onPointerMove={handleRegionPointerMove}
              onPointerUp={handleRegionPointerUp}
              onPointerCancel={handleRegionPointerCancel}
              onLostPointerCapture={handleRegionPointerCancel}
              onClick={handleImageClick}
              onContextMenu={(event) => event.preventDefault()}
            >
              <div
                ref={imageStageRef}
                className="image-stage"
                style={
                  imageTransform
                    ? {
                        transform: `translate(${imageTransform.offsetX}px, ${imageTransform.offsetY}px) scale(${stageZoom})`,
                        transformOrigin: "0 0",
                      }
                    : undefined
                }
              >
                <img
                  className={`image-viewer-image${
                    isPointSelectionEnabled ? "" : " is-selection-disabled"
                  }`}
                  src={imageUrl}
                  style={{
                    filter: gamma === 1 ? undefined : `url(#${gammaFilterId})`,
                  }}
                  alt={fileName ?? "Selected image"}
                  draggable={false}
                  onError={() => {
                    setImageInfo(null);
                    onImageSizeChange(null);
                    setImageError("Failed to load the selected RGB image.");
                  }}
                  onLoad={(event) => {
                    const image = event.currentTarget;

                    const size = {
                      width: image.naturalWidth,
                      height: image.naturalHeight,
                    };
                    setImageInfo(size);
                    onImageSizeChange(size);
                  }}
                />

                {camera && poseInstances.length > 0 && imageInfo && (
                  <CadOverlay
                    camera={camera}
                    instances={poseInstances}
                    showAllPoses={showAllPoses}
                    imageWidth={imageInfo.width}
                    imageHeight={imageInfo.height}
                    opacity={overlayOpacity}
                    axisDisplayMode={axisDisplayMode}
                  />
                )}

                {imageInfo &&
                  correspondences.map((correspondence, index) => {
                    // JavaScriptの && は本来「左側が真なら右側を評価して返す」という演算子
                    // .map(...) は、配列の要素を先頭から1つずつ取り出して、それぞれを別の値に変換した新しい配列を作る機能
                    // map(...) => {return ***} がセットの構文
                    const isEditing =
                      editingCorrespondence?.id === correspondence.id;
                    if (isEditing && editingCorrespondence) {
                      const p = editingCorrespondence.imagePoint;

                      return (
                        <div
                          key={correspondence.id}
                          className="image-editing-marker"
                        >
                          <div
                            className="image-editing-horizontal-line"
                            style={{
                              top: `${(p.y / imageInfo.height) * 100}%`,
                              height: `${1 / stageZoom}px`,
                            }}
                          />
                          <div
                            className="image-editing-vertical-line"
                            style={{
                              left: `${(p.x / imageInfo.width) * 100}%`,
                              width: `${1 / stageZoom}px`,
                            }}
                          />
                        </div>
                      );
                    }

                    const p = correspondence.imagePoint;
                    // return の中では、対応点ごとに1つの div を作っている。
                    return (
                      <div
                        key={correspondence.id}
                        className="image-correspondence-marker"
                        style={{
                          left: `${(p.x / imageInfo.width) * 100}%`,
                          top: `${(p.y / imageInfo.height) * 100}%`,
                          transform: `translate(-50%, -50%) scale(${1 / stageZoom})`,
                        }}
                      >
                        {index}
                      </div>
                    );
                  })}

                {point && imageInfo && (
                  <div
                    className="image-point-marker"
                    style={{
                      left: `${(point.x / imageInfo.width) * 100}%`,
                      top: `${(point.y / imageInfo.height) * 100}%`,
                      transform: `translate(-50%, -50%) scale(${1 / stageZoom})`,
                    }}
                  ></div>
                )}
              </div>
              {selectionRegion && selectionPosition && imageTransform && (
                <div
                  className="image-zoom-selection"
                  aria-hidden="true"
                  style={{
                    left: selectionPosition.x,
                    top: selectionPosition.y,
                    width: selectionRegion.width * imageTransform.scale,
                    height: selectionRegion.height * imageTransform.scale,
                  }}
                />
              )}
            </div>
            <div
              ref={horizontalScrollRef}
              className="image-scrollbar image-scrollbar-horizontal"
              aria-label="Scroll image horizontally"
              tabIndex={0}
              onScroll={handleScroll}
            >
              <div
                style={{
                  width:
                    imageTransform && imageInfo
                      ? imageInfo.width * imageTransform.scale
                      : 0,
                  height: 1,
                }}
              />
            </div>
            <div
              ref={verticalScrollRef}
              className="image-scrollbar image-scrollbar-vertical"
              aria-label="Scroll image vertically"
              tabIndex={0}
              onScroll={handleScroll}
            >
              <div
                style={{
                  height:
                    imageTransform && imageInfo
                      ? imageInfo.height * imageTransform.scale
                      : 0,
                  width: 1,
                }}
              />
            </div>
          </div>
        ) : (
          <p>No image selected. Use Open to add images.</p>
        )}
      </div>
    </section>
  );
}

export default ImageViewer;
