import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import * as THREE from "three";
import { ArcballControls } from "three/examples/jsm/controls/ArcballControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

import { decodeDepthPng, type DepthImage } from "./depthPng";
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

type PointCloudViewerProps = {
  camera: Camera | null;
  pose: Pose | null;
  cadModelUrl: string;
  otherPoseInstances: PoseDisplayInstance[];
  showAllPoses: boolean;
  onDepthSourceChange: (
    depthImage: DepthImage | null,
    depthScaleMm: number,
  ) => void;
  onPoseChange: (pose: Pose) => void;
  isPoseAdjusted: boolean;
  onRestorePnp: () => void;
};

type PointCloudGeometry = {
  geometry: THREE.BufferGeometry;
  pointCount: number;
};

type DepthStatistics = {
  minValue: number;
  medianValue: number;
  maxValue: number;
};

// NavigationCubeの面順序はThree.js座標の +X, -X, +Y, -Y, +Z, -Z。
// 点群では OpenCV カメラ座標 (X, Y, Z) を (X, -Y, -Z) に変換しているため、
// YとZの符号を入れ替えてカメラ座標系の軸名を表示する。
const CAMERA_COORDINATE_FACE_LABELS = [
  "+X",
  "−X",
  "−Y",
  "+Y",
  "−Z",
  "+Z",
] as const;

const DEFAULT_DEPTH_URL = "/bop/itodd/val/000001/depth_png_0p1mm/000350.png";
const DEFAULT_DEPTH_FILE_NAME = "000350.png";

function createPointCloudGeometry(
  depthImage: DepthImage,
  camera: Camera,
  depthScaleMm: number,
  stride: number,
): PointCloudGeometry {
  const { width, height, values } = depthImage;
  const { fx, fy, cx, cy } = camera.intrinsics;
  let pointCount = 0;
  let minDepth = Number.POSITIVE_INFINITY;
  let maxDepth = Number.NEGATIVE_INFINITY;

  // まず有効な点の数と、色付けに使う深度範囲を数える。
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const depthValue = values[y * width + x];
      if (depthValue === 0) {
        continue;
      }
      const depthMm = depthValue * depthScaleMm;
      minDepth = Math.min(minDepth, depthMm);
      maxDepth = Math.max(maxDepth, depthMm);
      pointCount += 1;
    }
  }

  const positions = new Float32Array(pointCount * 3);
  const colors = new Float32Array(pointCount * 3);
  const depthRange = Math.max(maxDepth - minDepth, Number.EPSILON);
  let pointIndex = 0;

  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const depthValue = values[y * width + x];
      if (depthValue === 0) {
        continue;
      }

      const depthMm = depthValue * depthScaleMm;
      const cameraX = ((x - cx) * depthMm) / fx;
      const cameraY = ((y - cy) * depthMm) / fy;

      // OpenCV座標系（Y下向き、Z前向き）をThree.js座標系へ変換する。
      positions[pointIndex * 3] = cameraX;
      positions[pointIndex * 3 + 1] = -cameraY;
      positions[pointIndex * 3 + 2] = -depthMm;

      // 手前を暖色、奥を寒色にして、形状と奥行きを読み取りやすくする。
      const normalizedDepth = (depthMm - minDepth) / depthRange;
      colors[pointIndex * 3] = 0.2 + normalizedDepth * 0.8;
      colors[pointIndex * 3 + 1] = 0.85 - normalizedDepth * 0.55;
      colors[pointIndex * 3 + 2] = 1 - normalizedDepth * 0.65;
      pointIndex += 1;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.computeBoundingBox();

  return { geometry, pointCount };
}

