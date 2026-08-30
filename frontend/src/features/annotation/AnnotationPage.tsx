import { useState } from "react";

import ImageViewer from "./ImageViewer";
import CadViewer from "./CadViewer";
import CorrespondenceList from "./CorrespondenceList";
import CameraLoader from "./CameraLoader";
import { solvePnp } from "./api/pnp";
import type {
  Point2,
  Point3,
  Correspondence,
  Camera,
  Pose,
  ReprojectionError,
} from "./types";

// TypeScript は type と class が異なるので注意。
// type は a = new CameraIntrinsics() のようには、インスタンス化しない。
// const CAMERA_INTRINSICS: CameraIntrinsics = {
//   fx: 800.0,
//   fy: 800.0,
//   cx: 320.0,
//   cy: 240.0,
// };

function AnnotationPage() {
  // stateを子(ImageViewer())から、親(AnnotationPage())に持ち上げる（lifting state up）
  //     画像の2Dの点 <-> CADの3Dの点 の対応付けをするために、親であるAnnotationPage()が、画像の2Dの点を保持する必要がある。
  const [imagePoint, setImagePoint] = useState<Point2 | null>(null);
  const [objectPoint, setObjectPoint] = useState<Point3 | null>(null);
  const [correspondences, setCorrespondences] = useState<Correspondence[]>([]);
  const [pose, setPose] = useState<Pose | null>(null);
  const [reprojectionError, setReprojectionError] =
    useState<ReprojectionError | null>(null);
  const [pnpError, setPnpError] = useState<string | null>(null);
  const [isSolving, setIsSolving] = useState(false);
  const [camera, setCamera] = useState<Camera | null>(null);

  // 画像と物体の両方の点が選ばれているときだけ対応点を追加する関数
  function addCorrespondence() {
    if (!imagePoint || !objectPoint) {
      return;
    }
    const correspondence: Correspondence = {
      id: Date.now(),
      imagePoint,
      objectPoint,
    };

    setCorrespondences((current) => [...current, correspondence]);

    setImagePoint(null);
    setObjectPoint(null);
  }

  async function handleSolvePnp() {
    if (!camera) {
      setPnpError("Camera calibration is not loaded");
      return;
    }
    setIsSolving(true);
    setPnpError(null);
    try {
      const estimated_result = await solvePnp(camera, correspondences);

      setPose(estimated_result.pose);
      setReprojectionError(estimated_result.reprojectionError);
    } catch (error) {
      setPose(null);
      setReprojectionError(null);
      if (error instanceof Error) {
        setPnpError(error.message);
      } else {
        setPnpError("Unknown PnP error");
      }
    } finally {
      setIsSolving(false);
    }
  }

  function handleCameraChange(newCamera: Camera) {
    setCamera(newCamera);

    // やっぱりカメラの設定値を変えたときに、以前のPoseを無効にしたくないのでコメントアウト。
    // setPose(null);
    // setReprojectionError(null);
    // setPnpError(null);
  }

  return (
    <main className="annotation-page">
      <div className="workspace">
        <ImageViewer
          point={imagePoint}
          correspondences={correspondences}
          onPointChange={setImagePoint}
          onImageChange={() => setImagePoint(null)}
        />

        <CadViewer
          point={objectPoint}
          correspondences={correspondences}
          onPointChange={setObjectPoint}
        />
      </div>
      <CameraLoader camera={camera} onCameraChange={handleCameraChange} />
      <div className="correspondence-controls">
        <button
          onClick={addCorrespondence}
          disabled={!imagePoint || !objectPoint}
        >
          Add Correspondence
        </button>
        <button
          onClick={handleSolvePnp}
          disabled={!camera || correspondences.length < 4 || isSolving}
        >
          {isSolving ? "Solving..." : "Solve PnP"}
        </button>
      </div>

      <CorrespondenceList correspondences={correspondences} />
      {pnpError && <div className="pnp-error">PnP error: {pnpError}</div>}
      {pose && (
        <section className="pose-result">
          <h3>Estimated Pose</h3>
          <h4>Rotation Matrix</h4>
          {/* prettier-ignore */}
          <pre>
            {pose.rotationMatrix
              .map((row) => 
                row.map((value) => value.toFixed(6))
                  .join("  "))
              .join("\n")}
          </pre>
          <h4>Translation</h4>
          {/* prettier-ignore */}
          <pre>
            {pose.translation
              .map((value) => value.toFixed(6))
              .join("  ")
            }
          </pre>
        </section>
      )}
      {reprojectionError && (
        <div>
          <h4>Reprojection Error</h4>
          <p>Mean: {reprojectionError.meanPx.toFixed(3)} px</p>
          <p>RMSE: {reprojectionError.rmsePx.toFixed(3)} px</p>
          <ol>
            {reprojectionError.perPointPx.map((error, index) => (
              <li key={index}>
                #{index + 1}: {error.toFixed(3)} px
              </li>
            ))}
          </ol>
        </div>
      )}
    </main>
  );
}

export default AnnotationPage;
