import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { ArcballControls } from "three/examples/jsm/controls/ArcballControls.js";
import { CadModelLoader, disposeCadObject } from "./cadModelResources";

import { decodeObservationData, type ObservationData } from "./observationData";
import { calculateDepthStatistics, type DepthImage } from "./depthImage";
import {
  createImportedPointCloudGeometry,
  createPointCloudGeometry,
} from "./pointCloudGeometry";
import {
  projectPointCloudToDepth,
  type PointCloudData,
} from "./pointCloudData";
import type { Camera, Pose, PoseDisplayInstance } from "./types";
import {
  NavigationCube,
  type ArcballControlsWithTarget,
} from "./NavigationCube";
import {
  copyViewerCameraView,
  createViewerCamera,
  fitOrthographicCamera,
  resizeViewerCamera,
  type ProjectionType,
  type ViewerCamera,
} from "./viewerProjection";
import {
  poseToThreeMatrix,
  ScreenSpacePoseGizmo,
} from "./ScreenSpacePoseGizmo";
import ViewerFileHeader from "./ViewerFileHeader";
import {
  imagePointColor,
  type ColorImage,
  type PointColorMode,
} from "./pointCloudColors";
import type { ImageFileSource } from "./imageCollection";

type PointCloudViewerProps = {
  camera: Camera | null;
  activeInstanceId: string | null;
  pose: Pose | null;
  cadModelUrl: string | null;
  otherPoseInstances: PoseDisplayInstance[];
  showAllPoses: boolean;
  onDepthSourceChange: (
    depthImage: DepthImage | null,
    depthScaleMm: number,
    cloud: PointCloudData | null,
  ) => void;
  onPoseChange: (pose: Pose) => void;
  depthFile: ImageFileSource | null;
  imageFile: ImageFileSource | null;
  depthScaleMm: number;
  imageSize: { width: number; height: number } | null;
  onDepthScaleChange: (scale: number) => void;
};

function disposeObject(object: THREE.Object3D) {
  disposeCadObject(object);
}

function removePointCloud(scene: THREE.Scene, pointCloud: THREE.Points | null) {
  if (!pointCloud) {
    return;
  }
  scene.remove(pointCloud);
  pointCloud.geometry.dispose();
}

function formatDepthMm(depthValue: number, depthScaleMm: number): string {
  return (depthValue * depthScaleMm).toLocaleString(undefined, {
    maximumFractionDigits: 3,
  });
}

function getCadWorldCenter(poseRoot: THREE.Group, localCenter: THREE.Vector3) {
  poseRoot.updateMatrixWorld(true);
  return localCenter.clone().applyMatrix4(poseRoot.matrixWorld);
}

function centerViewerOnCad(
  poseRoot: THREE.Group,
  localCenter: THREE.Vector3,
  controls: ArcballControlsWithTarget,
  renderCamera: ViewerCamera,
) {
  const cadCenter = getCadWorldCenter(poseRoot, localCenter);
  const targetOffset = cadCenter.clone().sub(controls.target);

  // 視線方向と注視点までの距離を保ったまま、CAD中心を画面中央へ移す。
  renderCamera.position.add(targetOffset);
  controls.target.copy(cadCenter);
  renderCamera.lookAt(cadCenter);
  renderCamera.updateMatrix();
  controls.setCamera(renderCamera);
  controls.setGizmosVisible(false);
}

function syncControlsTargetToCad(
  poseRoot: THREE.Group,
  localCenter: THREE.Vector3,
  controls: ArcballControlsWithTarget,
) {
  const cadCenter = getCadWorldCenter(poseRoot, localCenter);

  // NavigationCubeはCADのbboxを直接参照せず、controls.targetを注視点に使う。
  // 姿勢変更後のCAD中心だけをtargetへ同期し、カメラ位置と向きは維持する。
  // ここでcenterViewerOnCadを呼ぶと、並進したCADをカメラが追いかけてしまい、
  // ユーザーにはドラッグ移動が打ち消されたように見えるため分離している。
  controls.target.copy(cadCenter);
}