// 深度値ゼロを除く画像全体の統計値を求める。
// Uint16の取り得る値ごとに個数を数えることで、全画素を並べ替えずに中央値を求める。
function calculateDepthStatistics(
  depthImage: DepthImage,
): DepthStatistics | null {
  const valueCounts = new Uint32Array(65_536);
  let validCount = 0;
  let minValue = Number.POSITIVE_INFINITY;
  let maxValue = Number.NEGATIVE_INFINITY;

  depthImage.values.forEach((value) => {
    if (value === 0) {
      return;
    }
    valueCounts[value] += 1;
    validCount += 1;
    minValue = Math.min(minValue, value);
    maxValue = Math.max(maxValue, value);
  });

  if (validCount === 0) {
    return null;
  }

  const lowerMedianIndex = Math.floor((validCount - 1) / 2);
  const upperMedianIndex = Math.floor(validCount / 2);
  let cumulativeCount = 0;
  let lowerMedianValue = 0;
  let upperMedianValue = 0;

  for (let value = 1; value < valueCounts.length; value += 1) {
    cumulativeCount += valueCounts[value];
    if (cumulativeCount > lowerMedianIndex && lowerMedianValue === 0) {
      lowerMedianValue = value;
    }
    if (cumulativeCount > upperMedianIndex) {
      upperMedianValue = value;
      break;
    }
  }

  return {
    minValue,
    medianValue: (lowerMedianValue + upperMedianValue) / 2,
    maxValue,
  };
}

