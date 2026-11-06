import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";

import { poseToThreeMatrix } from "./ScreenSpacePoseGizmo";
import type {
  AxisDisplayMode,
  Camera,
  PoseDisplayInstance,
} from "./types";

type CadOverlayProps = {
  camera: Camera;
  instances: PoseDisplayInstance[];
  showAllPoses: boolean;
  imageWidth: number;
  imageHeight: number;
  opacity: number;
  axisDisplayMode: AxisDisplayMode;
};

function disposeObject(object: THREE.Object3D) {
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh || child instanceof THREE.Line)) {
      return;
    }
    child.geometry.dispose();
    const materials = Array.isArray(child.material)
      ? child.material
      : [child.material];
    materials.forEach((material) => material.dispose());
  });
}

function CadOverlay({
  camera,
  instances,
  showAllPoses,
  imageWidth,
  imageHeight,
  opacity,
  axisDisplayMode,
}: CadOverlayProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rootsRef = useRef(new Map<string, THREE.Group>());
  const instanceStateRef = useRef(instances);
  const opacityRef = useRef(opacity);
  const axisDisplayModeRef = useRef(axisDisplayMode);
  const showAllPosesRef = useRef(showAllPoses);
  instanceStateRef.current = instances;
  opacityRef.current = opacity;
  axisDisplayModeRef.current = axisDisplayMode;
  showAllPosesRef.current = showAllPoses;

  // 姿勢変更だけではCADを読み直さないよう、IDとCAD URLだけを依存値にする。
  const modelKey = useMemo(
    () =>
      JSON.stringify(
        instances.map((instance) => [instance.id, instance.cadModelUrl]),
      ),
    [instances],
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const measuredContainer = container;
    const roots = rootsRef.current;

    const scene = new THREE.Scene();
    const renderCamera = new THREE.PerspectiveCamera();
    renderCamera.position.set(0, 0, 0);
    renderCamera.updateMatrixWorld(true);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(window.devicePixelRatio);
    container.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xffffff, 1.5));
    const directionalLight = new THREE.DirectionalLight(0xffffff, 2);
    directionalLight.position.set(0, 0, 0);
    directionalLight.target.position.set(0, 0, -1);
    scene.add(directionalLight);
    scene.add(directionalLight.target);

    sceneRef.current = scene;
    cameraRef.current = renderCamera;

    function resize() {
      const width = measuredContainer.clientWidth;
      const height = measuredContainer.clientHeight;
      if (width > 0 && height > 0) {
        renderer.setSize(width, height, false);
      }
    }

    resize();
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(measuredContainer);

    let animationFrameId: number;
    function animate() {
      renderer.render(scene, renderCamera);
      animationFrameId = requestAnimationFrame(animate);
    }
    animate();

    return () => {
      cancelAnimationFrame(animationFrameId);
      resizeObserver.disconnect();
      roots.forEach((root) => disposeObject(root));
      roots.clear();
      renderer.dispose();
      // 画像を繰り返し切り替えても、ブラウザの描画コンテキストを使い切らない。
      renderer.forceContextLoss();
      if (measuredContainer.contains(renderer.domElement)) {
        measuredContainer.removeChild(renderer.domElement);
      }
      sceneRef.current = null;
      cameraRef.current = null;
    };
  }, []);

  useEffect(() => {
    const renderCamera = cameraRef.current;
    if (!renderCamera) {
      return;
    }
    const { fx, fy, cx, cy } = camera.intrinsics;
    const near = 0.001;
    const far = 1000;

    // OpenCVの内部パラメータをThree.jsの射影行列へ変換する。
    renderCamera.projectionMatrix.set(
      (2 * fx) / imageWidth,
      0,
      1 - (2 * cx) / imageWidth,
      0,
      0,
      (2 * fy) / imageHeight,
      (2 * cy) / imageHeight - 1,
      0,
      0,
      0,
      -(far + near) / (far - near),
      -(2 * far * near) / (far - near),
      0,
      0,
      -1,
      0,
    );
    renderCamera.projectionMatrixInverse
      .copy(renderCamera.projectionMatrix)
      .invert();
  }, [camera, imageHeight, imageWidth]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) {
      return;
    }
    const roots = rootsRef.current;

    roots.forEach((root) => {
      scene.remove(root);
      disposeObject(root);
    });
    roots.clear();

    let isActive = true;
    const gltfLoader = new GLTFLoader();
    const coordinateFrameLoader = new PLYLoader();

    instances.forEach((instance) => {
      const poseRoot = new THREE.Group();
      poseRoot.matrixAutoUpdate = false;
      poseRoot.matrix.copy(poseToThreeMatrix(instance.pose));
      poseRoot.matrixWorldNeedsUpdate = true;
      scene.add(poseRoot);
      roots.set(instance.id, poseRoot);

      gltfLoader.load(
        instance.cadModelUrl,
        (gltf) => {
          if (!isActive) {
            disposeObject(gltf.scene);
            return;
          }

          const model = gltf.scene;
          const current = instanceStateRef.current.find(
            (item) => item.id === instance.id,
          );
          model.traverse((object) => {
            if (!(object instanceof THREE.Mesh)) {
              return;
            }
            const sourceMaterials = Array.isArray(object.material)
              ? object.material
              : [object.material];
            const overlayMaterials = sourceMaterials.map((material) => {
              const cloned = material.clone();
              cloned.transparent = true;
              cloned.opacity =
                current?.isActive || showAllPosesRef.current
                  ? opacityRef.current
                  : Math.min(opacityRef.current, 0.24);
              cloned.depthWrite = false;
              return cloned;
            });
            object.material = Array.isArray(object.material)
              ? overlayMaterials
              : overlayMaterials[0];
            object.userData.isCadOverlayMesh = true;
          });

          const box = new THREE.Box3().setFromObject(model);
          const size = box.getSize(new THREE.Vector3());
          const maxSize = Math.max(size.x, size.y, size.z);
          const axes = new THREE.AxesHelper(maxSize * 0.5);
          axes.setColors(0xff0000, 0x00ff00, 0x0000ff);
          const axisMaterials = Array.isArray(axes.material)
            ? axes.material
            : [axes.material];
          axisMaterials.forEach((material) => {
            material.transparent = true;
            material.depthTest = false;
            material.depthWrite = false;
            material.needsUpdate = true;
          });
          axes.renderOrder = 2;
          axes.visible = Boolean(
            (current?.isActive || showAllPosesRef.current) &&
            axisDisplayModeRef.current === "lines",
          );
          axes.userData.isAxisLines = true;

          poseRoot.add(model, axes);

          coordinateFrameLoader.load(
            "/models/open3d_coordinate_frame.ply",
            (geometry) => {
              if (!isActive) {
                geometry.dispose();
                return;
              }
              const position = geometry.getAttribute("position");
              if (position) {
                geometry.setAttribute(
                  "position",
                  new THREE.Float32BufferAttribute(
                    new Float32Array(position.array),
                    position.itemSize,
                  ),
                );
              }
              geometry.deleteAttribute("normal");
              geometry.computeVertexNormals();
              const material = new THREE.MeshStandardMaterial({
                vertexColors: geometry.hasAttribute("color"),
                roughness: 0.65,
                metalness: 0,
                transparent: true,
                opacity: 1,
                depthTest: true,
                depthWrite: true,
              });
              const coordinateFrame = new THREE.Mesh(geometry, material);
              coordinateFrame.scale.setScalar(maxSize * 0.5);
              coordinateFrame.renderOrder = 1;
              coordinateFrame.userData.isCoordinateFrame = true;
              poseRoot.add(coordinateFrame);

              // 非同期読込完了時点の選択状態を反映する。
              const current = instanceStateRef.current.find(
                (item) => item.id === instance.id,
              );
              coordinateFrame.visible = Boolean(
                (current?.isActive || showAllPosesRef.current) &&
                axisDisplayModeRef.current === "mesh",
              );
            },
            undefined,
            (error) => {
              console.error("Failed to load Open3D coordinate frame:", error);
            },
          );
        },
        undefined,
        (error) => {
          console.error("Failed to load overlay GLB:", error);
        },
      );
    });

    return () => {
      isActive = false;
      roots.forEach((root) => {
        scene.remove(root);
        disposeObject(root);
      });
      roots.clear();
    };
    // modelKeyはCAD構成だけを表し、姿勢変更による再読込を避ける。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelKey]);

  useEffect(() => {
    instances.forEach((instance) => {
      const root = rootsRef.current.get(instance.id);
      if (!root) {
        return;
      }
      root.matrix.copy(poseToThreeMatrix(instance.pose));
      root.matrixWorldNeedsUpdate = true;

      root.traverse((object) => {
        if (object.userData.isCadOverlayMesh && object instanceof THREE.Mesh) {
          const materials = Array.isArray(object.material)
            ? object.material
            : [object.material];
          materials.forEach((material) => {
            material.opacity =
              instance.isActive || showAllPoses
                ? opacity
                : Math.min(opacity, 0.24);
            material.needsUpdate = true;
          });
        }
        if (object.userData.isAxisLines) {
          object.visible =
            (instance.isActive || showAllPoses) && axisDisplayMode === "lines";
        }
        if (object.userData.isCoordinateFrame) {
          object.visible =
            (instance.isActive || showAllPoses) && axisDisplayMode === "mesh";
        }
      });
    });
  }, [axisDisplayMode, instances, opacity, showAllPoses]);

  return <div ref={containerRef} className="cad-overlay" />;
}

export default CadOverlay;
