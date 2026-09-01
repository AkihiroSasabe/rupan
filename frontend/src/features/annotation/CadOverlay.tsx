import { useEffect, useRef } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Camera, Pose } from "./types";

type CadOverlayProps = {
  camera: Camera;
  pose: Pose;
  imageWidth: number;
  imageHeight: number;
  opacity: number;
};

function CadOverlay({
  camera,
  pose,
  imageWidth,
  imageHeight,
  opacity,
}: CadOverlayProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const poseRootRef = useRef<THREE.Group | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const materialsRef = useRef<THREE.Material[]>([]);

  // (1) Three.js sceneの初期化
  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const measuredContainer = container;

    // Transparent scene
    const scene = new THREE.Scene();

    // Camera
    // projectionMatrix は後から
    // OpenCV intrinsics を使って上書きする。
    const renderCamera = new THREE.PerspectiveCamera();
    renderCamera.position.set(0, 0, 0);
    renderCamera.rotation.set(0, 0, 0);
    renderCamera.updateMatrixWorld(true);

    cameraRef.current = renderCamera;

    // Transparent WebGL canvas
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
    });

    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(window.devicePixelRatio);
    container.appendChild(renderer.domElement);

    // Lighting
    const ambientLight = new THREE.AmbientLight(0xffffff, 1.5);
    scene.add(ambientLight);
    const directionalLight = new THREE.DirectionalLight(0xffffff, 2.0);
    directionalLight.position.set(1, 1, 1);
    scene.add(directionalLight);

    // Pose transformation root
    const poseRoot = new THREE.Group();
    poseRoot.matrixAutoUpdate = false;
    scene.add(poseRoot);
    poseRootRef.current = poseRoot;
    // Load the same CAD model
    const loader = new GLTFLoader();
    loader.load(
      "/models/sample.glb",

      (gltf) => {
        const model = gltf.scene;
        //
        // Overlay用materialは
        // CadViewerとは独立させる。
        //
        model.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) {
            return;
          }

          const originalMaterials = Array.isArray(object.material)
            ? object.material
            : [object.material];

          const overlayMaterials = originalMaterials.map((material) => {
            const cloned = material.clone();

            cloned.transparent = true;

            cloned.opacity = opacity;

            //
            // 半透明CADで奥側が
            // 不自然に隠れすぎるのを
            // 避けるため。
            //
            cloned.depthWrite = false;

            materialsRef.current.push(cloned);

            return cloned;
          });

          object.material = Array.isArray(object.material)
            ? overlayMaterials
            : overlayMaterials[0];
        });

        poseRoot.add(model);
      },

      undefined,

      (error) => {
        console.error("Failed to load overlay GLB:", error);
      },
    );

    // Resize
    function resize() {
      const width = measuredContainer.clientWidth;

      const height = measuredContainer.clientHeight;

      if (width === 0 || height === 0) {
        return;
      }

      renderer.setSize(width, height, false);
    }

    resize();

    const resizeObserver = new ResizeObserver(resize);

    resizeObserver.observe(container);

    // Render loop
    let animationFrameId: number;

    function animate() {
      renderer.render(scene, renderCamera);

      animationFrameId = requestAnimationFrame(animate);
    }

    animate();

    return () => {
      cancelAnimationFrame(animationFrameId);

      resizeObserver.disconnect();

      materialsRef.current.forEach((material) => {
        material.dispose();
      });

      materialsRef.current = [];

      renderer.dispose();

      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }

      poseRootRef.current = null;
      cameraRef.current = null;
    };
  }, []);

  // (2)
  //  OpenCV camera intrinsics
  //    ↓
  //  Three.js projection matrix
  useEffect(() => {
    const renderCamera = cameraRef.current;

    if (!renderCamera) {
      return;
    }
    const { fx, fy, cx, cy } = camera.intrinsics;
    const width = imageWidth;
    const height = imageHeight;
    const near = 0.001;
    const far = 1000.0;

    /*
     * OpenCV pixel coordinates:
     *
     * u = fx X/Z + cx
     * v = fy Y/Z + cy
     *
     * をThree.jsのNDCへ変換する。
     */

    renderCamera.projectionMatrix.set(
      (2 * fx) / width,
      0,
      1 - (2 * cx) / width,
      0,

      0,
      (2 * fy) / height,
      (2 * cy) / height - 1,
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
  }, [camera, imageWidth, imageHeight]);

  // (3)
  //  OpenCV Pose
  //  ↓
  //  Three.js object transform
  useEffect(() => {
    const poseRoot = poseRootRef.current;
    if (!poseRoot) {
      return;
    }
    const R = pose.rotationMatrix;
    const t = pose.translation;

    /*
     * OpenCV camera:
     *
     * +X = right
     * +Y = down
     * +Z = forward
     *
     * Three.js camera:
     *
     * +X = right
     * +Y = up
     * -Z = forward
     *
     * よって
     * 対角行列（diagonal matrix）
     * C = diag(1, -1, -1)
     * を左から掛ける。
     *
     * X_three =
     * C (R X_object + t)
     */

    // 4×4行列の各行を対応させて表示する
    // prettier-ignore
    poseRoot.matrix.set(
      R[0][0],  R[0][1],  R[0][2],  t[0],
      -R[1][0], -R[1][1], -R[1][2], -t[1],
      -R[2][0], -R[2][1], -R[2][2], -t[2],
      0, 0, 0, 1,
    );
    poseRoot.matrixWorldNeedsUpdate = true;
  }, [pose]);

  // (4) Opacity (不透明度)の変更
  useEffect(() => {
    materialsRef.current.forEach((material) => {
      material.opacity = opacity;
      material.needsUpdate = true;
    });
  }, [opacity]);

  return <div ref={containerRef} className="cad-overlay" />;
}

export default CadOverlay;
