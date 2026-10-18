import { useCallback, useEffect, useRef, useState } from "react";

import ImageViewer from "./ImageViewer";
import CadViewer from "./CadViewer";
import PointCloudViewer from "./PointCloudViewer";
import CorrespondenceList from "./CorrespondenceList";
import CameraLoader from "./CameraLoader";
import EstimatedPosePanel from "./EstimatedPosePanel";
import DepthTranslationPanel from "./DepthTranslationPanel";
import { solvePnp } from "./api/pnp";
import { createCadDepthRenderSession } from "./cadDepthRenderer";
import type { DepthImage } from "./depthPng";
import {
  analyzeDepthResiduals,
  createMaskCentroidRayPose,
  type DepthTranslationRefinementResult,
} from "./depthTranslationRefinement";
import { cameraFromJson } from "./types";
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
  const defaultCadModelUrl = "/models/sample.glb";
  // stateを子(ImageViewer())から、親(AnnotationPage())に持ち上げる（lifting state up）
  //     画像の2Dの点 <-> CADの3Dの点 の対応付けをするために、親であるAnnotationPage()が、画像の2Dの点を保持する必要がある。
  const [imagePoint, setImagePoint] = useState<Point2 | null>(null);
  const [objectPoint, setObjectPoint] = useState<Point3 | null>(null);
  const [correspondences, setCorrespondences] = useState<Correspondence[]>([]);
  const [editingCorrespondence, setEditingCorrespondence] =
    useState<Correspondence | null>(null);
  const [editingImageOrigin, setEditingImageOrigin] = useState<Point2 | null>(
    null,
  );
  const [pose, setPose] = useState<Pose | null>(null);
  const [manualPose, setManualPose] = useState<Pose | null>(null);
  const [depthSource, setDepthSource] = useState<{
    image: DepthImage;
    scaleMmPerValue: number;
  } | null>(null);
  const [depthRefinement, setDepthRefinement] =
    useState<DepthTranslationRefinementResult | null>(null);
  const [depthRefinementError, setDepthRefinementError] = useState<
    string | null
  >(null);
  const [isDepthRefining, setIsDepthRefining] = useState(false);
  const [reprojectionError, setReprojectionError] =
    useState<ReprojectionError | null>(null);
  const [pnpError, setPnpError] = useState<string | null>(null);
  const [isSolving, setIsSolving] = useState(false);
  const [camera, setCamera] = useState<Camera | null>(null);
  const [cadModelUrl, setCadModelUrl] = useState(defaultCadModelUrl);
  const [cadFileName, setCadFileName] = useState("sample.glb");
  const cadObjectUrlRef = useRef<string | null>(null);
  const depthRefinementRunIdRef = useRef(0);

  const clearDepthRefinement = useCallback(() => {
    // 実行中の古い計算結果が、入力変更後に反映されないように番号を進める。
    depthRefinementRunIdRef.current += 1;
    setDepthRefinement(null);
    setDepthRefinementError(null);
    setIsDepthRefining(false);
  }, []);

  const handleDepthSourceChange = useCallback(
    (depthImage: DepthImage | null, depthScaleMm: number) => {
      setDepthSource(
        depthImage
          ? { image: depthImage, scaleMmPerValue: depthScaleMm }
          : null,
      );
      clearDepthRefinement();
    },
    [clearDepthRefinement],
  );

  const displayedPose = manualPose ?? depthRefinement?.refinedPose ?? pose;

  const handleManualPoseChange = useCallback(
    (nextPose: Pose) => {
      // ギズモ操作開始前の姿勢を取り込み、以後は手動補正結果を表示する。
      clearDepthRefinement();
      setManualPose(nextPose);
    },
    [clearDepthRefinement],
  );

  const restorePnpPose = useCallback(() => {
    setManualPose(null);
    clearDepthRefinement();
  }, [clearDepthRefinement]);

  useEffect(() => {
    // アップロードしたCAD用の一時URLを、画面を閉じるときに解放する。
    return () => {
      if (cadObjectUrlRef.current) {
        URL.revokeObjectURL(cadObjectUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    // 別画面への切替で削除されると false になり、読み込み後のカメラ更新を防ぐ。
    let isEffectActive = true;

    async function loadInitialCamera() {
      try {
        // 画面の初回表示時だけ、public 配下の既定カメラパラメータを読み込む。
        const response = await fetch("/bop/itodd/val/000001/camera.json");
        if (!response.ok) {
          throw new Error(
            `Failed to load camera calibration: ${response.status}`,
          );
        }

        const data = await response.json();
        const loadedCamera = cameraFromJson(data);

        if (isEffectActive) {
          setCamera(loadedCamera);
        }
      } catch (error) {
        console.error("Failed to load initial camera calibration:", error);
      }
    }

    void loadInitialCamera();

    // useEffect の return は、コンポーネント削除時や次回実行前に呼ばれる後片付け。
    return () => {
      isEffectActive = false;
    };
  }, []);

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

    // 対応点が変わると、以前の対応点から計算したPnP結果は無効になる。
    setPose(null);
    setManualPose(null);
    setReprojectionError(null);
    setPnpError(null);
    clearDepthRefinement();

    setImagePoint(null);
    setObjectPoint(null);
  }

  // 指定された対応点だけを一覧から除外し、それまでのPnP計算結果を無効にする。
  function removeCorrespondence(id: number) {
    setCorrespondences((current) =>
      current.filter((correspondence) => correspondence.id !== id),
    );
    setPose(null);
    setManualPose(null);
    setReprojectionError(null);
    setPnpError(null);
    clearDepthRefinement();
  }

  // 指定された対応点を数値入力後の座標で置き換え、以前のPnP計算結果を無効にする。
  function updateCorrespondence(
    id: number,
    updatedCorrespondence: Correspondence,
  ) {
    setCorrespondences((current) =>
      current.map((correspondence) =>
        correspondence.id === id ? updatedCorrespondence : correspondence,
      ),
    );
    setPose(null);
    setManualPose(null);
    setReprojectionError(null);
    setPnpError(null);
    clearDepthRefinement();
  }

  // 編集開始時の画像座標を保存し、ズームの中心として使う。
  function handleEditingChange(
    correspondence: Correspondence | null,
    imageOrigin: Point2 | null,
  ) {
    setEditingCorrespondence(correspondence);
    setEditingImageOrigin(imageOrigin);
  }

  async function handleSolvePnp() {
    if (!camera) {
      setPnpError("Camera calibration is not loaded");
      return;
    }
    setIsSolving(true);
    setPnpError(null);
    clearDepthRefinement();
    try {
      const estimated_result = await solvePnp(camera, correspondences);

      setPose(estimated_result.pose);
      setManualPose(null);
      setReprojectionError(estimated_result.reprojectionError);
    } catch (error) {
      setPose(null);
      setManualPose(null);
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
    clearDepthRefinement();

    // やっぱりカメラの設定値を変えたときに、以前のPoseを無効にしたくないのでコメントアウト。
    // setPose(null);
    // setReprojectionError(null);
    // setPnpError(null);
  }

  function handleCadChange(file: File) {
    const nextCadModelUrl = URL.createObjectURL(file);

    if (cadObjectUrlRef.current) {
      URL.revokeObjectURL(cadObjectUrlRef.current);
    }
    cadObjectUrlRef.current = nextCadModelUrl;

    setCadModelUrl(nextCadModelUrl);
    setCadFileName(file.name);

    // CADが変わると、旧CAD上で選択した3D点とそのPnP結果は使えなくなる。
    setObjectPoint(null);
    setCorrespondences([]);
    setEditingCorrespondence(null);
    setEditingImageOrigin(null);
    setPose(null);
    setManualPose(null);
    setReprojectionError(null);
    setPnpError(null);
    clearDepthRefinement();
  }

  async function handleDepthRefinement() {
    if (!camera || !pose || !depthSource) {
      setDepthRefinementError(
        "PnP pose, camera calibration, and depth image are required.",
      );
      return;
    }

    const hasDistortion = Object.values(camera.distortion).some(
      (coefficient) => Math.abs(coefficient) > Number.EPSILON,
    );
    if (hasDistortion) {
      setDepthRefinementError(
        "Depth refinement currently requires zero distortion coefficients.",
      );
      return;
    }

    const initialPose = pose;
    const currentDepthSource = depthSource;
    const runId = depthRefinementRunIdRef.current + 1;
    depthRefinementRunIdRef.current = runId;
    setIsDepthRefining(true);
    setDepthRefinement(null);
    setDepthRefinementError(null);

    let renderSession: Awaited<
      ReturnType<typeof createCadDepthRenderSession>
    > | null = null;

    try {
      renderSession = await createCadDepthRenderSession(
        cadModelUrl,
        camera,
        currentDepthSource.image.width,
        currentDepthSource.image.height,
      );

      const initialCadDepth = renderSession.render(initialPose);
      const initialStatistics = analyzeDepthResiduals(
        initialCadDepth,
        currentDepthSource.image,
        currentDepthSource.scaleMmPerValue,
      );
      const refinedPose = createMaskCentroidRayPose(
        initialPose,
        camera,
        initialStatistics,
      );
      const refinedCadDepth = renderSession.render(refinedPose);
      const refinedStatistics = analyzeDepthResiduals(
        refinedCadDepth,
        currentDepthSource.image,
        currentDepthSource.scaleMmPerValue,
      );

      if (depthRefinementRunIdRef.current !== runId) {
        return;
      }

      setDepthRefinement({
        deltaZMm: initialStatistics.medianErrorMm,
        maskCentroid: initialStatistics.maskCentroid,
        translationOffsetMm: [
          refinedPose.translation[0] - initialPose.translation[0],
          refinedPose.translation[1] - initialPose.translation[1],
          refinedPose.translation[2] - initialPose.translation[2],
        ],
        initialStatistics,
        refinedPose,
        refinedStatistics,
      });
    } catch (error) {
      if (depthRefinementRunIdRef.current !== runId) {
        return;
      }
      console.error("Failed to refine translation from depth:", error);
      setDepthRefinementError(
        error instanceof Error
          ? error.message
          : "Failed to refine translation from depth.",
      );
    } finally {
      renderSession?.dispose();
      if (depthRefinementRunIdRef.current === runId) {
        setIsDepthRefining(false);
      }
    }
  }

  return (
    <main className="annotation-page">
      <div className="workspace">
        <ImageViewer
          point={imagePoint}
          correspondences={correspondences}
          editingCorrespondence={editingCorrespondence}
          editingImageOrigin={editingImageOrigin}
          camera={camera}
          pose={displayedPose}
          cadModelUrl={cadModelUrl}
          onPointChange={setImagePoint}
          onImageChange={() => {
            setImagePoint(null);
            clearDepthRefinement();
          }}
        />

        <CadViewer
          point={objectPoint}
          correspondences={correspondences}
          editingCorrespondence={editingCorrespondence}
          cadModelUrl={cadModelUrl}
          cadFileName={cadFileName}
          onPointChange={setObjectPoint}
          onCadChange={handleCadChange}
        />

        <PointCloudViewer
          camera={camera}
          pose={displayedPose}
          cadModelUrl={cadModelUrl}
          onDepthSourceChange={handleDepthSourceChange}
          onPoseChange={handleManualPoseChange}
          isPoseAdjusted={Boolean(manualPose || depthRefinement)}
          onRestorePnp={restorePnpPose}
        />
      </div>
      <div className="annotation-toolbar">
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
      </div>

      <div className="annotation-results">
        <CorrespondenceList
          correspondences={correspondences}
          perPointErrors={
            manualPose || depthRefinement
              ? null
              : (reprojectionError?.perPointPx ?? null)
          }
          onRemove={removeCorrespondence}
          onUpdate={updateCorrespondence}
          onEditingChange={handleEditingChange}
        />
        <EstimatedPosePanel
          pose={displayedPose}
          reprojectionError={
            manualPose || depthRefinement ? null : reprojectionError
          }
          pnpError={pnpError}
          isSolving={isSolving}
        />
        <DepthTranslationPanel
          canRefine={Boolean(
            camera && pose && depthSource && !manualPose && !isSolving,
          )}
          isRefining={isDepthRefining}
          depthScaleMm={depthSource?.scaleMmPerValue ?? null}
          result={depthRefinement}
          errorMessage={depthRefinementError}
          onRefine={() => void handleDepthRefinement()}
          onClear={clearDepthRefinement}
        />
      </div>
    </main>
  );
}

export default AnnotationPage;
