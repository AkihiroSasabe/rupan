import { useEffect, useRef } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";
import type { Camera, Pose } from "./types";

type CadOverlayProps = {
  camera: Camera;
  pose: Pose;
  imageWidth: number;
  imageHeight: number;
  opacity: number;
  showAxes: boolean;
  showAxisLines: boolean;
  cadModelUrl: string;
};

function CadOverlay({
  camera,
  pose,
  imageWidth,
  imageHeight,
  opacity,
  showAxes,
  showAxisLines,
  cadModelUrl,
}: CadOverlayProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const poseRootRef = useRef<THREE.Group | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const materialsRef = useRef<THREE.Material[]>([]);
  const axesHelperRef = useRef<THREE.AxesHelper | null>(null);
  const coordinateFrameRef = useRef<THREE.Mesh | null>(null);
  const opacityRef = useRef(opacity);
  const showAxesRef = useRef(showAxes);
  const showAxisLinesRef = useRef(showAxisLines);

  // 非同期読込が完了する前に切り替えられても、最新の表示状態を使う。
  useEffect(() => {
    showAxesRef.current = showAxes;
    showAxisLinesRef.current = showAxisLines;

    if (axesHelperRef.current) {
      axesHelperRef.current.visible = showAxisLines;
    }

    if (coordinateFrameRef.current) {
      coordinateFrameRef.current.visible = showAxes;
    }
  }, [showAxes, showAxisLines]);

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

    // OverlayのrenderCameraはRGBカメラと同じ位置である原点に固定されている。
    // その位置からCAD中心へ向けて主光を当て、どの姿勢でも手前側の形状を確認しやすくする。
    const directionalLight = new THREE.DirectionalLight(0xffffff, 2.0);
    directionalLight.position.copy(renderCamera.position);
    scene.add(directionalLight);

    // Pose transformation root
    const poseRoot = new THREE.Group();
    poseRoot.matrixAutoUpdate = false;
    scene.add(poseRoot);
    poseRootRef.current = poseRoot;
    // CADビューアーと同じCADを読み込む。
    const loader = new GLTFLoader();
    const coordinateFrameLoader = new PLYLoader();
    loader.load(
      cadModelUrl,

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

            cloned.opacity = opacityRef.current;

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

        // CadViewerと同じく、CADの最大辺の半分を座標軸の長さにする。
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const maxSize = Math.max(size.x, size.y, size.z);

        // CAD中心はposeRootの子にすることで、PnP姿勢とともに移動・回転する。
        // 平行光はRGBカメラ位置からこの点へ向ける。
        const lightTarget = new THREE.Object3D();
        lightTarget.position.copy(box.getCenter(new THREE.Vector3()));
        poseRoot.add(lightTarget);
        directionalLight.target = lightTarget;

        const axes = new THREE.AxesHelper(maxSize * 0.5);
        // AxesHelperの途中だけ明るくなる補間色を使わず、軸全体を原色にする。
        axes.setColors(0xff0000, 0x00ff00, 0x0000ff);
        axes.visible = showAxisLinesRef.current;

        // 軸とCADは同じobject座標系に置き、poseRootでPnP姿勢をまとめて適用する。
        poseRoot.add(model);
        poseRoot.add(axes);
        axesHelperRef.current = axes;

        // Open3Dで作成したCoordinate Frameメッシュは、元のsize=1をCAD viewerと
        // 同じ軸長（CAD最大辺の半分）へ拡大して配置する。
        coordinateFrameLoader.load(
          "/models/open3d_coordinate_frame.ply",
          (geometry) => {
            // Open3DのPLYは位置をFloat64（double）で保存する。
            // WebGLはFloat64の頂点属性を描画できないため、Float32へ変換する。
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

            // Open3D由来のFloat64法線も使わず、Float32の位置から再計算する。
            geometry.deleteAttribute("normal");
            geometry.computeVertexNormals();

            const material = new THREE.MeshStandardMaterial({
              vertexColors: geometry.hasAttribute("color"),
              roughness: 0.65,
              metalness: 0,
              // transparent: true により、座標軸を透明物体グループへ入れる。
              // CADも透明物体グループであり、renderOrderが大きい座標軸をCADの後に描画できる。
              // opacity: 1 に固定するため、見た目は半透明にならない。
              transparent: true,
              opacity: 1,
              // depthTest: true は、座標軸の手前にある面だけを描く設定。
              // depthWrite: true は、描いた面の奥行きを記録する設定。
              // この2つにより、座標軸同士はポリゴンの並び順ではなく実際の奥行きどおりに隠し合う。
              // CADはdepthWrite=falseなので、座標軸はCADの上に表示される。
              depthTest: true,
              depthWrite: true,
            });
            const coordinateFrame = new THREE.Mesh(geometry, material);
            coordinateFrame.scale.setScalar(maxSize * 0.5);
            coordinateFrame.visible = showAxesRef.current;
            // CAD（renderOrder=0）より後に描画する。
            coordinateFrame.renderOrder = 1;

            poseRoot.add(coordinateFrame);
            coordinateFrameRef.current = coordinateFrame;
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

      const axesHelper = axesHelperRef.current;
      if (axesHelper) {
        axesHelper.geometry.dispose();
        const axisMaterials = Array.isArray(axesHelper.material)
          ? axesHelper.material
          : [axesHelper.material];
        axisMaterials.forEach((material) => {
          material.dispose();
        });
      }
      axesHelperRef.current = null;

      const coordinateFrame = coordinateFrameRef.current;
      if (coordinateFrame) {
        coordinateFrame.geometry.dispose();
        const frameMaterials = Array.isArray(coordinateFrame.material)
          ? coordinateFrame.material
          : [coordinateFrame.material];
        frameMaterials.forEach((material) => {
          material.dispose();
        });
      }
      coordinateFrameRef.current = null;

      renderer.dispose();

      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }

      poseRootRef.current = null;
      cameraRef.current = null;
    };
  }, [cadModelUrl]);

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
    opacityRef.current = opacity;
    materialsRef.current.forEach((material) => {
      material.opacity = opacity;
      material.needsUpdate = true;
    });
  }, [opacity]);

  return <div ref={containerRef} className="cad-overlay" />;
}

export default CadOverlay;