function disposeObject(object: THREE.Object3D) {
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) {
      return;
    }
    child.geometry.dispose();
    const materials = Array.isArray(child.material)
      ? child.material
      : [child.material];
    materials.forEach((material) => material.dispose());
  });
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
  pose,
  cadModelUrl,
  otherPoseInstances,
  showAllPoses,
  onDepthSourceChange,
  onPoseChange,
  isPoseAdjusted,
  onRestorePnp,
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
  const pointMaterialRef = useRef<THREE.PointsMaterial | null>(null);
  const fittedDepthImageRef = useRef<DepthImage | null>(null);
  const poseRootRef = useRef<THREE.Group | null>(null);
  const otherPoseRootsRef = useRef(new Map<string, THREE.Group>());
  const cadLocalCenterRef = useRef<THREE.Vector3 | null>(null);
  const poseGizmoRef = useRef<ScreenSpacePoseGizmo | null>(null);
  const poseRef = useRef(pose);
  const onPoseChangeRef = useRef(onPoseChange);
  const hasCenteredCadRef = useRef(false);
  const [depthImage, setDepthImage] = useState<DepthImage | null>(null);
  const [depthFileName, setDepthFileName] = useState(DEFAULT_DEPTH_FILE_NAME);
  const [depthScaleMm, setDepthScaleMm] = useState(0.1);
  const [stride, setStride] = useState(3);
  const [pointSize, setPointSize] = useState(2);
  const pointSizeRef = useRef(pointSize);
  const [pointCount, setPointCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [projectionType, setProjectionType] =
    useState<ProjectionType>("orthographic");
  const depthStatistics = useMemo(
    () => (depthImage ? calculateDepthStatistics(depthImage) : null),
    [depthImage],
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
    onDepthSourceChange(depthImage, depthScaleMm);
  }, [depthImage, depthScaleMm, onDepthSourceChange]);

  useEffect(() => {
    let isActive = true;

    async function loadDefaultDepth() {
      try {
        const response = await fetch(DEFAULT_DEPTH_URL);
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        const loadedDepthImage = decodeDepthPng(bytes);

        if (!isActive) {
          return;
        }
        setDepthImage(loadedDepthImage);
        setErrorMessage(null);
      } catch (error) {
        console.error("Failed to load default depth PNG:", error);
        if (isActive) {
          setDepthImage(null);
          setErrorMessage("Failed to load the default depth PNG.");
        }
      } finally {
        if (isActive) {
          setIsLoading(false);
        }
      }
    }

    void loadDefaultDepth();
    return () => {
      isActive = false;
    };
  }, []);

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
      CAMERA_COORDINATE_FACE_LABELS,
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

  // 深度画像、カメラ、Strideの変更時だけ点群Geometryを入れ替える。
  // ArcballControlsは作り直さないため、現在の視点は変わらない。
  useEffect(() => {
    const scene = sceneRef.current;
    const renderCamera = renderCameraRef.current;
    const controls = controlsRef.current;
    if (!scene || !renderCamera || !controls) {
      return;
    }

    removePointCloud(scene, pointCloudRef.current);
    pointCloudRef.current = null;

    if (!depthImage || !camera) {
      setPointCount(0);
      return;
    }

    const pointCloud = createPointCloudGeometry(
      depthImage,
      camera,
      depthScaleMm,
      stride,
    );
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
    if (fittedDepthImageRef.current !== depthImage) {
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
        fittedDepthImageRef.current = depthImage;
      }
    }
  }, [camera, depthImage, depthScaleMm, stride]);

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
    if (!scene || !renderer || !controls) {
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
    const loader = new GLTFLoader();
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
            const cloned = material.clone();
            cloned.transparent = true;
            cloned.opacity = 0.7;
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
    const loader = new GLTFLoader();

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
              const cloned = material.clone();
              cloned.transparent = true;
              cloned.opacity = showAllPoses ? 0.7 : 0.24;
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

  async function handleDepthFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }

    setIsLoading(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const loadedDepthImage = decodeDepthPng(bytes);
      setDepthImage(loadedDepthImage);
      setDepthFileName(file.name);
      setErrorMessage(null);
    } catch (error) {
      console.error("Failed to load depth PNG:", error);
      setErrorMessage(
        error instanceof Error
          ? `Failed to load depth PNG: ${error.message}`
          : "Failed to load depth PNG.",
      );
    } finally {
      setIsLoading(false);
    }
  }

  const statusMessage = isLoading
    ? "Loading depth PNG…"
    : (errorMessage ??
      (!camera
        ? "Loading camera intrinsics…"
        : !depthImage
          ? "Select a depth PNG."
          : null));

  return (
    <section className="viewer-panel">
      <div className="viewer-header point-cloud-header">
        <div className="point-cloud-header-row">
          <h2>Point Cloud</h2>
          {depthImage && (
            <span className="image-info">
              Count: {pointCount.toLocaleString()}
            </span>
          )}
          {depthStatistics && (
            <span
              className="image-info"
              title="Statistics for all non-zero depth values before downsampling"
            >
              Depth (mm): min{" "}
              {formatDepthMm(depthStatistics.minValue, depthScaleMm)} · med{" "}
              {formatDepthMm(depthStatistics.medianValue, depthScaleMm)} · max{" "}
              {formatDepthMm(depthStatistics.maxValue, depthScaleMm)}
            </span>
          )}
          {pose && (
            <>
              <span className="image-point-info">
                {isPoseAdjusted ? "Adjusted CAD pose" : "PnP CAD overlay"}
              </span>
              <span className="image-info">Center: Move · Ring: Rotate</span>
            </>
          )}
          {pose && isPoseAdjusted && (
            <button type="button" onClick={onRestorePnp}>
              Restore PnP
            </button>
          )}
        </div>

        <div className="point-cloud-header-row">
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
              title="1 px uses no downsampling"
              value={stride}
              onChange={(event) => setStride(Number(event.target.value))}
            >
              <option value={1}>1 px</option>
              <option value={2}>2 px</option>
              <option value={3}>3 px</option>
              <option value={4}>4 px</option>
              <option value={6}>6 px</option>
            </select>
          </label>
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
          <label className="point-cloud-control">
            mm/value
            <input
              className="depth-scale-input"
              type="number"
              min="0.000001"
              step="0.0001"
              value={depthScaleMm}
              onChange={(event) => {
                const nextValue = Number(event.target.value);
                if (Number.isFinite(nextValue) && nextValue > 0) {
                  setDepthScaleMm(nextValue);
                }
              }}
            />
          </label>
          <p className="image-file-name point-cloud-file-name">
            {depthFileName}
          </p>
          <label className="file-button">
            Open Depth
            <input
              type="file"
              accept="image/png,.png"
              onChange={handleDepthFileChange}
            />
          </label>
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
