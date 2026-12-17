import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type SetStateAction,
} from "react";

import ImageViewer from "./ImageViewer";
import ImageImportDialog from "./ImageImportDialog";
import AnnotationImportDialog, {
  type ReadyImport,
} from "./AnnotationImportDialog";
import CadLibraryDialog from "./CadLibraryDialog";
import {
  cadImportError,
  cadFormat,
  cadScaleError,
  cadUsage,
  DEFAULT_CAD_MODEL,
  type CadModel,
  type CadImport,
} from "./cadLibrary";
import { registerCadSource, unregisterCadSource } from "./cadModelResources";
import {
  createImageEditor,
  pairImageFiles,
  updateImageCollection,
  SAMPLE_IMAGE_PAIR,
  type ImagePair,
  type ImageEditorState,
} from "./imageCollection";
import CadViewer from "./CadViewer";
import PointCloudViewer from "./PointCloudViewer";
import CorrespondenceList from "./CorrespondenceList";
import CameraLoader from "./CameraLoader";
import {
  cameraFromCalibration,
  createCameraCalibration,
  type CameraCalibration,
} from "./cameraCalibration";
import EstimatedPosePanel from "./EstimatedPosePanel";
import IcpPanel from "./IcpPanel";
import InstancesPanel from "./InstancesPanel";
import { solvePnp } from "./api/pnp";
import type { useAnnotationSession } from "../../components/useAnnotationSession";
import { createCadDepthRenderSession } from "./cadDepthRenderer";
import { buildAnnotationExport } from "./annotationExport";
import type { DepthImage } from "./depthImage";
import type { PointCloudData } from "./pointCloudData";
import {
  analyzeDepthResiduals,
  createMaskCentroidRayPose,
} from "./depthTranslationRefinement";
import { cameraFromJson } from "./types";
import { calculateReprojectionError, posesEqual } from "./poseMath";
import {
  clearRefinementHistory,
  commitPose,
  createPoseHistory,
  redoPose,
  undoPose,
} from "./poseHistory";
import { useDepthStatistics, type DepthSource } from "./useDepthStatistics";
import {
  addCorrespondenceToState,
  cadPointsForModel,
  correspondenceEditTargets,
  createAnnotationInstance,
  removeCorrespondenceFromState,
  replaceInstances,
  replaceImageInstances,
  resolveCorrespondences,
  updateCorrespondenceInState,
  type AnnotationInstance,
  type AnnotationState,
  type CadPointSelection,
} from "./annotationState";
import type {
  Point2,
  Point3,
  LinkedCorrespondence,
  Pose,
  PoseDisplayInstance,
} from "./types";

type ImageViewState = Omit<ImageEditorState, "annotation">;

function displayedPoseOf(instance: AnnotationInstance | null): Pose | null {
  if (!instance) {
    return null;
  }
  return instance.poseHistory.present.pose;
}

function instanceStatus(instance: AnnotationInstance): string {
  if (instance.isSolving) {
    return "Solving...";
  }
  if (instance.isDepthRefining) {
    return "Refining...";
  }
  if (instance.pnpError || instance.depthRefinementError) {
    return "Error";
  }
  if (
    instance.poseHistory.present.pose &&
    !posesEqual(
      instance.poseHistory.present.pose,
      instance.poseHistory.present.pnpPose,
    )
  ) {
    return "Adjusted";
  }
  if (instance.poseHistory.present.pose) {
    return "Pose estimated";
  }
  if (instance.correspondences.length > 0) {
    return `${instance.correspondences.length} points`;
  }
  return "New";
}

