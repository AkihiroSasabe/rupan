import { useEffect, useMemo, useRef, useState } from "react";

// Three.js本体。3D空間、カメラ、光、形状などを作る機能
// "import * as THREE" は Three.js由来の機能だと分かりやすくする書き方
import * as THREE from "three";

// Three.jsで、マウス操作で3Dビューを回転・拡大縮小・移動できるようにする追加機能（addon）
import { ArcballControls } from "three/examples/jsm/controls/ArcballControls.js";

// CADの形式と単位を統一して読み込む共通処理
import { CadModelLoader, disposeCadObject } from "./cadModelResources";

// Three.jsで3D空間に番号を表示するための追加機能（addon）
import {
  CSS2DObject,
  CSS2DRenderer,
} from "three/examples/jsm/renderers/CSS2DRenderer.js";

import type { CadPointOption, LinkedCorrespondence, Point3 } from "./types";
import { cadViewerMarkers } from "./cadMarkers";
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
import ViewerFileHeader from "./ViewerFileHeader";
import { cadModelLabels, type CadModel } from "./cadLibrary";
import { createCadShadingController, type CadShadingMode } from "./cadShading";

// props とは、 properties の略で、
// React コンポーネントに親から渡す「入力値・設定」のこと
type CadViewerProps = {
  point: Point3 | null;
  isPointReadOnly: boolean;
  cadPoints: CadPointOption[];
  correspondences: LinkedCorrespondence[];
  editingCorrespondence: LinkedCorrespondence | null;
  cadModelUrl: string | null;
  cadModels: CadModel[];
  selectedCadModelId: string;
  canSelectCadModel: boolean;
  onSelectCadModel: (id: string) => void;
  onOpenCadLibrary: () => void;
  isPointSelectionEnabled: boolean;
  onPointChange: (point: Point3) => void;
  onCadPointSelect: (id: string) => void;
};

type CadBounds = {
  min: Point3;
  max: Point3;
  size: Point3;
};

type PointInputValues = Record<keyof Point3, string>;

function pointToInputValues(point: Point3 | null): PointInputValues {
  return {
    x: point?.x.toFixed(4) ?? "",
    y: point?.y.toFixed(4) ?? "",
    z: point?.z.toFixed(4) ?? "",
  };
}

