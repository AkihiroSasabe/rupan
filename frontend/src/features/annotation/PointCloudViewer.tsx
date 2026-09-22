import { useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

import { decodeDepthPng, type DepthImage } from "./depthPng";
import type { Camera, Pose } from "./types";

type PointCloudViewerProps = {
  camera: Camera | null;
  pose: Pose | null;
  cadModelUrl: string;
};

type PointCloudGeometry = {
  geometry: THREE.BufferGeometry;
  pointCount: number;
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

function PointCloudViewer({
  camera,
  pose,
  cadModelUrl,
}: PointCloudViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [depthImage, setDepthImage] = useState<DepthImage | null>(null);
  const [depthFileName, setDepthFileName] = useState(DEFAULT_DEPTH_FILE_NAME);
  const [depthScaleMm, setDepthScaleMm] = useState(0.1);
  const [stride, setStride] = useState(3);
  const [pointSize, setPointSize] = useState(2);
  const [pointCount, setPointCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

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
          setErrorMessage("既定の深度PNGを読み込めませんでした。");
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

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x111827);

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    const renderCamera = new THREE.PerspectiveCamera(
      45,
      width / height,
      0.1,
      10000,
    );
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    // CSS上の表示サイズも親要素に合わせる。
    // false を渡すとCanvasの内部サイズがレイアウトサイズへ影響し、
    // ResizeObserverとの組み合わせで高さが無限に大きくなる。
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(renderCamera, renderer.domElement);
    controls.enableDamping = true;

    const ambientLight = new THREE.AmbientLight(0xffffff, 1.8);
    scene.add(ambientLight);
    const directionalLight = new THREE.DirectionalLight(0xffffff, 1.8);
    scene.add(directionalLight);
    scene.add(directionalLight.target);

    let pointGeometry: THREE.BufferGeometry | null = null;
    let pointMaterial: THREE.PointsMaterial | null = null;
    let loadedCad: THREE.Object3D | null = null;
    let isActive = true;

    if (depthImage && camera) {
      const pointCloud = createPointCloudGeometry(
        depthImage,
        camera,
        depthScaleMm,
        stride,
      );
      pointGeometry = pointCloud.geometry;
      pointMaterial = new THREE.PointsMaterial({
        size: pointSize,
        vertexColors: true,
        sizeAttenuation: false,
      });
      scene.add(new THREE.Points(pointGeometry, pointMaterial));
      setPointCount(pointCloud.pointCount);

      const box = pointGeometry.boundingBox;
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
        controls.update();
      }
    } else {
      setPointCount(0);
      renderCamera.position.set(500, 500, 500);
      controls.target.set(0, 0, 0);
      controls.update();
    }

    if (pose) {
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
        },
        undefined,
        (error) => {
          console.error("Failed to load point-cloud CAD overlay:", error);
        },
      );
    }

    const resizeObserver = new ResizeObserver(() => {
      const nextWidth = container.clientWidth;
      const nextHeight = container.clientHeight;
      if (nextWidth === 0 || nextHeight === 0) {
        return;
      }
      renderCamera.aspect = nextWidth / nextHeight;
      renderCamera.updateProjectionMatrix();
      renderer.setSize(nextWidth, nextHeight);
    });
    resizeObserver.observe(container);

    let animationFrameId: number;
    function animate() {
      controls.update();
      directionalLight.position.copy(renderCamera.position);
      directionalLight.target.position.copy(controls.target);
      renderer.render(scene, renderCamera);
      animationFrameId = requestAnimationFrame(animate);
    }
    animate();

    return () => {
      isActive = false;
      cancelAnimationFrame(animationFrameId);
      resizeObserver.disconnect();
      controls.dispose();
      pointGeometry?.dispose();
      pointMaterial?.dispose();
      if (loadedCad) {
        disposeObject(loadedCad);
      }
      renderer.dispose();
      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [camera, cadModelUrl, depthImage, depthScaleMm, pointSize, pose, stride]);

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
          ? `深度PNGを読み込めませんでした: ${error.message}`
          : "深度PNGを読み込めませんでした。",
      );
    } finally {
      setIsLoading(false);
    }
  }

  const statusMessage = isLoading
    ? "深度PNGを読み込み中…"
    : (errorMessage ??
      (!camera
        ? "カメラ内部パラメータを読み込み中です。"
        : !depthImage
          ? "深度PNGを選択してください。"
          : null));

  return (
    <section className="viewer-panel">
      <div className="viewer-header point-cloud-header">
        <div>
          <h2>Point Cloud</h2>
          {depthImage && (
            <span className="image-info">
              width={depthImage.width}, height={depthImage.height}, points=
              {pointCount.toLocaleString()}
            </span>
          )}
          {pose && <span className="image-point-info"> PnP CAD overlay</span>}
        </div>

        <div className="point-cloud-actions">
          <label className="point-cloud-control">
            点サイズ
            <input
              type="range"
              min="1"
              max="5"
              step="1"
              value={pointSize}
              onChange={(event) => setPointSize(Number(event.target.value))}
            />
            {pointSize}
          </label>
          <label className="point-cloud-control">
            間引き
            <select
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
          <p className="image-file-name">{depthFileName}</p>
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
