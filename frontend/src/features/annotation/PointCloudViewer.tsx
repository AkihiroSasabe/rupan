import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import * as THREE from "three";
import { ArcballControls } from "three/examples/jsm/controls/ArcballControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

import { decodeDepthPng, type DepthImage } from "./depthPng";
import type { Camera, Pose } from "./types";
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

type PointCloudViewerProps = {
  camera: Camera | null;
  pose: Pose | null;
  cadModelUrl: string;
  onDepthSourceChange: (
    depthImage: DepthImage | null,
    depthScaleMm: number,
  ) => void;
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

function PointCloudViewer({
  camera,
  pose,
  cadModelUrl,
  onDepthSourceChange,
}: PointCloudViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const renderCameraRef = useRef<ViewerCamera | null>(null);
  const perspectiveCameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orthographicCameraRef = useRef<THREE.OrthographicCamera | null>(null);
  const controlsRef = useRef<ArcballControlsWithTarget | null>(null);
  const navigationCubeRef = useRef<NavigationCube | null>(null);
  const pointCloudRef = useRef<THREE.Points | null>(null);
  const pointMaterialRef = useRef<THREE.PointsMaterial | null>(null);
  const fittedDepthImageRef = useRef<DepthImage | null>(null);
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
    );

    const ambientLight = new THREE.AmbientLight(0xffffff, 1.8);
    scene.add(ambientLight);
    const directionalLight = new THREE.DirectionalLight(0xffffff, 1.8);
    scene.add(directionalLight);
    scene.add(directionalLight.target);

    sceneRef.current = scene;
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

  // PnP姿勢が変わったときだけ、CAD overlayを置き換える。
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !pose) {
      return;
    }

    const poseRoot = new THREE.Group();
    poseRoot.matrixAutoUpdate = false;
    const R = pose.rotationMatrix;
    const t = pose.translation;

    // CadOverlayと同じ変換で、PnPのCADを点群と共通のカメラ座標系に置く。
    poseRoot.matrix.set(
      R[0][0],
      R[0][1],
      R[0][2],
      t[0],
      -R[1][0],
      -R[1][1],
      -R[1][2],
      -t[1],
      -R[2][0],
      -R[2][1],
      -R[2][2],
      -t[2],
      0,
      0,
      0,
      1,
    );
    poseRoot.matrixWorldNeedsUpdate = true;
    scene.add(poseRoot);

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

        loadedCad = gltf.scene;
        poseRoot.add(loadedCad);

        // poseRoot には matrixAutoUpdate を無効にしたPnP変換を設定しているため、
        // バウンディングボックスを求める前に子要素までのワールド行列を明示的に更新する。
        poseRoot.updateMatrixWorld(true);

        // 読み込んだCADの全Meshを対象に、PnP姿勢を反映したワールド座標系で
        // 軸に平行なバウンディングボックスを作る。CADファイルの原点は形状中心とは
        // 限らないため、原点ではなくこのバウンディングボックスの中心を使う。
        const cadBounds = new THREE.Box3().setFromObject(loadedCad, true);

        // CADにMeshがなければバウンディングボックスは空になるので、
        // その場合は不正な中心座標をカメラ操作へ渡さず何もしない。
        if (!cadBounds.isEmpty()) {
          // 非同期のCAD読み込み中にViewerが破棄されている可能性があるため、
          // 現在有効な操作コントロールと描画カメラをrefから取り直す。
          const controls = controlsRef.current;
          const renderCamera = renderCameraRef.current;
          if (controls && renderCamera) {
            // CADのバウンディングボックス中心を、新しい注視点として取得する。
            const cadCenter = cadBounds.getCenter(new THREE.Vector3());

            // 現在の注視点からCAD中心までの平行移動量を求める。
            // カメラにもこの量を加えると、視線方向と注視点までの距離を変えずに
            // 画面中心だけをCAD中心へ移せる。
            const targetOffset = cadCenter.clone().sub(controls.target);

            // カメラを注視点と同じ量だけ平行移動する。
            renderCamera.position.add(targetOffset);

            // ナビゲーションキューブおよびArcballControlsが回転の中心として使う
            // 注視点を、CADのバウンディングボックス中心へ更新する。
            controls.target.copy(cadCenter);

            // カメラが新しい注視点を正確に向くよう、向きを再計算する。
            renderCamera.lookAt(cadCenter);

            // 更新したカメラ行列を反映し、ArcballControls内部の操作状態も同期する。
            renderCamera.updateMatrix();
            controls.setCamera(renderCamera);

            // 操作ギズモは従来どおり画面に表示しない。
            controls.setGizmosVisible(false);
          }
        }
      },
      undefined,
      (error) => {
        console.error("Failed to load point-cloud CAD overlay:", error);
      },
    );

    return () => {
      isActive = false;
      scene.remove(poseRoot);
      if (loadedCad) {
        disposeObject(loadedCad);
      }
    };
  }, [cadModelUrl, pose]);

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
          {pose && <span className="image-point-info"> PnP CAD overlay</span>}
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
              title="1 px は間引きなし"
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
            投影
            <select
              value={projectionType}
              onChange={(event) =>
                setProjectionType(event.target.value as ProjectionType)
              }
            >
              <option value="orthographic">平行</option>
              <option value="perspective">透視</option>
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