function AnnotationPage({
  withSession,
  startEmpty = false,
}: {
  withSession: ReturnType<typeof useAnnotationSession>["withSession"];
  startEmpty?: boolean;
}) {
  const [images, setImages] = useState<ImagePair[]>(
    startEmpty ? [] : [SAMPLE_IMAGE_PAIR],
  );
  const [activeImageId, setActiveImageId] = useState<string | null>(
    startEmpty ? null : SAMPLE_IMAGE_PAIR.id,
  );
  const activeImageIdRef = useRef(activeImageId);
  activeImageIdRef.current = activeImageId;
  const activeImage =
    images.find((image) => image.id === activeImageId) ?? null;
  const savedEditorsRef = useRef(new Map<string, ImageViewState>());
  const nextImageIdRef = useRef(1);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isAnnotationImportOpen, setIsAnnotationImportOpen] = useState(false);
  const [isCadLibraryOpen, setIsCadLibraryOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [cadModels, setCadModels] = useState<CadModel[]>(
    startEmpty ? [] : [DEFAULT_CAD_MODEL],
  );
  const [previewCadModelId, setPreviewCadModelId] = useState<string | null>(
    null,
  );
  const nextCadModelIdRef = useRef(1);
  const [depthScaleMm, setDepthScaleMm] = useState(0.1);
  const [imageSize, setImageSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const nextInstanceIdRef = useRef(2);
  const nextInstanceNumberRef = useRef(1);
  const nextCorrespondenceIdRef = useRef(1);
  const nextCadPointIdRef = useRef(1);
  const uploadedCadUrlsRef = useRef(new Set<string>());
  const pnpRunIdsRef = useRef(new Map<string, number>());
  const depthRunIdsRef = useRef(new Map<string, number>());

  // 注釈と3D点は全画像を通して一元管理し、画面には現在の画像のインスタンスだけを渡す。
  const [globalAnnotation, setAnnotation] = useState<AnnotationState>(() => ({
    instances: startEmpty
      ? []
      : [
          createAnnotationInstance(
            "instance-1",
            0,
            DEFAULT_CAD_MODEL.url,
            DEFAULT_CAD_MODEL.name,
            SAMPLE_IMAGE_PAIR.id,
            DEFAULT_CAD_MODEL.id,
          ),
        ],
    cadPoints: [],
  }));
  const annotation = useMemo<AnnotationState>(
    () => ({
      instances: globalAnnotation.instances.filter(
        (instance) => instance.imageId === activeImageId,
      ),
      cadPoints: globalAnnotation.cadPoints,
    }),
    [globalAnnotation, activeImageId],
  );
  const { instances, cadPoints } = annotation;
  const setInstances = useCallback(
    (action: SetStateAction<AnnotationInstance[]>) => {
      if (!activeImageId) return;
      setAnnotation((current) => {
        const imageInstances = current.instances.filter(
          (instance) => instance.imageId === activeImageId,
        );
        return replaceImageInstances(
          current,
          activeImageId,
          typeof action === "function" ? action(imageInstances) : action,
        );
      });
    },
    [activeImageId],
  );
  const instancesRef = useRef(instances);
  const [activeInstanceId, setActiveInstanceId] = useState<string | null>(
    startEmpty ? null : "instance-1",
  );
  const previousActiveInstanceIdRef = useRef<string | null>(
    startEmpty ? null : "instance-1",
  );
  const [showAllPoses, setShowAllPoses] = useState(false);

  // クリック途中の点はインスタンスをまたいで引き継がない。
  const [imagePoint, setImagePoint] = useState<Point2 | null>(null);
  const [objectPoint, setObjectPoint] = useState<Point3 | null>(null);
  const [selectedCadPointId, setSelectedCadPointId] = useState<string | null>(
    null,
  );
  const [editingCorrespondence, setEditingCorrespondence] =
    useState<LinkedCorrespondence | null>(null);
  const [editingImageOrigin, setEditingImageOrigin] = useState<Point2 | null>(
    null,
  );
  const [depthSource, setDepthSource] = useState<DepthSource | null>(null);
  const [cameraCalibration, setCameraCalibration] = useState(
    createCameraCalibration,
  );
  const initialCameraCalibrationRef = useRef(cameraCalibration);
  const camera = useMemo(
    () => cameraFromCalibration(cameraCalibration, imageSize),
    [cameraCalibration, imageSize],
  );

  instancesRef.current = instances;

  const activeInstance =
    instances.find((instance) => instance.id === activeInstanceId) ?? null;
  const cadViewerInstance =
    activeInstance ??
    instances.find(
      (instance) => instance.id === previousActiveInstanceIdRef.current,
    ) ??
    null;
  const displayedCadModel =
    cadModels.find((model) => model.id === cadViewerInstance?.cadModelId) ??
    cadModels.find((model) => model.id === previewCadModelId) ??
    cadModels[0] ??
    null;
  const basePose = displayedPoseOf(activeInstance);
  const activeCadModelUrl = activeInstance?.cadModelUrl ?? null;
  const [icpPreview, setIcpPreview] = useState<{
    pose: Pose;
    base: Pose;
    camera: typeof camera;
    source: DepthSource;
    instanceId: string;
    modelUrl: string;
  } | null>(null);
  const validIcpPreview =
    icpPreview &&
    icpPreview.base === basePose &&
    icpPreview.camera === camera &&
    icpPreview.source === depthSource &&
    icpPreview.instanceId === activeInstanceId &&
    icpPreview.modelUrl === activeCadModelUrl
      ? icpPreview
      : null;
  const displayedPose = validIcpPreview?.pose ?? basePose;
  useEffect(() => {
    setIcpPreview(null);
  }, [
    basePose,
    camera,
    depthSource,
    activeImageId,
    activeInstanceId,
    activeCadModelUrl,
  ]);
  const handleIcpPreview = useCallback(
    (pose: Pose | null) => {
      if (
        !pose ||
        !basePose ||
        !depthSource ||
        !activeInstanceId ||
        !activeCadModelUrl
      ) {
        setIcpPreview(null);
        return;
      }
      setIcpPreview({
        pose,
        base: basePose,
        camera,
        source: depthSource,
        instanceId: activeInstanceId,
        modelUrl: activeCadModelUrl,
      });
    },
    [basePose, camera, depthSource, activeInstanceId, activeCadModelUrl],
  );
  const activeCorrespondences = useMemo(
    () => resolveCorrespondences(activeInstance, cadPoints),
    [activeInstance, cadPoints],
  );
  const availableCadPoints = useMemo(
    () => cadPointsForModel(globalAnnotation, displayedCadModel?.id ?? ""),
    [globalAnnotation, displayedCadModel?.id],
  );
  const selectableCadPoints = availableCadPoints.filter(
    (point) =>
      !activeInstance?.correspondences.some(
        (item) => item.cadPointId === point.id,
      ),
  );
  const selectedCadPoint = selectableCadPoints.find(
    (point) => point.id === selectedCadPointId,
  );
  const selectedObjectPoint = selectedCadPointId
    ? (selectedCadPoint?.objectPoint ?? null)
    : objectPoint;
  const reprojectionError = useMemo(
    () =>
      displayedPose && camera && activeCorrespondences
        ? calculateReprojectionError(
            displayedPose,
            camera,
            activeCorrespondences,
          )
        : null,
    [displayedPose, camera, activeCorrespondences],
  );
  const depthEvaluation = useDepthStatistics(
    displayedPose,
    camera,
    activeInstance?.cadModelUrl ?? null,
    depthSource,
  );

  const updateInstance = useCallback(
    (
      id: string,
      update: (instance: AnnotationInstance) => AnnotationInstance,
    ) => {
      setAnnotation((current) =>
        replaceInstances(
          current,
          current.instances.map((instance) =>
            instance.id === id ? update(instance) : instance,
          ),
        ),
      );
    },
    [],
  );

  const nextPnpRunId = useCallback((id: string) => {
    const nextRunId = (pnpRunIdsRef.current.get(id) ?? 0) + 1;
    pnpRunIdsRef.current.set(id, nextRunId);
    return nextRunId;
  }, []);

  const nextDepthRunId = useCallback((id: string) => {
    const nextRunId = (depthRunIdsRef.current.get(id) ?? 0) + 1;
    depthRunIdsRef.current.set(id, nextRunId);
    return nextRunId;
  }, []);

  const clearTransientSelection = useCallback(() => {
    setImagePoint(null);
    setObjectPoint(null);
    setSelectedCadPointId(null);
    setEditingCorrespondence(null);
    setEditingImageOrigin(null);
  }, []);

  const handleObjectPointChange = useCallback((point: Point3) => {
    setSelectedCadPointId(null);
    setObjectPoint(point);
  }, []);

  const selectCadPoint = useCallback((id: string | null) => {
    setSelectedCadPointId(id);
    setObjectPoint(null);
  }, []);

  const clearAllDepthRefinements = useCallback(() => {
    instancesRef.current.forEach((instance) => nextDepthRunId(instance.id));
    setInstances((current) =>
      current.map((instance) => ({
        ...instance,
        poseHistory: clearRefinementHistory(instance.poseHistory),
        depthRefinementError: null,
        isDepthRefining: false,
      })),
    );
  }, [nextDepthRunId, setInstances]);

  const handleDepthSourceChange = useCallback(
    (
      depthImage: DepthImage | null,
      depthScaleMm: number,
      cloud: PointCloudData | null,
    ) => {
      setDepthSource(
        depthImage
          ? { image: depthImage, scaleMmPerValue: depthScaleMm, cloud }
          : null,
      );
    },
    [],
  );

  useEffect(() => {
    const uploadedCadUrls = uploadedCadUrlsRef.current;
    return () => {
      // アップロードしたCADの一時URLは、共有中のインスタンスがあるため画面終了時にまとめて解放する。
      uploadedCadUrls.forEach((url) => {
        unregisterCadSource(url);
        URL.revokeObjectURL(url);
      });
    };
  }, []);

  useEffect(() => {
    let isEffectActive = true;

    async function loadInitialCamera() {
      try {
        const response = await fetch("/bop/itodd/val/000001/camera.json");
        if (!response.ok) {
          throw new Error(
            `Failed to load camera calibration: ${response.status}`,
          );
        }
        const loadedCalibration = createCameraCalibration(
          cameraFromJson(await response.json()),
        );
        if (isEffectActive) {
          // 初期カメラの読み込み中に画像を切り替えても、切り替え先を上書きしない。
          if (activeImageIdRef.current === SAMPLE_IMAGE_PAIR.id) {
            // 手動入力を始めていたら、入力途中でも初期値で上書きしない。
            setCameraCalibration((current) =>
              current === initialCameraCalibrationRef.current
                ? loadedCalibration
                : current,
            );
          } else {
            const sampleEditor = savedEditorsRef.current.get(
              SAMPLE_IMAGE_PAIR.id,
            );
            if (
              sampleEditor?.cameraCalibration ===
              initialCameraCalibrationRef.current
            ) {
              savedEditorsRef.current.set(SAMPLE_IMAGE_PAIR.id, {
                ...sampleEditor,
                cameraCalibration: loadedCalibration,
              });
            }
          }
        }
      } catch (error) {
        console.error("Failed to load initial camera calibration:", error);
      }
    }

    void loadInitialCamera();
    return () => {
      isEffectActive = false;
    };
  }, []);

  function invalidatePoseResult(instance: AnnotationInstance) {
    return {
      ...instance,
      poseHistory: createPoseHistory(),
      depthRefinementError: null,
      isDepthRefining: false,
      pnpError: null,
      isSolving: false,
    };
  }

  function addCorrespondence() {
    if (!activeInstance || !imagePoint || !selectedObjectPoint) {
      return;
    }
    const id = activeInstance.id;
    const selection: CadPointSelection = selectedCadPoint
      ? { kind: "existing", id: selectedCadPoint.id }
      : {
          kind: "new",
          id: `cad-point-${nextCadPointIdRef.current++}`,
          objectPoint: selectedObjectPoint,
        };
    const correspondenceId = nextCorrespondenceIdRef.current++;

    nextPnpRunId(id);
    nextDepthRunId(id);
    setAnnotation((current) =>
      addCorrespondenceToState(
        current,
        id,
        correspondenceId,
        imagePoint,
        selection,
      ),
    );
    setImagePoint(null);
    setObjectPoint(null);
    setSelectedCadPointId(null);
  }

  function removeCorrespondence(id: number) {
    if (!activeInstance) {
      return;
    }
    nextPnpRunId(activeInstance.id);
    nextDepthRunId(activeInstance.id);
    setAnnotation((current) =>
      removeCorrespondenceFromState(current, activeInstance.id, id),
    );
    if (editingCorrespondence?.id === id) {
      setEditingCorrespondence(null);
      setEditingImageOrigin(null);
    }
  }

  function updateCorrespondence(
    id: number,
    updatedCorrespondence: LinkedCorrespondence,
  ) {
    if (!activeInstance) {
      return;
    }
    const updated = { ...updatedCorrespondence, id };
    correspondenceEditTargets(
      globalAnnotation,
      activeInstance.id,
      updated,
    ).forEach((instanceId) => {
      nextPnpRunId(instanceId);
      nextDepthRunId(instanceId);
    });
    setAnnotation((current) =>
      updateCorrespondenceInState(current, activeInstance.id, updated),
    );
  }

  function handleEditingChange(
    correspondence: LinkedCorrespondence | null,
    imageOrigin: Point2 | null,
  ) {
    setEditingCorrespondence(correspondence);
    setEditingImageOrigin(imageOrigin);
  }

  async function handleSolvePnp() {
    if (!camera || !activeInstance) {
      return;
    }

    const instanceId = activeInstance.id;
    const correspondences = activeCorrespondences;
    const runId = nextPnpRunId(instanceId);
    nextDepthRunId(instanceId);
    updateInstance(instanceId, (instance) => ({
      ...instance,
      isSolving: true,
      pnpError: null,
      depthRefinementError: null,
      isDepthRefining: false,
    }));

    try {
      const estimatedResult = await withSession((token) => {
        // 再確認中に画像などが切り替わった場合は送信しない。
        if (pnpRunIdsRef.current.get(instanceId) !== runId) {
          throw new Error("Pose estimation was cancelled.");
        }
        return solvePnp(camera, correspondences, token);
      });
      if (pnpRunIdsRef.current.get(instanceId) !== runId) {
        return;
      }
      updateInstance(instanceId, (instance) => ({
        ...instance,
        poseHistory: commitPose(instance.poseHistory, {
          pnpPose: estimatedResult.pose,
          pose: estimatedResult.pose,
          refinement: null,
        }),
      }));
    } catch (error) {
      if (pnpRunIdsRef.current.get(instanceId) !== runId) {
        return;
      }
      updateInstance(instanceId, (instance) => ({
        ...instance,
        pnpError: error instanceof Error ? error.message : "Unknown PnP error",
      }));
    } finally {
      if (pnpRunIdsRef.current.get(instanceId) === runId) {
        updateInstance(instanceId, (instance) => ({
          ...instance,
          isSolving: false,
        }));
      }
    }
  }

  function handleCameraChange(newCalibration: CameraCalibration) {
    instancesRef.current.forEach((instance) => nextPnpRunId(instance.id));
    setInstances((current) =>
      current.map((instance) => ({ ...instance, isSolving: false })),
    );
    setCameraCalibration(newCalibration);
    clearAllDepthRefinements();
  }

  function applyCameraToAllImages() {
    if (
      images.length < 2 ||
      !cameraFromCalibration(cameraCalibration, imageSize)
    )
      return;
    if (
      !window.confirm(
        "Apply the current camera settings to all images? Check that the parameters and image size match each image; they will not be adjusted automatically. Existing poses remain, but should be recalculated with the new camera settings.",
      )
    )
      return;

    for (const [id, editor] of savedEditorsRef.current) {
      savedEditorsRef.current.set(id, {
        ...editor,
        cameraCalibration,
      });
    }
    const affected = globalAnnotation.instances.filter(
      (instance) => instance.imageId && instance.imageId !== activeImageId,
    );
    for (const instance of affected) {
      nextPnpRunId(instance.id);
      nextDepthRunId(instance.id);
    }
    const affectedIds = new Set(affected.map((instance) => instance.id));
    setAnnotation((current) => ({
      ...current,
      instances: current.instances.map((instance) =>
        affectedIds.has(instance.id)
          ? {
              ...instance,
              poseHistory: clearRefinementHistory(instance.poseHistory),
              pnpError: null,
              depthRefinementError: null,
              isSolving: false,
              isDepthRefining: false,
            }
          : instance,
      ),
    }));
  }

  function applyCadLibraryChanges(imports: CadImport[], removedIds: string[]) {
    const usage = cadUsage(globalAnnotation.instances);
    const removed = new Set(removedIds.filter((id) => !usage.get(id)));
    const retained = cadModels.filter((model) => !removed.has(model.id));
    if (
      cadImportError(
        imports.map((entry) => entry.file),
        retained,
      ) ||
      imports.some((entry) => cadScaleError(entry.scaleMm))
    )
      return;
    const added = imports.map(({ file, scaleMm }): CadModel => {
      const url = URL.createObjectURL(file);
      const format = cadFormat(file.name)!;
      registerCadSource(url, { format, scaleMm });
      uploadedCadUrlsRef.current.add(url);
      return {
        id: `cad-model-${nextCadModelIdRef.current++}`,
        name: file.name,
        url,
        file,
        format,
        scaleMm,
      };
    });
    for (const model of cadModels) {
      if (removed.has(model.id) && model.file) {
        unregisterCadSource(model.url);
        URL.revokeObjectURL(model.url);
        uploadedCadUrlsRef.current.delete(model.url);
      }
    }
    setCadModels([...retained, ...added]);
    setIsCadLibraryOpen(false);
  }

  function selectCadModel(id: string) {
    const model = cadModels.find((item) => item.id === id);
    if (!model || showAllPoses) return;
    if (!activeInstance) {
      setPreviewCadModelId(id);
      return;
    }
    if (activeInstance.cadModelId === id) return;
    const history = activeInstance.poseHistory;
    const hasAnnotations =
      activeInstance.correspondences.length > 0 ||
      history.present.pose ||
      history.past.length ||
      history.future.length;
    if (
      hasAnnotations &&
      !window.confirm(
        "Changing the CAD model will clear this instance's correspondences, pose, and pose history. Continue?",
      )
    )
      return;
    nextPnpRunId(activeInstance.id);
    nextDepthRunId(activeInstance.id);
    updateInstance(activeInstance.id, (instance) => ({
      ...invalidatePoseResult(instance),
      cadModelId: model.id,
      cadModelUrl: model.url,
      cadFileName: model.name,
      correspondences: [],
    }));
    clearTransientSelection();
  }

  const handleManualPoseChange = useCallback(
    (nextPose: Pose, replaceCurrent = false) => {
      const instanceId = activeInstanceId;
      if (!instanceId) {
        return;
      }
      nextPnpRunId(instanceId);
      nextDepthRunId(instanceId);
      updateInstance(instanceId, (instance) => ({
        ...instance,
        poseHistory: commitPose(
          instance.poseHistory,
          {
            ...instance.poseHistory.present,
            pose: nextPose,
          },
          replaceCurrent,
        ),
        depthRefinementError: null,
        isDepthRefining: false,
        pnpError: null,
        isSolving: false,
      }));
    },
    [activeInstanceId, nextPnpRunId, nextDepthRunId, updateInstance],
  );

  const restorePnpPose = useCallback(() => {
    const instanceId = activeInstanceId;
    if (!instanceId) {
      return;
    }
    nextDepthRunId(instanceId);
    updateInstance(instanceId, (instance) => ({
      ...instance,
      poseHistory: commitPose(instance.poseHistory, {
        ...instance.poseHistory.present,
        pose: instance.poseHistory.present.pnpPose,
        refinement: null,
      }),
      depthRefinementError: null,
      isDepthRefining: false,
    }));
  }, [activeInstanceId, nextDepthRunId, updateInstance]);

  const navigatePoseHistory = useCallback(
    (direction: "undo" | "redo") => {
      if (!activeInstanceId) return;
      nextPnpRunId(activeInstanceId);
      nextDepthRunId(activeInstanceId);
      updateInstance(activeInstanceId, (instance) => ({
        ...instance,
        poseHistory:
          direction === "undo"
            ? undoPose(instance.poseHistory)
            : redoPose(instance.poseHistory),
        depthRefinementError: null,
        pnpError: null,
        isSolving: false,
        isDepthRefining: false,
      }));
    },
    [activeInstanceId, nextDepthRunId, nextPnpRunId, updateInstance],
  );

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.closest("input, textarea, select") || target.isContentEditable)
      )
        return;
      if (
        isImportOpen ||
        isCadLibraryOpen ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey
      )
        return;
      const key = event.key.toLowerCase();
      const undo = key === "z" && !event.shiftKey;
      const redo = (key === "z" && event.shiftKey) || key === "y";
      const history = activeInstance?.poseHistory;
      if (
        (!undo && !redo) ||
        !history ||
        activeInstance.isSolving ||
        activeInstance.isDepthRefining
      )
        return;
      if ((undo ? history.past : history.future).length === 0) return;
      event.preventDefault();
      navigatePoseHistory(undo ? "undo" : "redo");
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeInstance, navigatePoseHistory, isImportOpen, isCadLibraryOpen]);

  async function handleDepthRefinement() {
    if (!camera || !activeInstance || !displayedPose || !depthSource) {
      if (activeInstance) {
        updateInstance(activeInstance.id, (instance) => ({
          ...instance,
          depthRefinementError:
            "PnP pose, camera calibration, and depth image are required.",
        }));
      }
      return;
    }

    const hasDistortion = Object.values(camera.distortion).some(
      (coefficient) => Math.abs(coefficient) > Number.EPSILON,
    );
    if (hasDistortion) {
      updateInstance(activeInstance.id, (instance) => ({
        ...instance,
        depthRefinementError:
          "Depth refinement currently requires zero distortion coefficients.",
      }));
      return;
    }

    const instanceId = activeInstance.id;
    const initialPose = displayedPose;
    const cadModelUrl = activeInstance.cadModelUrl;
    const currentDepthSource = depthSource;
    const runId = nextDepthRunId(instanceId);
    updateInstance(instanceId, (instance) => ({
      ...instance,
      isDepthRefining: true,
      depthRefinementError: null,
    }));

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
      if (depthRunIdsRef.current.get(instanceId) !== runId) return;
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

      if (depthRunIdsRef.current.get(instanceId) !== runId) {
        return;
      }
      updateInstance(instanceId, (instance) => ({
        ...instance,
        poseHistory: commitPose(instance.poseHistory, {
          ...instance.poseHistory.present,
          pose: refinedPose,
          refinement: {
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
          },
        }),
      }));
    } catch (error) {
      if (depthRunIdsRef.current.get(instanceId) !== runId) {
        return;
      }
      console.error("Failed to refine translation from depth:", error);
      updateInstance(instanceId, (instance) => ({
        ...instance,
        depthRefinementError:
          error instanceof Error
            ? error.message
            : "Failed to refine translation from depth.",
      }));
    } finally {
      renderSession?.dispose();
      if (depthRunIdsRef.current.get(instanceId) === runId) {
        updateInstance(instanceId, (instance) => ({
          ...instance,
          isDepthRefining: false,
        }));
      }
    }
  }

  function selectInstance(id: string) {
    if (id === activeInstanceId && !showAllPoses) {
      return;
    }
    previousActiveInstanceIdRef.current = id;
    setActiveInstanceId(id);
    setShowAllPoses(false);
    clearTransientSelection();
  }

  function addInstance() {
    if (!activeImageId || !displayedCadModel) return;
    const id = `instance-${nextInstanceIdRef.current++}`;
    const instance = createAnnotationInstance(
      id,
      nextInstanceNumberRef.current++,
      displayedCadModel.url,
      displayedCadModel.name,
      activeImageId,
      displayedCadModel.id,
    );
    setInstances((current) => [...current, instance]);
    previousActiveInstanceIdRef.current = id;
    setActiveInstanceId(id);
    setShowAllPoses(false);
    clearTransientSelection();
  }

  function deleteInstance(id: string) {
    const current = instancesRef.current;
    const deletedIndex = current.findIndex((instance) => instance.id === id);
    if (deletedIndex < 0) {
      return;
    }
    const remaining = current.filter((instance) => instance.id !== id);
    setInstances(remaining);
    nextPnpRunId(id);
    nextDepthRunId(id);

    if (previousActiveInstanceIdRef.current === id) {
      const nextRemembered =
        remaining[Math.min(deletedIndex, remaining.length - 1)] ?? null;
      previousActiveInstanceIdRef.current = nextRemembered?.id ?? null;
    }

    if (activeInstanceId === id) {
      const nextActive =
        remaining[Math.min(deletedIndex, remaining.length - 1)] ?? null;
      setActiveInstanceId(nextActive?.id ?? null);
      clearTransientSelection();
    }
  }

  function restoreImageEditor(
    id: string | null,
    editor: ImageViewState | null,
  ) {
    if (id) savedEditorsRef.current.delete(id);
    activeImageIdRef.current = id;
    setActiveImageId(id);
    // 最後の画像を削除しても、カメラ設定と入力途中の値は残す。
    if (editor) setCameraCalibration(editor.cameraCalibration);
    setDepthScaleMm(editor?.depthScaleMm ?? 0.1);
    setActiveInstanceId(editor?.activeInstanceId ?? null);
    previousActiveInstanceIdRef.current =
      editor?.previousActiveInstanceId ?? null;
    nextInstanceNumberRef.current = editor?.nextInstanceNumber ?? 1;
    setShowAllPoses(editor?.showAllPoses ?? false);
    setDepthSource(null);
    setImageSize(null);
    clearTransientSelection();
  }

  function selectImage(id: string) {
    if (id === activeImageId || !images.some((image) => image.id === id))
      return;
    const target = savedEditorsRef.current.get(id);
    if (!target) return;

    // 切り替え前の計算を無効化し、画像に属する作業状態だけを退避する。
    instancesRef.current.forEach((instance) => {
      nextPnpRunId(instance.id);
      nextDepthRunId(instance.id);
    });
    setAnnotation((current) => ({
      ...current,
      instances: current.instances.map((instance) =>
        instance.imageId === activeImageId
          ? { ...instance, isSolving: false, isDepthRefining: false }
          : instance,
      ),
    }));
    if (activeImageId) {
      savedEditorsRef.current.set(activeImageId, {
        cameraCalibration,
        depthScaleMm,
        activeInstanceId,
        previousActiveInstanceId: previousActiveInstanceIdRef.current,
        showAllPoses,
        nextInstanceNumber: nextInstanceNumberRef.current,
      });
    }
    restoreImageEditor(id, target);
  }

  function applyImageChanges(
    rgb: File[],
    depth: File[],
    removedIds: string[],
    importedDepthScaleMm: number,
  ) {
    const removed = new Set(removedIds);
    const retained = images.filter((image) => !removed.has(image.id));
    const added =
      rgb.length || depth.length
        ? pairImageFiles(
            rgb,
            depth,
            retained,
            () => `image-${nextImageIdRef.current++}`,
          )
        : [];
    const next = updateImageCollection(
      images,
      activeImageId,
      removedIds,
      added,
    );
    const addedInstances: AnnotationInstance[] = [];
    for (const image of added) {
      const initial = createImageEditor(
        `instance-${nextInstanceIdRef.current++}`,
        cameraCalibration,
        importedDepthScaleMm,
        displayedCadModel?.url,
        displayedCadModel?.name,
      );
      const { annotation: initialAnnotation, ...view } = initial;
      if (displayedCadModel) {
        addedInstances.push(
          ...initialAnnotation.instances.map((instance) => ({
            ...instance,
            imageId: image.id,
            cadModelId: displayedCadModel.id,
          })),
        );
      } else {
        view.activeInstanceId = null;
        view.previousActiveInstanceId = null;
        view.nextInstanceNumber = 0;
      }
      savedEditorsRef.current.set(image.id, view);
    }
    for (const instance of globalAnnotation.instances) {
      if (instance.imageId && removed.has(instance.imageId)) {
        pnpRunIdsRef.current.delete(instance.id);
        depthRunIdsRef.current.delete(instance.id);
      }
    }
    for (const id of removedIds) savedEditorsRef.current.delete(id);
    setAnnotation((current) =>
      replaceInstances(current, [
        ...current.instances.filter(
          (instance) => !instance.imageId || !removed.has(instance.imageId),
        ),
        ...addedInstances,
      ]),
    );
    if (next.activeId !== activeImageId) {
      restoreImageEditor(
        next.activeId,
        next.activeId ? savedEditorsRef.current.get(next.activeId)! : null,
      );
    }
    setImages(next.images);
    setIsImportOpen(false);
  }

  function handleDepthScaleChange(scale: number) {
    if (scale === depthScaleMm) return;
    setDepthSource(null);
    setDepthScaleMm(scale);
    clearAllDepthRefinements();
  }

  function handleShowAllPosesChange(show: boolean) {
    if (show) {
      if (activeInstanceId) {
        previousActiveInstanceIdRef.current = activeInstanceId;
      }
      setActiveInstanceId(null);
      setShowAllPoses(true);
      clearTransientSelection();
      return;
    }

    const restoredId = instances.some(
      (instance) => instance.id === previousActiveInstanceIdRef.current,
    )
      ? previousActiveInstanceIdRef.current
      : (instances[0]?.id ?? null);
    previousActiveInstanceIdRef.current = restoredId;
    setActiveInstanceId(restoredId);
    setShowAllPoses(false);
    clearTransientSelection();
  }

  async function exportAnnotations() {
    if (isExporting) return;
    const now = new Date();
    const twoDigits = (value: number) => String(value).padStart(2, "0");
    const timestamp = `${twoDigits(now.getFullYear() % 100)}${twoDigits(now.getMonth() + 1)}${twoDigits(now.getDate())}_${twoDigits(now.getHours())}${twoDigits(now.getMinutes())}${twoDigits(now.getSeconds())}`;
    setExportError(null);
    setIsExporting(true);
    try {
      const settings = new Map(savedEditorsRef.current);
      if (activeImageId)
        settings.set(activeImageId, {
          cameraCalibration,
          depthScaleMm,
          activeInstanceId,
          previousActiveInstanceId: previousActiveInstanceIdRef.current,
          showAllPoses,
          nextInstanceNumber: nextInstanceNumberRef.current,
        });
      const data = await buildAnnotationExport(
        images,
        cadModels,
        globalAnnotation,
        settings,
      );
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `${timestamp}_annotations.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : String(error));
    } finally {
      setIsExporting(false);
    }
  }

  function applyAnnotationImport({
    project,
    models,
    colors,
    geometries,
  }: ReadyImport) {
    const prefix = `import-${crypto.randomUUID()}`;
    const importedImages: ImagePair[] = project.images.map((image, index) => ({
      id: `${prefix}-image-${index}`,
      rgb: { name: image.name, file: colors.get(image.name)! },
      depth: {
        name: image.geometryName,
        file: geometries.get(image.geometryName)!,
      },
    }));
    const importedState: AnnotationState = { instances: [], cadPoints: [] };
    const pointIds = new Map<string, string>();
    project.cad.forEach((cad, cadIndex) => {
      const model = models[cadIndex];
      Object.entries(cad.points).forEach(([label, point], pointIndex) => {
        const id = `${prefix}-point-${cadIndex}-${pointIndex}`;
        pointIds.set(`${cadIndex}:${label}`, id);
        importedState.cadPoints.push({
          id,
          cadModelId: model.id,
          cadModelUrl: model.url,
          objectPoint: { x: point[0], y: point[1], z: point[2] },
        });
      });
    });
    const editors = new Map<string, ImageViewState>();
    for (const [index, image] of project.images.entries()) {
      const imageId = importedImages[index].id;
      const annotations = project.annotations.filter(
        (item) => item.imageName === image.name,
      );
      for (const [number, annotation] of annotations.entries()) {
        const cadIndex = project.cad.findIndex(
          (cad) => cad.name === annotation.cadName,
        );
        const model = models[cadIndex];
        const instance = createAnnotationInstance(
          `${prefix}-instance-${index}-${number}`,
          number,
          model.url,
          model.name,
          imageId,
          model.id,
        );
        instance.correspondences = annotation.correspondences.map((point) => ({
          id: nextCorrespondenceIdRef.current++,
          imagePoint: { x: point.imagePoint[0], y: point.imagePoint[1] },
          cadPointId: pointIds.get(`${cadIndex}:${point.cadPoint}`)!,
        }));
        instance.poseHistory.present = {
          pose: annotation.pose,
          pnpPose: annotation.pose,
          refinement: null,
        };
        importedState.instances.push(instance);
      }
      const first =
        importedState.instances.find((instance) => instance.imageId === imageId)
          ?.id ?? null;
      editors.set(imageId, {
        cameraCalibration: createCameraCalibration(image.camera),
        depthScaleMm: image.scale,
        activeInstanceId: first,
        previousActiveInstanceId: first,
        showAllPoses: false,
        nextInstanceNumber: annotations.length,
      });
    }
    for (const instance of globalAnnotation.instances) {
      nextPnpRunId(instance.id);
      nextDepthRunId(instance.id);
    }
    for (const url of uploadedCadUrlsRef.current) {
      unregisterCadSource(url);
      URL.revokeObjectURL(url);
    }
    uploadedCadUrlsRef.current = new Set(models.map((model) => model.url));
    savedEditorsRef.current = editors;
    setImages(importedImages);
    setCadModels(models);
    setAnnotation(importedState);
    restoreImageEditor(
      importedImages[0].id,
      editors.get(importedImages[0].id)!,
    );
    setIsAnnotationImportOpen(false);
  }

  const poseInstances = useMemo<PoseDisplayInstance[]>(() => {
    return instances.flatMap((instance) => {
      const isActive = instance.id === activeInstanceId;
      const pose = isActive ? displayedPose : displayedPoseOf(instance);
      if (!pose || (!showAllPoses && !isActive)) {
        return [];
      }
      return [
        {
          id: instance.id,
          pose,
          cadModelUrl: instance.cadModelUrl,
          isActive,
        },
      ];
    });
  }, [activeInstanceId, instances, showAllPoses, displayedPose]);

  const otherPoseInstances = useMemo(
    () => poseInstances.filter((instance) => !instance.isActive),
    [poseInstances],
  );

  return (
    <main className="annotation-page">
      {isExporting && (
        <div className="export-overlay" role="status">
          Exporting annotations…
        </div>
      )}
      {isCadLibraryOpen && (
        <CadLibraryDialog
          models={cadModels}
          instances={globalAnnotation.instances}
          onApply={applyCadLibraryChanges}
          onClose={() => setIsCadLibraryOpen(false)}
        />
      )}
      {isAnnotationImportOpen && (
        <AnnotationImportDialog
          onApply={applyAnnotationImport}
          onClose={() => setIsAnnotationImportOpen(false)}
        />
      )}
      {isImportOpen && (
        <ImageImportDialog
          images={images}
          depthScaleMm={depthScaleMm}
          onApply={applyImageChanges}
          onClose={() => setIsImportOpen(false)}
        />
      )}
      <div className="workspace">
        <ImageViewer
          key={activeImageId ?? "no-image"}
          images={images}
          activeImage={activeImage}
          onSelectImage={selectImage}
          onOpen={() => setIsImportOpen(true)}
          onImageSizeChange={setImageSize}
          point={imagePoint}
          correspondences={activeCorrespondences}
          editingCorrespondence={editingCorrespondence}
          editingImageOrigin={editingImageOrigin}
          camera={camera}
          poseInstances={poseInstances}
          showAllPoses={showAllPoses}
          isPointSelectionEnabled={Boolean(activeInstance)}
          onPointChange={setImagePoint}
        />

        <CadViewer
          cadModels={cadModels}
          selectedCadModelId={displayedCadModel?.id ?? ""}
          canSelectCadModel={cadModels.length > 0 && !showAllPoses}
          onSelectCadModel={selectCadModel}
          onOpenCadLibrary={() => setIsCadLibraryOpen(true)}
          point={selectedObjectPoint}
          isPointReadOnly={Boolean(selectedCadPoint)}
          cadPoints={availableCadPoints}
          correspondences={activeCorrespondences}
          editingCorrespondence={editingCorrespondence}
          cadModelUrl={displayedCadModel?.url ?? null}
          isPointSelectionEnabled={Boolean(activeInstance)}
          onPointChange={handleObjectPointChange}
          onCadPointSelect={selectCadPoint}
        />

        <PointCloudViewer
          activeInstanceId={activeInstanceId}
          depthFile={activeImage?.depth ?? null}
          depthScaleMm={depthScaleMm}
          imageSize={imageSize}
          onDepthScaleChange={handleDepthScaleChange}
          onOpen={() => setIsImportOpen(true)}
          camera={camera}
          pose={displayedPose}
          cadModelUrl={displayedCadModel?.url ?? null}
          otherPoseInstances={otherPoseInstances}
          showAllPoses={showAllPoses}
          onDepthSourceChange={handleDepthSourceChange}
          onPoseChange={handleManualPoseChange}
        />
      </div>

      <div className="annotation-toolbar">
        <div className="annotation-toolbar-group">
          <span className="toolbar-label">Annotations</span>
          <button
            type="button"
            className="file-button"
            aria-label="Import annotations"
            disabled={isExporting}
            onClick={() => setIsAnnotationImportOpen(true)}
          >
            Import
          </button>
          <button
            type="button"
            className="file-button"
            aria-label="Export annotations"
            disabled={isExporting}
            onClick={exportAnnotations}
          >
            Export
          </button>
          {exportError && (
            <p className="export-error" role="alert">
              {exportError}
            </p>
          )}
        </div>
        <div className="annotation-toolbar-group camera-toolbar-group">
          <span className="toolbar-label">Camera</span>
          <CameraLoader
            key={activeImageId ?? "no-image"}
            calibration={cameraCalibration}
            imageSize={imageSize}
            onCameraChange={handleCameraChange}
            onApplyToAll={applyCameraToAllImages}
            canApplyToAll={images.length > 1 && Boolean(camera)}
          />
        </div>
      </div>

      <div className="annotation-results">
        <CorrespondenceList
          key={activeInstanceId ?? "no-active-instance"}
          actions={
            <>
              <label className="cad-point-picker">
                CAD point
                <select
                  aria-label="CAD point"
                  value={selectedCadPoint?.id ?? "new"}
                  disabled={!activeInstance}
                  onChange={(event) =>
                    selectCadPoint(
                      event.target.value === "new" ? null : event.target.value,
                    )
                  }
                >
                  <option value="new">New point</option>
                  {selectableCadPoints.map((point) => (
                    <option key={point.id} value={point.id}>
                      {point.label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                onClick={addCorrespondence}
                disabled={
                  !activeInstance || !imagePoint || !selectedObjectPoint
                }
              >
                Add Correspondence
              </button>
              <button
                onClick={handleSolvePnp}
                disabled={
                  !camera ||
                  !activeInstance ||
                  activeInstance.correspondences.length < 4 ||
                  activeInstance.isSolving
                }
              >
                {activeInstance?.isSolving ? "Solving..." : "Solve PnP"}
              </button>
            </>
          }
          correspondences={activeCorrespondences}
          cadPoints={availableCadPoints}
          perPointErrors={reprojectionError?.perPointPx ?? null}
          onRemove={removeCorrespondence}
          onUpdate={updateCorrespondence}
          onEditingChange={handleEditingChange}
        />

        <section className="pose-tools-panel">
          <EstimatedPosePanel
            key={activeInstanceId ?? "no-active-instance"}
            pose={displayedPose}
            reprojectionError={reprojectionError}
            pnpError={activeInstance?.pnpError ?? null}
            isSolving={activeInstance?.isSolving ?? false}
            isRefining={activeInstance?.isDepthRefining ?? false}
            canRestore={Boolean(
              activeInstance?.poseHistory.present.pnpPose &&
              !posesEqual(
                displayedPose,
                activeInstance.poseHistory.present.pnpPose,
              ),
            )}
            canRefine={Boolean(
              camera &&
              displayedPose &&
              depthSource &&
              !Object.values(camera.distortion).some(
                (value) => Math.abs(value) > Number.EPSILON,
              ),
            )}
            canUndo={Boolean(activeInstance?.poseHistory.past.length)}
            canRedo={Boolean(activeInstance?.poseHistory.future.length)}
            onPoseChange={handleManualPoseChange}
            onRestorePnp={restorePnpPose}
            onRefine={() => void handleDepthRefinement()}
            onUndo={() => navigatePoseHistory("undo")}
            onRedo={() => navigatePoseHistory("redo")}
            depthStatistics={depthEvaluation.statistics}
            isEvaluatingDepth={depthEvaluation.isCalculating}
            depthError={
              activeInstance?.depthRefinementError ?? depthEvaluation.error
            }
            hasDepthSource={Boolean(depthSource)}
          />
          <IcpPanel
            key={`${activeImageId ?? "no-image"}:${activeInstanceId ?? "no-instance"}`}
            pose={basePose}
            camera={camera}
            source={depthSource}
            cadModelUrl={activeInstance?.cadModelUrl ?? null}
            disabled={Boolean(
              activeInstance?.isSolving || activeInstance?.isDepthRefining,
            )}
            onPreview={handleIcpPreview}
            onApply={(pose) => {
              if (validIcpPreview) handleManualPoseChange(pose);
            }}
          />
        </section>

        <InstancesPanel
          canAdd={Boolean(activeImage) && cadModels.length > 0}
          instances={instances.map((instance) => ({
            id: instance.id,
            number: instance.number,
            cadFileName: instance.cadFileName,
            status: instanceStatus(instance),
            isActive: instance.id === activeInstanceId,
          }))}
          showAllPoses={showAllPoses}
          onShowAllPosesChange={handleShowAllPosesChange}
          onSelect={selectInstance}
          onNew={addInstance}
          onDelete={deleteInstance}
        />
      </div>
    </main>
  );
}

export default AnnotationPage;
