import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, MouseEvent } from "react";
import CadOverlay from "./CadOverlay";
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

import type {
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
  onImageChange: () => void; // 新しい画像を選択したら、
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
  onImageChange,
}: ImageViewerProps) {
  // imageUrl: ブラウザが画像を表示するための一時 URL
  // fileName: 選択したファイル名
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [imageInfo, setImageInfo] = useState<ImageInfo | null>(null);
  const [imageDisplaySize, setImageDisplaySize] = useState<DisplaySize | null>(
    null,
  );
  const [overlayOpacity, setOverlayOpacity] = useState(0.5);
  const [showOverlayAxes, setShowOverlayAxes] = useState(true);
  const [showOverlayAxisLines, setShowOverlayAxisLines] = useState(false);
  const imageStageRef = useRef<HTMLDivElement | null>(null);
  const hasVisiblePose = poseInstances.length > 0;

  useEffect(() => {
    // 画面の初回表示時だけ、public 配下の既定画像を表示する。
    setImageUrl("/bop/itodd/val/000001/gray_png/000350.png");
    setFileName("000350.png");
  }, []);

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

  // ファイル選択欄でユーザーが画像を選んだときに呼ばれるコールバック
  //     引数の event には「どの入力欄で、何が選ばれたか」が入る
  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file =
      event
        .target // 変更された <input> 要素

        .files // 選択ファイルのリスト
      ?.[0];
    // ?. は、optional chaining。files が存在しない場合に例外を出さず undefined にする
    // 先頭の1ファイル

    // ファイルが取得できなければ何もしない。キャンセル操作などへの防御。
    if (!file) {
      return;
    }

    // ローカルで選んだファイルに対して、ブラウザ内だけで有効な一時 URL を作る。
    // 例えば "blob:http://localhost:5173/..." のような文字列 (Binary Large Object)
    const url = URL.createObjectURL(file);

    setImageUrl(url);
    setFileName(file.name);
    setImageInfo(null);
    setImageDisplaySize(null);

    onImageChange();
  }

  function handleImageClick(event: MouseEvent<HTMLImageElement>) {
    if (!isPointSelectionEnabled) {
      return;
    }
    const image = event.currentTarget;

    // ブラウザ上で実際に表示されている画像の位置とサイズを取得
    const rect = image.getBoundingClientRect();

    const displayX = event.clientX - rect.left;
    const displayY = event.clientY - rect.top;
    const scaleX = image.naturalWidth / rect.width;
    const scaleY = image.naturalHeight / rect.height;

    // オリジナル画像の画像座標系 (原点左上) に変換
    const x = displayX * scaleX;
    const y = displayY * scaleY;

    onPointChange({ x, y });
  }

  // 作成した一時 URL の後始末
  // imageUrl が URL-A から URL-B に切り替わるとき、URL-A を無効化する。新しい URL-B を削除するわけじゃない。
  useEffect(
    () => {
      return () => {
        if (imageUrl) {
          // revoke: 〔～を〕無効にする、〔～を〕取り消す
          URL.revokeObjectURL(imageUrl);
        }
      };
    },
    [imageUrl], // [imageUrl] は依存配列。imageUrl が変わったときだけ、この effect を更新する
  );

  // 画面構造 (JSX) を返す。JSX は HTML によく似た記法。
  return (
    <section className="viewer-panel">
      <div className="viewer-header">
        <div>
          <h2>Image</h2>

          {imageInfo && (
            <span className="image-info">
              width={imageInfo.width}, height={imageInfo.height}
            </span>
          )}
          {point && (
            <span className="image-point-info">
              {" "}
              x={point.x.toFixed(1)}, y={point.y.toFixed(1)}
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
              {!showAllPoses && (
                <>
                  <label className="overlay-axes-toggle">
                    <input
                      type="checkbox"
                      checked={showOverlayAxes}
                      onChange={(event) => {
                        setShowOverlayAxes(event.target.checked);
                      }}
                    />
                    Coordinate Frame
                  </label>
                  <label className="overlay-axes-toggle">
                    <input
                      type="checkbox"
                      checked={showOverlayAxisLines}
                      onChange={(event) => {
                        setShowOverlayAxisLines(event.target.checked);
                      }}
                    />
                    Lines
                  </label>
                </>
              )}
            </>
          )}
        </div>

        {fileName && <p className="image-file-name">{fileName}</p>}

        <label className="file-button">
          Open Image
          <input type="file" accept="image/*" onChange={handleFileChange} />
        </label>
      </div>

      <div className="viewer-content">
        {imageUrl ? (
          <div className="image-container">
            <div
              ref={imageStageRef}
              className="image-stage"
              style={
                editingImageOrigin && imageInfo
                  ? {
                      transform: `translate(calc(50% - ${(editingImageOrigin.x / imageInfo.width) * 800}%), calc(50% - ${(editingImageOrigin.y / imageInfo.height) * 800}%)) scale(8)`,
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
                alt={fileName ?? "Selected image"}
                onClick={handleImageClick}
                onLoad={(event) => {
                  const image = event.currentTarget;

                  setImageInfo({
                    width: image.naturalWidth,
                    height: image.naturalHeight,
                  });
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
                  showAxes={showOverlayAxes}
                  showAxisLines={showOverlayAxisLines}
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
                    const horizontalLineWidth =
                      imageDisplaySize && imageInfo
                        ? (imageDisplaySize.height / imageInfo.height) * 8
                        : 1;
                    const verticalLineWidth =
                      imageDisplaySize && imageInfo
                        ? (imageDisplaySize.width / imageInfo.width) * 8
                        : 1;

                    return (
                      <div
                        key={correspondence.id}
                        className="image-editing-marker"
                      >
                        <div
                          className="image-editing-horizontal-line"
                          style={{
                            top: `${(p.y / imageInfo.height) * 100}%`,
                            height: `${horizontalLineWidth}px`,
                          }}
                        />
                        <div
                          className="image-editing-vertical-line"
                          style={{
                            left: `${(p.x / imageInfo.width) * 100}%`,
                            width: `${verticalLineWidth}px`,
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
                      }}
                    >
                      {index + 1}
                    </div>
                  );
                })}

              {point && imageInfo && (
                <div
                  className="image-point-marker"
                  style={{
                    left: `${(point.x / imageInfo.width) * 100}%`,
                    top: `${(point.y / imageInfo.height) * 100}%`,
                  }}
                ></div>
              )}
            </div>
          </div>
        ) : (
          <p>No image selected</p>
        )}
      </div>
    </section>
  );
}

export default ImageViewer;