function PointCloudViewer({
  camera,
  activeInstanceId,
  pose,
  cadModelUrl,
  otherPoseInstances,
  showAllPoses,
  onDepthSourceChange,
  onPoseChange,
  depthFile,
  imageFile,
  depthScaleMm,
  imageSize,
  onDepthScaleChange,
}: PointCloudViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const renderCameraRef = useRef<ViewerCamera | null>(null);
  const perspectiveCameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orthographicCameraRef = useRef<THREE.OrthographicCamera | null>(null);
  const controlsRef = useRef<ArcballControlsWithTarget | null>(null);
  const navigationCubeRef = useRef<NavigationCube | null>(null);
  const pointCloudRef = useRef<THREE.Points | null>(null);
  const normalWorkerRef = useRef<Worker | null>(null);
  const pointMaterialRef = useRef<THREE.PointsMaterial | null>(null);
  const fittedDepthImageRef = useRef<DepthImage | PointCloudData | null>(null);
  const poseRootRef = useRef<THREE.Group | null>(null);
  const otherPoseRootsRef = useRef(new Map<string, THREE.Group>());
  const cadLocalCenterRef = useRef<THREE.Vector3 | null>(null);
  const poseGizmoRef = useRef<ScreenSpacePoseGizmo | null>(null);
  const poseRef = useRef(pose);
  const onPoseChangeRef = useRef(onPoseChange);
  const hasCenteredCadRef = useRef(false);
  const [loadedDepth, setLoadedDepth] = useState<{
    source: ImageFileSource;
    data: ObservationData;
  } | null>(null);
  // ファイル切り替えと同時に旧深度を無効にし、新しいカメラとの混用を防ぐ。
  const observation =
    loadedDepth?.source === depthFile ? loadedDepth.data : null;
  const importedCloud =
    observation?.kind === "point-cloud" ? observation.cloud : null;
  const projectedDepth = useMemo(() => {
    if (!importedCloud || !camera || !imageSize)
      return { image: null, error: null };
    try {
      return {
        image: projectPointCloudToDepth(importedCloud, camera, imageSize),
        error: null,
      };
    } catch (error) {
      return {
        image: null,
        error:
          error instanceof Error
            ? error.message
            : "Point cloud projection failed.",
      };
    }
  }, [importedCloud, camera, imageSize]);
  const depthImage =
    observation?.kind === "depth" ? observation.image : projectedDepth.image;
  const sizeError =
    depthImage &&
    imageSize &&
    (depthImage.width !== imageSize.width ||
      depthImage.height !== imageSize.height)
      ? "The RGB and depth image sizes do not match."
      : depthImage &&
          camera &&
          (depthImage.width !== camera.imageSize.width ||
            depthImage.height !== camera.imageSize.height)
        ? "The camera and depth image sizes do not match."
        : null;
  const usableDepth = imageSize && !sizeError ? depthImage : null;
  const [stride, setStride] = useState(1);
  const [pointSize, setPointSize] = useState(2);
  const pointSizeRef = useRef(pointSize);
  const [pointCount, setPointCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [projectionType, setProjectionType] =
    useState<ProjectionType>("orthographic");
  const [navigationFrame, setNavigationFrame] = useState<"camera" | "object">(
    "camera",
  );
  const [overlayOpacity, setOverlayOpacity] = useState(0.7);
  const overlayOpacityRef = useRef(overlayOpacity);
  overlayOpacityRef.current = overlayOpacity;
  const [colorMode, setColorMode] = useState<PointColorMode>("depth");
  const [loadedColorImage, setLoadedColorImage] = useState<{
    source: ImageFileSource;
    image: ColorImage;
  } | null>(null);
  const colorImage =
    loadedColorImage?.source === imageFile ? loadedColorImage.image : null;
  const [loadedCadUrl, setLoadedCadUrl] = useState<string | null>(null);
  const objectFrameAvailable = Boolean(
    activeInstanceId && pose && cadModelUrl && loadedCadUrl === cadModelUrl,
  );
  const depthStatistics = useMemo(
    () => {
      if (observation?.kind === "point-cloud") {
        const positions = observation.cloud.positions;
        const values = new Float32Array(positions.length / 3);
        for (let i = 0; i < values.length; i++)
          values[i] = positions[i * 3 + 2];
        return calculateDepthStatistics({
          width: values.length,
          height: 1,
          values,
        });
      }
      return observation?.kind === "depth"
        ? calculateDepthStatistics(observation.image)
        : null;
    },
    // 統計は元の観測値から計算する。カメラを変えて再投影しても再ソートしない。
    [observation],
  );
  const otherPoseModelKey = useMemo(
    () =>
      JSON.stringify([
        showAllPoses,
        otherPoseInstances.map((instance) => [
          instance.id,
          instance.cadModelUrl,
        ]),
      ]),
    [otherPoseInstances, showAllPoses],
  );

  poseRef.current = pose;
  onPoseChangeRef.current = onPoseChange;

  // 深度補正でも同じ画像とmm/valueを使えるように、親へ現在値を共有する。
  useEffect(() => {
    onDepthSourceChange(usableDepth, depthScaleMm, importedCloud);
  }, [usableDepth, depthScaleMm, importedCloud, onDepthSourceChange]);

  useEffect(() => {
    let isActive = true;
    const controller = new AbortController();
    setLoadedDepth(null);
    setIsLoading(Boolean(depthFile));
    setErrorMessage(null);
    if (!depthFile) return;
    const source = depthFile;

    async function loadDepth() {
      try {
        let buffer: ArrayBuffer;
        if (source.file) {
          buffer = await source.file.arrayBuffer();
        } else {
          const response = await fetch(source.url, {
            signal: controller.signal,
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          buffer = await response.arrayBuffer();
        }
        // 読み込み中に別の画像へ移動した場合は展開も行わない。
        if (!isActive) return;
        const data = await decodeObservationData(
          new Uint8Array(buffer),
          controller.signal,
        );
        if (!isActive) return;
        setLoadedDepth({ source, data });
      } catch (error) {
        if (isActive) {
          setErrorMessage(
            error instanceof Error
              ? `Failed to load depth or point cloud: ${error.message}`
              : "Failed to load depth or point cloud.",
          );
        }
      } finally {
        if (isActive) setIsLoading(false);
      }
    }

    void loadDepth();
    return () => {
      isActive = false;
      controller.abort();
    };
  }, [depthFile]);

  // Image表示に必要なときだけ画像を展開し、切り替え中の古い結果は破棄する。
  useEffect(() => {
    if (colorMode !== "image" || importedCloud?.colors || !imageFile) return;
    let active = true;
    const controller = new AbortController();
    const source = imageFile;
    async function loadImage() {
      try {
        const blob =
          source.file ??
          (await (async () => {
            const response = await fetch(source.url, {
              signal: controller.signal,
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return response.blob();
          })());
        const bitmap = await createImageBitmap(blob);
        try {
          const canvas = document.createElement("canvas");
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          const context = canvas.getContext("2d", { willReadFrequently: true });
          if (!context) throw new Error("Image pixels are unavailable.");
          context.drawImage(bitmap, 0, 0);
          const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
          if (active) setLoadedColorImage({ source, image });
        } finally {
          bitmap.close();
        }
      } catch (error) {
        if (active) {
          setLoadedColorImage(null);
          console.error("Failed to load point cloud image colors:", error);
        }
      }
    }
    void loadImage();
    return () => {
      active = false;
      controller.abort();
    };
  }, [colorMode, imageFile, importedCloud]);

  // Scene、Camera、ArcballControlsは一度だけ作る。
  // 点群の見た目を更新しても、ユーザーが動かした視点を維持するため。
  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x111827);

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    const perspectiveCamera = createViewerCamera(
      "perspective",
      width,
      height,
      0.1,
      10000,
    ) as THREE.PerspectiveCamera;
    const orthographicCamera = createViewerCamera(
      "orthographic",
      width,
      height,
      0.1,
      10000,
    ) as THREE.OrthographicCamera;
    const renderCamera = orthographicCamera;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    // CSS上の表示サイズも親要素に合わせる。
    // false を渡すとCanvasの内部サイズがレイアウトサイズへ影響し、
    // ResizeObserverとの組み合わせで高さが無限に大きくなる。
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const controls = new ArcballControls(
      renderCamera,
      renderer.domElement,
      scene,
    ) as ArcballControlsWithTarget;
    controls.enableFocus = false;
    // ドラッグ終了後に惰性で回転しないよう、回転アニメーションを無効にする。
    controls.enableAnimations = false;
    controls.setGizmosVisible(false);
    const navigationCube = new NavigationCube(
      renderCamera,
      controls,
      renderer.domElement,
      container,
      undefined,
      true,
    );

    const ambientLight = new THREE.AmbientLight(0xffffff, 1.8);
    scene.add(ambientLight);
    const directionalLight = new THREE.DirectionalLight(0xffffff, 1.8);
    scene.add(directionalLight);
    scene.add(directionalLight.target);

    sceneRef.current = scene;
    rendererRef.current = renderer;
    renderCameraRef.current = renderCamera;
    perspectiveCameraRef.current = perspectiveCamera;
    orthographicCameraRef.current = orthographicCamera;
    controlsRef.current = controls;
    navigationCubeRef.current = navigationCube;

    const resizeObserver = new ResizeObserver(() => {
      const nextWidth = container.clientWidth;
      const nextHeight = container.clientHeight;
      if (nextWidth === 0 || nextHeight === 0) {
        return;
      }
      resizeViewerCamera(perspectiveCamera, nextWidth, nextHeight);
      resizeViewerCamera(orthographicCamera, nextWidth, nextHeight);
      renderer.setSize(nextWidth, nextHeight);
    });
    resizeObserver.observe(container);

    let animationFrameId: number;
    function animate() {
      controls.update();
      const activeCamera = renderCameraRef.current;
      if (!activeCamera) {
        animationFrameId = requestAnimationFrame(animate);
        return;
      }
      directionalLight.position.copy(activeCamera.position);
      directionalLight.target.position.copy(controls.target);
      poseGizmoRef.current?.update(activeCamera);
      renderer.render(scene, activeCamera);
      navigationCube.render(renderer);
      animationFrameId = requestAnimationFrame(animate);
    }
    animate();

    return () => {
      cancelAnimationFrame(animationFrameId);
      resizeObserver.disconnect();
      controls.dispose();
      navigationCube.dispose();
      removePointCloud(scene, pointCloudRef.current);
      pointMaterialRef.current?.dispose();
      renderer.dispose();
      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }

      sceneRef.current = null;
      rendererRef.current = null;
      renderCameraRef.current = null;
      perspectiveCameraRef.current = null;
      orthographicCameraRef.current = null;
      controlsRef.current = null;
      navigationCubeRef.current = null;
      pointCloudRef.current = null;
      pointMaterialRef.current = null;
      fittedDepthImageRef.current = null;
    };
  }, []);

  useEffect(() => {
    const currentCamera = renderCameraRef.current;
    const controls = controlsRef.current;
    const navigationCube = navigationCubeRef.current;
    const container = containerRef.current;
    const nextCamera =
      projectionType === "orthographic"
        ? orthographicCameraRef.current
        : perspectiveCameraRef.current;

    if (
      !currentCamera ||
      !controls ||
      !navigationCube ||
      !container ||
      !nextCamera
    ) {
      return;
    }
    if (currentCamera === nextCamera) {
      return;
    }

    copyViewerCameraView(
      currentCamera,
      nextCamera,
      controls.target,
      Math.max(container.clientWidth, 1),
      Math.max(container.clientHeight, 1),
    );
    renderCameraRef.current = nextCamera;
    controls.setCamera(nextCamera);
    controls.setGizmosVisible(false);
    navigationCube.setMainCamera(nextCamera);
  }, [projectionType]);

  // 姿勢とCADが利用可能になったとき、または注目対象が変わったときだけ自動選択する。
  useEffect(() => {
    setNavigationFrame(objectFrameAvailable ? "object" : "camera");
  }, [activeInstanceId, objectFrameAvailable]);

  useEffect(() => {
    const navigationCube = navigationCubeRef.current;
    if (!navigationCube) return;
    // OpenCVのカメラ座標をThree.js座標へ変換し、物体座標では姿勢の回転も適用する。
    const rotation =
      navigationFrame === "object" && objectFrameAvailable && pose
        ? new THREE.Quaternion().setFromRotationMatrix(poseToThreeMatrix(pose))
        : new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(1, 0, 0),
            Math.PI,
          );
    navigationCube.setFrameRotation(rotation);
  }, [navigationFrame, objectFrameAvailable, pose]);

  // 深度画像、カメラ、Strideの変更時だけ点群Geometryを入れ替える。
  // ArcballControlsは作り直さないため、現在の視点は変わらない。
  useEffect(() => {
    const scene = sceneRef.current;
    const renderCamera = renderCameraRef.current;
    const controls = controlsRef.current;
    if (!scene || !renderCamera || !controls) {
      return;
    }

    normalWorkerRef.current?.terminate();
    normalWorkerRef.current = null;
    removePointCloud(scene, pointCloudRef.current);
    pointCloudRef.current = null;

    if (!importedCloud && (!usableDepth || !camera)) {
      fittedDepthImageRef.current = null;
      setPointCount(0);
      return;
    }

    const pointCloud = importedCloud
      ? createImportedPointCloudGeometry(
          importedCloud,
          depthScaleMm,
          stride,
          colorMode === "image",
        )
      : createPointCloudGeometry(usableDepth!, camera!, depthScaleMm, stride);
    if (colorMode === "normal") {
      const positions = pointCloud.geometry.getAttribute("position")
        .array as Float32Array;
      pointCloud.geometry.setAttribute(
        "color",
        new THREE.BufferAttribute(
          new Float32Array(positions.length).fill(0.5),
          3,
        ),
      );
      const worker = new Worker(
        new URL("./pointCloudNormalWorker.ts", import.meta.url),
        { type: "module" },
      );
      const copy = positions.slice();
      worker.onmessage = (event: MessageEvent<Float32Array>) => {
        pointCloud.geometry.setAttribute(
          "color",
          new THREE.BufferAttribute(event.data, 3),
        );
        worker.terminate();
      };
      worker.onerror = () => worker.terminate();
      worker.postMessage(copy, [copy.buffer]);
      normalWorkerRef.current = worker;
    } else if (colorMode === "image" && !importedCloud?.colors) {
      const positions = pointCloud.geometry.getAttribute("position")
        .array as Float32Array;
      const colors = new Float32Array(positions.length).fill(0.5);
      if (
        colorImage &&
        camera &&
        camera.imageSize.width === colorImage.width &&
        camera.imageSize.height === colorImage.height &&
        (!usableDepth ||
          importedCloud ||
          (usableDepth.width === colorImage.width &&
            usableDepth.height === colorImage.height))
      ) {
        for (let i = 0; i < positions.length; i += 3) {
          const color = imagePointColor(
            positions[i],
            -positions[i + 1],
            -positions[i + 2],
            camera,
            colorImage,
            Boolean(importedCloud),
          );
          if (color) colors.set(color, i);
        }
      }
      pointCloud.geometry.setAttribute(
        "color",
        new THREE.BufferAttribute(colors, 3),
      );
    }
    const fittedSource = importedCloud ?? usableDepth;
    const pointMaterial =
      pointMaterialRef.current ??
      new THREE.PointsMaterial({
        size: pointSizeRef.current,
        vertexColors: true,
        sizeAttenuation: false,
      });
    const points = new THREE.Points(pointCloud.geometry, pointMaterial);
    scene.add(points);
    pointCloudRef.current = points;
    pointMaterialRef.current = pointMaterial;
    setPointCount(pointCloud.pointCount);

    // 初回と別の深度ファイルを選択したときだけ、点群全体が収まる視点にする。
    if (fittedDepthImageRef.current !== fittedSource) {
      const box = pointCloud.geometry.boundingBox;
      if (box) {
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const distance = Math.max(size.x, size.y, size.z, 1) * 1.25;
        renderCamera.position.set(
          center.x + distance,
          center.y + distance * 0.65,
          center.z + distance,
        );
        controls.target.copy(center);
        renderCamera.lookAt(center);
        if (renderCamera instanceof THREE.OrthographicCamera) {
          const container = containerRef.current;
          if (container) {
            fitOrthographicCamera(
              renderCamera,
              size,
              Math.max(container.clientWidth, 1),
              Math.max(container.clientHeight, 1),
            );
          }
        }
        // 自動配置後のカメラ状態とトラックボール半径を操作系へ反映する。
        controls.setCamera(renderCamera);
        controls.setGizmosVisible(false);
        fittedDepthImageRef.current = fittedSource;
      }
    }
    return () => {
      normalWorkerRef.current?.terminate();
      normalWorkerRef.current = null;
    };
  }, [
    camera,
    usableDepth,
    importedCloud,
    depthScaleMm,
    stride,
    colorMode,
    colorImage,
  ]);

  // 点の見かけの大きさだけを更新する。Geometryと視点は維持する。
  useEffect(() => {
    const pointMaterial = pointMaterialRef.current;
    pointSizeRef.current = pointSize;
    if (!pointMaterial) {
      return;
    }
    pointMaterial.size = pointSize;
    pointMaterial.needsUpdate = true;
  }, [pointSize]);

  // CADはURLが変わったときだけ読み込む。姿勢変更中にGLBを再読込しない。
  useEffect(() => {
    const scene = sceneRef.current;
    const renderer = rendererRef.current;
    const controls = controlsRef.current;
    if (!scene || !renderer || !controls || !cadModelUrl) {
      return;
    }

    const poseRoot = new THREE.Group();
    poseRoot.matrixAutoUpdate = false;
    const currentPose = poseRef.current;
    if (currentPose) {
      poseRoot.matrix.copy(poseToThreeMatrix(currentPose));
    }
    poseRoot.visible = Boolean(currentPose);
    poseRoot.matrixWorldNeedsUpdate = true;
    scene.add(poseRoot);
    poseRootRef.current = poseRoot;
    cadLocalCenterRef.current = null;
    hasCenteredCadRef.current = false;

    let loadedCad: THREE.Object3D | null = null;
    let isActive = true;
    const loader = new CadModelLoader();
    loader.load(
      cadModelUrl,
      (gltf) => {
        if (!isActive) {
          disposeObject(gltf.scene);
          return;
        }

        gltf.scene.traverse((child) => {
          if (!(child instanceof THREE.Mesh)) {
            return;
          }
          const originalMaterials = Array.isArray(child.material)
            ? child.material
            : [child.material];
          const overlayMaterials = originalMaterials.map((material) => {
            const cloned = material;
            cloned.transparent = true;
            cloned.opacity = overlayOpacityRef.current;
            cloned.depthWrite = false;
            return cloned;
          });
          child.material = Array.isArray(child.material)
            ? overlayMaterials
            : overlayMaterials[0];
        });

        // poseRootを親にする前に、CAD内で固定されたbbox中心を一度だけ求める。
        // ワールドAABB中心を毎回求めると、形状によっては回転中に中心が動いてしまう。
        gltf.scene.updateMatrixWorld(true);
        const localBounds = new THREE.Box3().setFromObject(gltf.scene, true);
        if (localBounds.isEmpty()) {
          console.error("Point-cloud CAD has no mesh bounds.");
          disposeObject(gltf.scene);
          return;
        }

        const localCenter = localBounds.getCenter(new THREE.Vector3());
        loadedCad = gltf.scene;
        poseRoot.add(loadedCad);
        cadLocalCenterRef.current = localCenter;
        setLoadedCadUrl(cadModelUrl);

        const gizmo = new ScreenSpacePoseGizmo({
          scene,
          domElement: renderer.domElement,
          controls,
          getCamera: () => renderCameraRef.current,
          poseRoot,
          localCenter,
          onPoseChange: (nextPose) => onPoseChangeRef.current(nextPose),
        });
        gizmo.setEnabled(poseRoot.visible);
        poseGizmoRef.current = gizmo;

        const renderCamera = renderCameraRef.current;
        if (poseRoot.visible && renderCamera && !hasCenteredCadRef.current) {
          centerViewerOnCad(poseRoot, localCenter, controls, renderCamera);
          hasCenteredCadRef.current = true;
        }
      },
      undefined,
      (error) => {
        console.error("Failed to load point-cloud CAD overlay:", error);
      },
    );

    return () => {
      isActive = false;
      setLoadedCadUrl((current) => (current === cadModelUrl ? null : current));
      poseGizmoRef.current?.dispose();
      poseGizmoRef.current = null;
      scene.remove(poseRoot);
      if (loadedCad) {
        disposeObject(loadedCad);
      }
      if (poseRootRef.current === poseRoot) {
        poseRootRef.current = null;
        cadLocalCenterRef.current = null;
      }
    };
  }, [cadModelUrl]);

  // 「Show all poses」が有効なとき、非アクティブなCADを薄く表示する。
  // 操作ギズモは従来どおりアクティブなCADだけに付ける。
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) {
      return;
    }
    const otherPoseRoots = otherPoseRootsRef.current;

    otherPoseRoots.forEach((root) => {
      scene.remove(root);
      disposeObject(root);
    });
    otherPoseRoots.clear();

    let isActive = true;
    const loader = new CadModelLoader();

    otherPoseInstances.forEach((instance) => {
      const poseRoot = new THREE.Group();
      poseRoot.matrixAutoUpdate = false;
      poseRoot.matrix.copy(poseToThreeMatrix(instance.pose));
      poseRoot.matrixWorldNeedsUpdate = true;
      scene.add(poseRoot);
      otherPoseRoots.set(instance.id, poseRoot);

      loader.load(
        instance.cadModelUrl,
        (gltf) => {
          if (!isActive) {
            disposeObject(gltf.scene);
            return;
          }
          gltf.scene.traverse((child) => {
            if (!(child instanceof THREE.Mesh)) {
              return;
            }
            const sourceMaterials = Array.isArray(child.material)
              ? child.material
              : [child.material];
            const overlayMaterials = sourceMaterials.map((material) => {
              const cloned = material;
              cloned.transparent = true;
              cloned.opacity = showAllPoses
                ? overlayOpacityRef.current
                : Math.min(overlayOpacityRef.current, 0.24);
              cloned.depthWrite = false;
              return cloned;
            });
            child.material = Array.isArray(child.material)
              ? overlayMaterials
              : overlayMaterials[0];
          });

          if (showAllPoses) {
            const box = new THREE.Box3().setFromObject(gltf.scene, true);
            const size = box.getSize(new THREE.Vector3());
            const maxSize = Math.max(size.x, size.y, size.z);
            const axes = new THREE.AxesHelper(maxSize * 0.5);
            axes.setColors(0xff0000, 0x00ff00, 0x0000ff);
            poseRoot.add(axes);
          }
          poseRoot.add(gltf.scene);
        },
        undefined,
        (error) => {
          console.error("Failed to load an inactive point-cloud CAD:", error);
        },
      );
    });

    return () => {
      isActive = false;
      otherPoseRoots.forEach((root) => {
        scene.remove(root);
        disposeObject(root);
      });
      otherPoseRoots.clear();
    };
    // URL構成が変わったときだけモデルを読み直す。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [otherPoseModelKey]);

  // CADの面だけを更新し、座標軸やギズモの透明度は変更しない。
  useEffect(() => {
    const update = (root: THREE.Object3D | null, opacity: number) => {
      root?.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        const materials = Array.isArray(child.material)
          ? child.material
          : [child.material];
        materials.forEach((material) => {
          material.opacity = opacity;
        });
      });
    };
    update(poseRootRef.current, overlayOpacity);
    otherPoseRootsRef.current.forEach((root) =>
      update(
        root,
        showAllPoses ? overlayOpacity : Math.min(overlayOpacity, 0.24),
      ),
    );
  }, [overlayOpacity, showAllPoses]);

  // 非アクティブな姿勢の数値変更は、読み込み済みCADの行列だけへ反映する。
  useEffect(() => {
    otherPoseInstances.forEach((instance) => {
      const root = otherPoseRootsRef.current.get(instance.id);
      if (!root) {
        return;
      }
      root.matrix.copy(poseToThreeMatrix(instance.pose));
      root.matrixWorldNeedsUpdate = true;
    });
  }, [otherPoseInstances]);

  // Reactの姿勢stateが変わったら、読み込み済みCADの行列だけを更新する。
  useEffect(() => {
    const poseRoot = poseRootRef.current;
    if (!poseRoot) {
      return;
    }

    poseRoot.visible = Boolean(pose);
    poseGizmoRef.current?.setEnabled(Boolean(pose));
    if (!pose) {
      // 対応点変更などでPnP姿勢が無効になった後は、次のPnP結果を初回表示として扱う。
      hasCenteredCadRef.current = false;
      return;
    }

    poseRoot.matrix.copy(poseToThreeMatrix(pose));
    poseRoot.matrixWorldNeedsUpdate = true;

    const localCenter = cadLocalCenterRef.current;
    const controls = controlsRef.current;
    if (!localCenter || !controls) {
      return;
    }

    if (!hasCenteredCadRef.current) {
      const renderCamera = renderCameraRef.current;
      if (renderCamera) {
        // 最初のPnP表示だけは、CAD中心が画面中央に来るようカメラごと移動する。
        centerViewerOnCad(poseRoot, localCenter, controls, renderCamera);
        hasCenteredCadRef.current = true;
      }
      return;
    }

    // ギズモや深度補正で姿勢が変わった後は、NavigationCubeの回転中心だけ追従させる。
    syncControlsTargetToCad(poseRoot, localCenter, controls);
  }, [pose]);

  const statusMessage = !depthFile
    ? "No image selected."
    : isLoading
      ? "Loading depth or point cloud…"
      : (errorMessage ??
        sizeError ??
        (importedCloud
          ? projectedDepth.error
          : !camera
            ? "Loading camera intrinsics…"
            : !depthImage
              ? "Select a depth PNG/TIFF or point cloud PLY/PCD."
              : !imageSize
                ? "Waiting for the RGB image."
                : !depthStatistics
                  ? "The depth image contains no finite, positive depth values."
                  : null));

  return (
    <section className="viewer-panel point-cloud-panel">
      <div className="viewer-header point-cloud-header">
        <ViewerFileHeader
          title="Point Cloud"
          fileName={depthFile?.name ?? null}
          openLabel="Open images, depth maps and point clouds"
          hideOpen
        />

        <label
          className="point-cloud-color point-cloud-control"
          title={
            importedCloud?.colors
              ? "Image uses colors from the point cloud file"
              : "Image uses colors from the selected image"
          }
        >
          Color
          <select
            value={colorMode}
            onChange={(event) =>
              setColorMode(event.target.value as PointColorMode)
            }
          >
            <option value="depth">Depth</option>
            <option
              value="image"
              disabled={!importedCloud?.colors && (!imageFile || !camera)}
            >
              Image
            </option>
            <option value="normal">Normal</option>
          </select>
        </label>
        <div className="viewer-details-layout">
          <div className="viewer-details-row">
            {observation && (
              <span className="image-info">
                Count: {pointCount.toLocaleString()}
              </span>
            )}
            {depthStatistics && (
              <span
                className="image-info"
                title={
                  importedCloud
                    ? "Camera Z statistics for all finite, positive point depths before downsampling"
                    : "Statistics for all finite, positive depth values before downsampling"
                }
              >
                Depth (mm): min{" "}
                {formatDepthMm(depthStatistics.minValue, depthScaleMm)} · med{" "}
                {formatDepthMm(depthStatistics.medianValue, depthScaleMm)} · max{" "}
                {formatDepthMm(depthStatistics.maxValue, depthScaleMm)}
              </span>
            )}
            <label className="point-cloud-control">
              Point size
              <input
                type="range"
                min="1"
                max="5"
                step="1"
                value={pointSize}
                onChange={(event) => setPointSize(Number(event.target.value))}
              />
              {pointSize} px
            </label>
            <label className="point-cloud-control">
              Stride
              <select
                title={
                  importedCloud
                    ? "Display every Nth point; depth projection always uses all points"
                    : "1 px uses no downsampling"
                }
                value={stride}
                onChange={(event) => setStride(Number(event.target.value))}
              >
                {[1, 2, 3, 4, 6].map((value) => (
                  <option key={value} value={value}>
                    {value}{" "}
                    {importedCloud ? (value === 1 ? "point" : "points") : "px"}
                  </option>
                ))}
              </select>
            </label>
            <label className="point-cloud-control">
              mm/value
              <input
                className="depth-scale-input"
                disabled={!depthFile}
                type="number"
                min="0.000001"
                step="any"
                title="Millimeters per stored value: 1 for mm, 1000 for m, 0.1 for 0.1 mm units"
                value={depthScaleMm}
                onChange={(event) => {
                  const nextValue = Number(event.target.value);
                  if (Number.isFinite(nextValue) && nextValue > 0) {
                    onDepthScaleChange(nextValue);
                  }
                }}
              />
            </label>
          </div>
          <div className="point-cloud-view-options">
            <label className="projection-control">
              Projection
              <select
                value={projectionType}
                onChange={(event) =>
                  setProjectionType(event.target.value as ProjectionType)
                }
              >
                <option value="orthographic">Orthographic</option>
                <option value="perspective">Perspective</option>
              </select>
            </label>
            <label className="projection-control">
              Navigation cube
              <select
                value={objectFrameAvailable ? navigationFrame : "camera"}
                onChange={(event) =>
                  setNavigationFrame(event.target.value as "camera" | "object")
                }
              >
                <option value="camera">Camera</option>
                <option value="object" disabled={!objectFrameAvailable}>
                  Object
                </option>
              </select>
            </label>
            <label className="overlay-opacity point-cloud-overlay">
              Overlay
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={overlayOpacity}
                onChange={(event) =>
                  setOverlayOpacity(Number(event.target.value))
                }
              />
              {overlayOpacity.toFixed(2)}
            </label>
          </div>
        </div>
      </div>

      <div ref={containerRef} className="viewer-content point-cloud-viewer">
        {statusMessage && (
          <p className="point-cloud-message">{statusMessage}</p>
        )}
      </div>
    </section>
  );
}

export default PointCloudViewer;