function CadViewer({
  point,
  isPointReadOnly,
  cadPoints,
  correspondences,
  editingCorrespondence,
  cadModelUrl,
  cadModels,
  selectedCadModelId,
  canSelectCadModel,
  onSelectCadModel,
  onOpenCadLibrary,
  isPointSelectionEnabled,
  onPointChange,
  onCadPointSelect,
}: CadViewerProps) {
  const modelLabels = useMemo(() => cadModelLabels(cadModels), [cadModels]);
  const [modelError, setModelError] = useState<string | null>(null);
  const [shadingMode, setShadingMode] = useState<CadShadingMode>("flat");
  const shadingModeRef = useRef(shadingMode);
  shadingModeRef.current = shadingMode;
  const shadingControllerRef = useRef<ReturnType<
    typeof createCadShadingController
  > | null>(null);
  const isPlyModel =
    cadModels.find((model) => model.id === selectedCadModelId)?.format ===
    "ply";
  // useRef は useState と違って、値を書き換えても画面の再描画を起こさない「参照・保持用」の変数
  //
  // React Component内の実際の <div> をThree.jsから触るための参照
  const containerRef = useRef<HTMLDivElement | null>(null);

  // 読み込んだCADの3Dモデル（THREE.Object3D）を保持するためのもの
  // 再レンダリングしても値が消えず、モデルの位置変更などに使える。
  const modelRef = useRef<THREE.Object3D | null>(null);

  // 登録済みCorrespondence marker群
  const markerGroupRef = useRef<THREE.Group | null>(null);

  const currentMarkerRef = useRef<THREE.Group | null>(null);
  const renderCameraRef = useRef<ViewerCamera | null>(null);
  const perspectiveCameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orthographicCameraRef = useRef<THREE.OrthographicCamera | null>(null);
  const controlsRef = useRef<ArcballControlsWithTarget | null>(null);
  const navigationCubeRef = useRef<NavigationCube | null>(null);
  const [projectionType, setProjectionType] =
    useState<ProjectionType>("orthographic");
  const isPointSelectionEnabledRef = useRef(isPointSelectionEnabled);
  isPointSelectionEnabledRef.current = isPointSelectionEnabled;
  const onCadPointSelectRef = useRef(onCadPointSelect);
  onCadPointSelectRef.current = onCadPointSelect;

  // markerの大きさ調整用
  const modelSizeRef = useRef<number>(1);

  // CADモデル全体の座標範囲をヘッダーへ表示するための状態
  const [cadBounds, setCadBounds] = useState<CadBounds | null>(null);
  // 数値入力の途中で空欄や小数点だけになっても編集を続けられるよう、文字列で保持する。
  const [pointInputValues, setPointInputValues] = useState<PointInputValues>(
    () => pointToInputValues(point),
  );
  const activePointInputAxisRef = useRef<keyof Point3 | null>(null);

  useEffect(() => {
    const nextValues = pointToInputValues(point);
    setPointInputValues((current) => {
      const activeAxis = activePointInputAxisRef.current;
      return activeAxis
        ? { ...nextValues, [activeAxis]: current[activeAxis] }
        : nextValues;
    });
  }, [point]);

  function handlePointInputChange(axis: keyof Point3, value: string) {
    setPointInputValues((current) => ({ ...current, [axis]: value }));
    if (!point) {
      return;
    }

    const inputValue = value.trim();
    const coordinate = Number(inputValue);
    if (inputValue === "" || !Number.isFinite(coordinate)) {
      return;
    }

    onPointChange({ ...point, [axis]: coordinate });
  }

  function finishPointInput(axis: keyof Point3) {
    activePointInputAxisRef.current = null;
    if (!point) {
      return;
    }

    setPointInputValues((current) => ({
      ...current,
      [axis]: point[axis].toFixed(4),
    }));
  }

  /*
   * Three.js sceneの初期化。
   *
   * Scene / Camera / Renderer / ArcballControls /
   * GLB / Raycasterなどはここで一度だけ作る。
   */
  // useEffect() の構文
  // useEffect(() => {
  //   // Three.js の初期化・イベント設定・描画開始
  //   return () => {
  //     // 後始末
  //   };
  // }, [onPointChange]);
  //
  // 3つのuseEffect()
  // 1. Three.js全体の初期化・終了処理
  // 2. 現在選択中のCAD点と、赤色markerの同期
  // 3. correspondences[]と、登録済みmarker群(青色marker・番号ラベル)の同期
  useEffect(() => {
    // Three.js の Canvas を配置する DOM 要素を取得
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const measuredContainer = container;
    // 3D モデル、ライト、マーカーを配置する空間
    setModelError(null);
    if (!cadModelUrl) return;
    const scene = new THREE.Scene();
    // 背景色を濃紺系 (0x111827) にする。
    scene.background = new THREE.Color(0x111827);
    const width = container.clientWidth;
    const height = container.clientHeight;
    const perspectiveCamera = createViewerCamera(
      "perspective",
      width,
      height,
      0.001,
      1000,
    ) as THREE.PerspectiveCamera;
    const orthographicCamera = createViewerCamera(
      "orthographic",
      width,
      height,
      0.001,
      1000,
    ) as THREE.OrthographicCamera;
    const camera = orthographicCamera;
    perspectiveCameraRef.current = perspectiveCamera;
    orthographicCameraRef.current = orthographicCamera;
    renderCameraRef.current = camera;

    // WebGL Renderer
    // 3D 空間を Canvas に描画する役割
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(width, height);

    renderer.setPixelRatio(window.devicePixelRatio);

    // 作成された Canvas を React の div に追加
    container.appendChild(renderer.domElement);

    // CSS2D Renderer
    // Correspondence番号表示用。
    const labelRenderer = new CSS2DRenderer();

    labelRenderer.setSize(width, height);
    labelRenderer.domElement.style.position = "absolute";
    labelRenderer.domElement.style.top = "0";
    labelRenderer.domElement.style.left = "0";
    labelRenderer.domElement.style.pointerEvents = "none";
    container.appendChild(labelRenderer.domElement);

    // 上下方向を固定しない自由回転・拡大縮小・移動を有効化する。
    const controls = new ArcballControls(
      camera,
      renderer.domElement,
      scene,
    ) as ArcballControlsWithTarget;
    controls.enableFocus = false;
    // ドラッグ終了後に惰性で回転しないよう、回転アニメーションを無効にする。
    controls.enableAnimations = false;
    // 画面中央に表示される標準ギズモは使わず、右上のNavigationCubeだけを表示する。
    controls.setGizmosVisible(false);
    controlsRef.current = controls;
    const navigationCube = new NavigationCube(
      camera,
      controls,
      renderer.domElement,
      container,
    );
    navigationCubeRef.current = navigationCube;

    // Light
    // 全方向から当たる環境光。影になる部分が真っ黒になるのを防ぐ
    const ambientLight = new THREE.AmbientLight(
      0xffffff, // 光の色
      1.5, // 光の強さ
    );
    scene.add(ambientLight);

    // カメラ位置から注視点へ当てる平行光。どの方向から見ても形状の立体感を出す
    const directionalLight = new THREE.DirectionalLight(
      0xffffff, // color
      2.0, // intensity
    );
    scene.add(directionalLight);
    // DirectionalLightのtargetはsceneに追加しないと、位置の更新が反映されない。
    scene.add(directionalLight.target);
    let useShapeLighting = false;
    const lightOffset = new THREE.Vector3();

    // 現在選択中の点を、赤い3本の直交線で示す。
    // 登録済みCorrespondenceや編集中のCorrespondenceとは別に管理する。
    const currentMarker = new THREE.Group();
    const currentMarkerMaterial = new THREE.LineBasicMaterial({
      color: 0xff0000,
    });
    const currentMarkerGeometries = [
      [new THREE.Vector3(-1, 0, 0), new THREE.Vector3(1, 0, 0)],
      [new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 1, 0)],
      [new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, 1)],
    ].map((points) => new THREE.BufferGeometry().setFromPoints(points));
    currentMarkerGeometries.forEach((geometry) => {
      currentMarker.add(new THREE.Line(geometry, currentMarkerMaterial));
    });
    // 最初は非表示
    currentMarker.visible = false;
    scene.add(currentMarker);
    currentMarkerRef.current = currentMarker;

    // 登録済みCorrespondence marker用Group
    const markerGroup = new THREE.Group();
    scene.add(markerGroup);
    markerGroupRef.current = markerGroup;

    // GLB・STL・PLYを共通のmm座標で読み込む。
    const loader = new CadModelLoader();
    let isDisposed = false;

    // CADを非同期に読む
    // load() は直ちにモデルを返さない。
    // ファイル取得・解析には時間がかかるため、非同期に開始してから先へ進む。
    // load関数の引数は以下の通り。
    //   loader.load(
    //     url,         モデルのパス
    //     onLoad,      読み込み成功時の処理
    //     onProgress,  進捗表示。今回はundefinedを指定しているので不要。
    //     onError      読み込み失敗時の処理
    //   )
    loader.load(
      // ブラウザから見たファイルのURL
      cadModelUrl,

      // 読み込み成功時の処理。
      // gltf に読み込んだ結果が入る。
      // CADの読み込み完了後に呼ばれる。
      (gltf) => {
        if (isDisposed) {
          disposeCadObject(gltf.scene);
          return;
        }
        // 形式に依存しないCADのルートノード
        const model = gltf.scene;
        const shadingController = createCadShadingController(model);
        shadingControllerRef.current = shadingController;
        shadingController.setMode(shadingModeRef.current);
        useShapeLighting = shadingController.supported;
        // PLYでは環境光を控え、面の向きによる明暗差を出す。
        ambientLight.intensity = useShapeLighting ? 0.5 : 1.5;

        // modelRef.current に保存しておくことで、
        // 後のクリック処理から同じモデルを参照できる
        modelRef.current = model;

        // 描画対象の3D空間にモデルを置く操作
        scene.add(model);

        // モデルの寸法を計算して、カメラを自動配置
        //   Box3 は直方体の範囲。AABB（Axis-Aligned Bounding Box）のこと。
        //   setFromObject で モデル全体を覆う最小の軸平行直方体を計算
        const box = new THREE.Box3().setFromObject(model);

        // AABB中心 (x, y, z)
        const center = box.getCenter(new THREE.Vector3());

        // 各軸方向の長さ (幅, 高さ, 奥行き)
        const size = box.getSize(new THREE.Vector3());

        // Box3で求めた座標範囲をReact側へ保存し、ヘッダーに表示する
        setCadBounds({
          min: { x: box.min.x, y: box.min.y, z: box.min.z },
          max: { x: box.max.x, y: box.max.y, z: box.max.z },
          size: { x: size.x, y: size.y, z: size.z },
        });

        // モデルの縦・横・奥行きで最大の辺
        const maxSize = Math.max(size.x, size.y, size.z);
        modelSizeRef.current = maxSize;

        // AABBの最大辺の 2.5 倍をカメラとの距離と設定
        const distance = maxSize * 2.5;

        const renderCamera = renderCameraRef.current;
        if (!renderCamera) {
          return;
        }
        renderCamera.position.set(
          center.x + distance,
          center.y + distance,
          center.z + distance,
        );

        // ArcballControls が回転の中心にする点。
        //   lookAt() だけでも視線方向は決まるが、
        //   ArcballControls の回転中心も同じ場所にしておかないと、
        //   ドラッグ操作時に意図しない点の周りを回転する。
        controls.target.copy(center);

        // カメラをモデル中心へ向ける
        renderCamera.lookAt(center);
        if (renderCamera instanceof THREE.OrthographicCamera) {
          fitOrthographicCamera(renderCamera, size, width, height);
        }

        // 自動配置後のカメラ状態とトラックボール半径を操作系へ反映する。
        // update() だけでは、注視点が初期値と同じ場合に半径が更新されない。
        controls.setCamera(renderCamera);
        controls.setGizmosVisible(false);

        // 原点に XYZ 軸を表示
        const axes = new THREE.AxesHelper(maxSize * 0.5);
        // AxesHelperの途中だけ明るくなる補間色を使わず、軸全体を原色にする。
        axes.setColors(0xff0000, 0x00ff00, 0x0000ff);
        scene.add(axes);

        // 現在選択中の点を表すmarkerの大きさを指定
        currentMarker.scale.setScalar(maxSize * 0.05);
      },

      undefined, // loader.load() の onProgress 引数。進捗表示は不要と指定。

      // 読込失敗時の処理。
      (error) => {
        // モデルの読み込みに失敗したら、ブラウザの開発者ツールのConsoleにエラーを出す
        console.error("Failed to load CAD:", error);
        if (!isDisposed)
          setModelError(
            error instanceof Error
              ? error.message
              : "Failed to load the selected CAD model.",
          );
      },
    );

    // クリック位置に「光線」を飛ばす準備.
    // Raycaster は3D空間でマウスがどのobject上にあるかを求める、mouse picking向けの機能
    // 画面クリックに対応する3D空間上の半直線（レイ）を作り、そのレイがどの三角形に当たったかを調べる機能
    const raycaster = new THREE.Raycaster();

    // pointer はマウス位置を格納する2次元ベクトル (Canvas内の座標)
    const pointer = new THREE.Vector2();

    function handleClick(event: MouseEvent) {
      if (!isPointSelectionEnabledRef.current) {
        return;
      }
      const model = modelRef.current;

      // CADがまだ読み込み中なら、クリック計算はしない。
      if (!model) {
        return;
      }

      // ブラウザ画面内でのCanvasの位置・表示サイズを取得。
      // ブラウザ全体の座標から、 Canvas 内だけの座標に直すために必要。
      // rect は Canvas のこと。
      const rect = renderer.domElement.getBoundingClientRect();

      // マウス座標を Three.js の NDC（Normalized Device Coordinates） に変換 (Canvas内の座標[-1,1]に変換)
      // ブラウザの座標は左上が (0, 0)、右下が正方向
      // Three.js のNDCは左下が (-1, -1)、右上が (1, 1)
      // rect は Canvas のこと。
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;

      // y は上下逆なので、-1 をかける
      pointer.y = -(((event.clientY - rect.top) / rect.height) * 2 - 1);

      // NDC座標と現在のカメラ姿勢から、「カメラからクリック箇所へ伸びる3Dレイ」を作成
      const renderCamera = renderCameraRef.current;
      if (!renderCamera) {
        return;
      }
      raycaster.setFromCamera(pointer, renderCamera);

      // ラベルの外側に見える黄色い球の表面からも、共有点を選択できるようにする。
      const sharedPointHit = raycaster
        .intersectObject(markerGroup, true)
        .find(
          (intersection) =>
            typeof intersection.object.userData.cadPointId === "string",
        );
      if (sharedPointHit) {
        onCadPointSelectRef.current(sharedPointHit.object.userData.cadPointId);
        return;
      }

      const intersections = raycaster.intersectObject(
        model,
        true, // 第2引数の true は、model 配下の子オブジェクトも再帰的に調べる指定。
        // CADのルートノード配下にあるメッシュを調べる。
      );

      if (
        // 交点がなければ、背景をクリックしたということ (たぶん、 length は、長さじゃなくて、配列の要素数。)
        intersections.length === 0
      ) {
        return;
      }

      // 交点は通常、カメラから近い順に並んでいるので、一番手前の交点を使う。
      const hit = intersections[0];

      currentMarker.position.copy(
        // hit.point は、クリックされた表面位置のワールド座標
        hit.point,
      );

      currentMarker.visible = true;

      // hit.point：シーン全体から見たワールド座標
      // objectPoint：モデルを原点としたローカル座標
      const objectPoint = model.worldToLocal(
        // worldToLocal() は引数のベクトルを破壊的に書き換えるメソッドなので、
        // clone() で複製
        hit.point.clone(),
      );

      // クリックした局所座標を親コンポーネントへ渡す。
      onPointChange({
        x: objectPoint.x,
        y: objectPoint.y,
        z: objectPoint.z,
      });
    }

    // クリック座標を Three.js 用の座標へ変換
    // Three.js が作った canvas に、DOMのクリックイベントを登録。
    // クリックされると handleClick(event) が呼ばれる。
    renderer.domElement.addEventListener("click", handleClick);

    // アニメーションループ
    let animationFrameId: number;
    function animate() {
      controls.update();

      // カメラと同じ側からCADへ光を当てる。
      // これにより、どの方向へ回転しても手前側の面と縁を確認しやすくする。
      const renderCamera = renderCameraRef.current;
      if (!renderCamera) {
        animationFrameId = requestAnimationFrame(animate);
        return;
      }
      directionalLight.position.copy(renderCamera.position);
      if (useShapeLighting) {
        // 視点に追従する斜め上の光で、正面に近い面同士にも明暗差を付ける。
        const distance = renderCamera.position.distanceTo(controls.target);
        lightOffset.set(-0.35, 0.5, 0).applyQuaternion(renderCamera.quaternion);
        directionalLight.position.addScaledVector(lightOffset, distance);
      }
      directionalLight.target.position.copy(controls.target);

      // 現在のカメラからシーンをCanvasへ描画
      renderer.render(scene, renderCamera);
      navigationCube.render(renderer);
      // CSS2DRendererで、番号labelを描画
      labelRenderer.render(scene, renderCamera);

      // ブラウザの次の描画タイミングで、もう一度 animate を呼ぶ予約
      // おおむね 60 FPS
      animationFrameId = requestAnimationFrame(animate);
    }
    animate();

    // Window resize
    function handleResize() {
      const newWidth = measuredContainer.clientWidth;
      const newHeight = measuredContainer.clientHeight;

      if (newWidth === 0 || newHeight === 0) {
        return;
      }
      resizeViewerCamera(perspectiveCamera, newWidth, newHeight);
      resizeViewerCamera(orthographicCamera, newWidth, newHeight);
      renderer.setSize(newWidth, newHeight);
      labelRenderer.setSize(newWidth, newHeight);
    }
    window.addEventListener("resize", handleResize);

    // useEffect() の return 内の関数は、「クリーンアップ関数」と呼ばれ、
    // コンポーネントが画面から消える（アンマウントされる）とき、
    // または依存配列の onPointChange が変わってeffectを作り直す直前に呼ばれる。
    // つまり後始末約束の処理をここに書く。
    return () => {
      isDisposed = true;
      // 描画ループを停止
      // 停止しないと、画面を離れても描画が続く。
      cancelAnimationFrame(animationFrameId);

      window.removeEventListener("resize", handleResize);

      // クリックイベントを解除
      // 同じコンポーネントを開き直したとき、ハンドラが重複登録されるのを防ぐ
      renderer.domElement.removeEventListener("click", handleClick);

      // GPUやイベントに関係するリソースを解放
      // JavaScriptではThree.jsのGPUリソースを明示的に dispose(=処分) することが重要
      controls.dispose();
      navigationCube.dispose();
      shadingControllerRef.current?.dispose();
      shadingControllerRef.current = null;

      currentMarkerGeometries.forEach((geometry) => geometry.dispose());
      currentMarkerMaterial.dispose();
      // Correspondence markers
      markerGroup.children.forEach((child) => {
        if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
          child.geometry.dispose();

          if (child.material instanceof THREE.Material) {
            child.material.dispose();
          }
        }
      });
      markerGroup.traverse((object) => {
        if (object instanceof CSS2DObject) object.element.remove();
      });
      markerGroup.clear();
      if (modelRef.current) disposeCadObject(modelRef.current);
      renderer.dispose();
      renderer.forceContextLoss();

      modelRef.current = null;
      markerGroupRef.current = null;
      currentMarkerRef.current = null;
      renderCameraRef.current = null;
      perspectiveCameraRef.current = null;
      orthographicCameraRef.current = null;
      controlsRef.current = null;
      navigationCubeRef.current = null;
      setCadBounds(null);

      if (container.contains(renderer.domElement)) {
        // Three.jsが作成したCanvas要素をReactのdivから取り除く
        container.removeChild(renderer.domElement);
      }

      if (container.contains(labelRenderer.domElement)) {
        container.removeChild(labelRenderer.domElement);
      }
    };
  }, [cadModelUrl, onPointChange]);

  useEffect(() => {
    // カメラや選択点を作り直さず、現在のモデルの陰影だけを切り替える。
    shadingControllerRef.current?.setMode(shadingMode);
  }, [shadingMode]);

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

  /* 2つ目のuseEffect()。
   * 現在選択中のPoint3と、Three.js側の赤markerを同期する。
   * Correspondenceとして登録されて、AnnotationPage側でpoint=nullになった場合、markerも非表示になる。
   */
  useEffect(() => {
    const marker = currentMarkerRef.current;
    const model = modelRef.current;
    if (!marker || !model) {
      return;
    }
    if (!point) {
      marker.visible = false;
      return;
    }
    const localPoint = new THREE.Vector3(point.x, point.y, point.z);
    const worldPoint = model.localToWorld(localPoint.clone());
    marker.position.copy(worldPoint);
    marker.visible = true;
  }, [point, cadBounds]);

  /* 3つ目のuseEffect()。
   * correspondences[]と、登録済みmarker群(青色marker・番号ラベル)の同期。
   * correspondences[]と、Three.js側の登録済みmarker群を同期する。
   */
  useEffect(() => {
    // 登録済みマーカーを入れる箱（group）
    const group = markerGroupRef.current;
    // 読み込んだ CAD モデル（model）
    const model = modelRef.current;
    if (!group || !model) {
      return;
    }

    // 古いmarkerを削除。
    // Three.js の形状情報（geometry）や見た目の情報（material）は GPU のメモリを使うため、
    // dispose() で不要になったリソースを明示的に解放する。
    // React の DOM と違い、Three.js は自動で完全には片付けてくれない。
    group.children.forEach((child) => {
      if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
        child.geometry.dispose();
        if (child.material instanceof THREE.Material) {
          child.material.dispose();
        }
      }
    });

    // 各マーカーに付けた番号ラベルは HTML 要素なので、それも削除。
    // マーカー再生成前に、古い 番号表示用の DOM 要素（CSS2DObject.element）も明示的に除去
    group.traverse((object) => {
      if (object instanceof CSS2DObject) {
        object.element.remove();
      }
    });
    group.clear();

    // 対応点は青色、選択中のインスタンスで未使用の共有点は黄色で描画する。
    cadViewerMarkers(cadPoints, correspondences, editingCorrespondence).forEach(
      (descriptor) => {
        const point = descriptor.objectPoint;

        // 保存されているPoint3は object-local座標なので、表示時にworld座標へ戻す。
        const localPoint = new THREE.Vector3(point.x, point.y, point.z);
        const worldPoint = model.localToWorld(localPoint.clone());

        if (descriptor.kind === "editing") {
          // 編集中の点は番号付きの球ではなく、3本の直交線で中心位置を示す。
          const halfLength = modelSizeRef.current * 0.05;
          const axisEndpoints = [
            [
              new THREE.Vector3(-halfLength, 0, 0),
              new THREE.Vector3(halfLength, 0, 0),
            ],
            [
              new THREE.Vector3(0, -halfLength, 0),
              new THREE.Vector3(0, halfLength, 0),
            ],
            [
              new THREE.Vector3(0, 0, -halfLength),
              new THREE.Vector3(0, 0, halfLength),
            ],
          ];

          axisEndpoints.forEach(([start, end]) => {
            const geometry = new THREE.BufferGeometry().setFromPoints([
              start,
              end,
            ]);
            const material = new THREE.LineBasicMaterial({ color: 0xf59e0b });
            const marker = new THREE.Line(geometry, material);
            marker.position.copy(worldPoint);
            group.add(marker);
          });
          return;
        }

        const geometry = new THREE.SphereGeometry(
          modelSizeRef.current * 0.015,
          16,
          16,
        );
        const isShared = descriptor.kind === "shared";
        const material = new THREE.MeshBasicMaterial({
          color: isShared ? 0xfacc15 : 0x2563eb,
        });
        const marker = new THREE.Mesh(geometry, material);
        if (isShared) marker.userData.cadPointId = descriptor.cadPointId;

        marker.position.copy(worldPoint);

        // 黄色い丸はボタンにし、一覧と同じ共有点を直接選べるようにする。
        const labelElement = document.createElement(
          isShared ? "button" : "div",
        );
        labelElement.className = isShared
          ? "cad-point-label cad-shared-point-label"
          : "cad-point-label";
        labelElement.textContent = descriptor.label;
        if (labelElement instanceof HTMLButtonElement) {
          labelElement.type = "button";
          labelElement.disabled = !isPointSelectionEnabled;
          labelElement.setAttribute(
            "aria-label",
            `Select CAD point ${descriptor.label}`,
          );
          labelElement.addEventListener("click", (event) => {
            event.stopPropagation();
            if (isPointSelectionEnabledRef.current) {
              onCadPointSelectRef.current(descriptor.cadPointId);
            }
          });
        }
        const label = new CSS2DObject(labelElement);
        marker.add(label);
        group.add(marker);
      },
    );
  }, [
    cadPoints,
    correspondences,
    editingCorrespondence,
    cadBounds,
    isPointSelectionEnabled,
  ]);

  return (
    <section className="viewer-panel cad-panel">
      <div className="viewer-header">
        <ViewerFileHeader
          title="CAD"
          fileName={null}
          openLabel="Open CAD models"
          onOpen={onOpenCadLibrary}
        >
          <select
            className="cad-model-picker"
            aria-label="Instance CAD model"
            title={modelLabels.get(selectedCadModelId)}
            value={selectedCadModelId}
            disabled={!canSelectCadModel}
            onChange={(event) => onSelectCadModel(event.target.value)}
          >
            {!cadModels.length && <option value="">No CAD models</option>}
            {cadModels.map((model) => (
              <option key={model.id} value={model.id}>
                {modelLabels.get(model.id)}
              </option>
            ))}
          </select>
        </ViewerFileHeader>

        <div className="viewer-details-layout cad-details-layout">
          <div className="viewer-details-row cad-details-row">
            {cadBounds && (
              <div className="image-point-info cad-bounds">
                <span>min:</span>
                <span>
                  ({cadBounds.min.x.toFixed(4)}, {cadBounds.min.y.toFixed(4)},{" "}
                  {cadBounds.min.z.toFixed(4)})
                </span>
                <span>max:</span>
                <span>
                  ({cadBounds.max.x.toFixed(4)}, {cadBounds.max.y.toFixed(4)},{" "}
                  {cadBounds.max.z.toFixed(4)})
                </span>
                <span>size:</span>
                <span>
                  ({cadBounds.size.x.toFixed(4)}, {cadBounds.size.y.toFixed(4)},{" "}
                  {cadBounds.size.z.toFixed(4)})
                </span>
              </div>
            )}
          </div>
          <div className="cad-controls">
            <div className="cad-side-controls">
              {isPlyModel && (
                <label className="projection-control">
                  Shading:
                  <select
                    aria-label="CAD shading"
                    value={shadingMode}
                    onChange={(event) =>
                      setShadingMode(event.target.value as CadShadingMode)
                    }
                  >
                    <option value="flat">Flat</option>
                    <option value="smooth">Smooth</option>
                  </select>
                </label>
              )}
              <label className="projection-control">
                Projection:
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
            </div>
            {point && (
              <div className="image-point-info cad-selected-control">
                <span>Selected:</span>
                <span className="cad-selected-point">
                  (
                  {(["x", "y", "z"] as const).map((axis, index) => (
                    <span key={axis}>
                      {index > 0 && ", "}
                      <input
                        className="viewer-coordinate-input"
                        type="number"
                        step="0.1"
                        aria-label={`Selected point ${axis.toUpperCase()}`}
                        value={pointInputValues[axis]}
                        readOnly={isPointReadOnly}
                        onFocus={() => {
                          activePointInputAxisRef.current = axis;
                        }}
                        onChange={(event) =>
                          handlePointInputChange(axis, event.target.value)
                        }
                        onBlur={() => finishPointInput(axis)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.currentTarget.blur();
                          }
                        }}
                      />
                    </span>
                  ))}
                  )
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      <div ref={containerRef} className="viewer-content cad-viewer">
        {(modelError || !cadModelUrl) && (
          <p
            className="point-cloud-message"
            role={modelError ? "alert" : undefined}
          >
            {modelError ?? "Use Open to register CAD models."}
          </p>
        )}
      </div>
    </section>
  );
}

export default CadViewer;
