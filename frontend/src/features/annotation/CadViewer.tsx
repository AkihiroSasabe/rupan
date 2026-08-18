import { useEffect, useRef } from "react";

// Three.js本体。3D空間、カメラ、光、形状などを作る機能
// "import * as THREE" は Three.js由来の機能だと分かりやすくする書き方
import * as THREE from "three";

// Three.jsで、マウス操作で3Dビューを回転・拡大縮小・移動できるようにする追加機能（addon）
import { OrbitControls }
  from "three/examples/jsm/controls/OrbitControls.js";

// Three.jsで、.gltf / .glb 形式の3Dモデル（CADモデルなど）を読み込むための追加機能（addon）
import { GLTFLoader }
  from "three/examples/jsm/loaders/GLTFLoader.js";

import type { Point3 }
  from "./types";

// props とは、 properties の略で、
// React コンポーネントに親から渡す「入力値・設定」のこと 
type CadViewerProps = {
  point: Point3 | null;

  onPointChange:
    (point: Point3) => void;
};

function CadViewer({
  point,
  onPointChange,
}: CadViewerProps) {

  // useRef は useState と違って、値を書き換えても画面の再描画を起こさない「参照・保持用」の変数
  // 
  // React Component内の実際の <div> をThree.jsから触るための参照
  const containerRef =
    useRef<HTMLDivElement | null>(null);
  
  // 読み込んだCADの3Dモデル（THREE.Object3D）を保持するためのもの
  // 再レンダリングしても値が消えず、モデルの位置変更などに使える。
  const modelRef =
    useRef<THREE.Object3D | null>(null);
  
  // useEffect() の構文
  // useEffect(() => {
  //   // Three.js の初期化・イベント設定・描画開始
  //   return () => {
  //     // 後始末
  //   };
  // }, [onPointChange]);
  // 
  useEffect(() => {
    
    // Three.js の Canvas を配置する DOM 要素を取得
    const container = containerRef.current;

    if (!container) {
      return;
    }

    // 3D モデル、ライト、マーカーを配置する空間
    const scene =
      new THREE.Scene();

    // 背景色を濃紺系 (0x111827) にする。
    scene.background =
      new THREE.Color(
        0x111827,
      );

    const width =
      container.clientWidth;

    const height =
      container.clientHeight;

    // 透視投影カメラ (遠近感のあるカメラ)
    const camera =
      new THREE.PerspectiveCamera(
        45, // fov: 視野角（度）
        width / height, // aspect: アスペクト比
        0.001, // near: 描画する最短距離
        1000, // far: 描画する最長距離
      );

    // 3D 空間を Canvas に描画する役割
    const renderer =
      new THREE.WebGLRenderer({
        antialias: true,
      });

    renderer.setSize(
      width,
      height,
    );

    renderer.setPixelRatio(
      window.devicePixelRatio,
    );

    // 作成された Canvas を React の div に追加
    container.appendChild(
      renderer.domElement,
    );

    // ドラッグによる回転、ホイールによる拡大縮小などを有効化
    const controls =
      new OrbitControls(
        camera,
        renderer.domElement,
      );

    // 操作を止めたあとに少し慣性が残る滑らかな動きにする設定
    controls.enableDamping =
      true;

    // 全方向から当たる環境光。影になる部分が真っ黒になるのを防ぐ
    const ambientLight =
      new THREE.AmbientLight(
        0xffffff,
        1.5,
      );

    scene.add(
      ambientLight,
    );

    // (1, 1, 1) 方向から当たる平行光。形状の立体感を出す
    const directionalLight =
      new THREE.DirectionalLight(
        0xffffff, // color
        2.0,      // intensity
      );

    directionalLight
      .position
      .set(
        1,
        1,
        1,
      );

    scene.add(
      directionalLight,
    );

    // クリック地点を示す赤い球マーカーを準備
    const markerGeometry =
      new THREE.SphereGeometry(
        1, // The sphere radius
        16, // widthSegments. The number of horizontal segments. Minimum value is `3`.
        16, // heightSegments.The number of vertical segments. Minimum value is `2`.
      );

    const markerMaterial =
      new THREE.MeshBasicMaterial({
        color: 0xff0000,
      });

    const marker =
      new THREE.Mesh(
        markerGeometry,
        markerMaterial,
      );
    
    // 最初は非表示
    marker.visible = false;

    scene.add(marker);

    // GLTFLoader は .gltf / .glb 形式を読むためのローダー
    const loader =
      new GLTFLoader();

    // GLB を非同期に読む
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
      "/models/sample.glb",

      // 読み込み成功時の処理。
      // gltf に読み込んだ結果が入る。
      // 「GLBのロードが完了したら、この関数を呼べ」という意味
      (gltf) => {
        // GLB内のモデル群・メッシュ・変換情報を含むルートノード
        const model = gltf.scene;

        // modelRef.current に保存しておくことで、
        // 後のクリック処理から同じモデルを参照できる
        modelRef.current = model;

        // 描画対象の3D空間にモデルを置く操作
        scene.add(model);

        // モデルの寸法を計算して、カメラを自動配置
        //   Box3 は直方体の範囲。AABB（Axis-Aligned Bounding Box）のこと。
        //   setFromObject で モデル全体を覆う最小の軸平行直方体を計算
        const box =
          new THREE.Box3()
            .setFromObject(model);

        // AABB中心 (x, y, z)
        const center =
          box.getCenter(
            new THREE.Vector3(),
          );

        // 各軸方向の長さ (幅, 高さ, 奥行き)
        const size =
          box.getSize(
            new THREE.Vector3(),
          );

        // モデルの縦・横・奥行きで最大の辺
        const maxSize =
          Math.max(
            size.x,
            size.y,
            size.z,
          );

        // AABBの最大辺の 2.5 倍をカメラとの距離と設定
        const distance =
          maxSize * 2.5;

        camera.position.set(
          center.x + distance,
          center.y + distance,
          center.z + distance,
        );

        // OrbitControls が回転の中心にする点。
        //   lookAt() だけでも視線方向は決まるが、
        //   OrbitControls の回転中心も同じ場所にしておかないと、
        //   ドラッグ操作時に意図しない点の周りを回転する。
        controls.target.copy(
          center,
        );

        // カメラをモデル中心へ向ける
        camera.lookAt(
          center,
        );

        // 変更したカメラ・ターゲット情報を操作系へ反映
        controls.update();

        // 原点に XYZ 軸を表示
        const axes =
          new THREE.AxesHelper(
            maxSize * 0.5,
          );

        scene.add(axes);

        marker.scale.setScalar(
          maxSize * 0.02,
        );
      },

      undefined, // loader.load() の onProgress 引数。進捗表示は不要と指定。

      // 読込失敗時の処理。
      (error) => {
        // モデルの読み込みに失敗したら、ブラウザの開発者ツールのConsoleにエラーを出す
        console.error(
          "Failed to load GLB:",
          error,
        );
      },
    );

    // クリック位置に「光線」を飛ばす準備.
    // Raycaster は3D空間でマウスがどのobject上にあるかを求める、mouse picking向けの機能
    // 画面クリックに対応する3D空間上の半直線（レイ）を作り、そのレイがどの三角形に当たったかを調べる機能
    const raycaster =
      new THREE.Raycaster();

    // pointer はマウス位置を格納する2次元ベクトル (Canvas内の座標)
    const pointer =
      new THREE.Vector2();

    function handleClick(
      event: MouseEvent,
    ) {
      const model =
        modelRef.current;

      // GLBがまだロード中なら、クリック計算はできない。そのため処理を何もせず終了。
      if (!model) {
        return;
      }

      // ブラウザ画面内でのCanvasの位置・表示サイズを取得。
      // ブラウザ全体の座標から、Canvas内だけの座標に直すために必要。
      const rect =
        renderer.domElement
          .getBoundingClientRect();

      // マウス座標を Three.js の NDC（Normalized Device Coordinates） に変換 (Canvas内の座標[-1,1]に変換)
      // ブラウザの座標は左上が (0, 0)、右下が正方向
      // Three.js のNDCは左下が (-1, -1)、右上が (1, 1)
      pointer.x =
        (
          (
            event.clientX -
            rect.left
          ) 
          / rect.width
        ) * 2 - 1; // rect は Canvas のこと。

      // y は上下逆なので、-1 をかける
      pointer.y =
        -(
          (
            (
              event.clientY -
              rect.top
            )
            / rect.height
          ) * 2 - 1
        );

      // NDC座標と現在のカメラ姿勢から、「カメラからクリック箇所へ伸びる3Dレイ」を作成
      raycaster.setFromCamera(
        pointer,
        camera,
      );

      const intersections =
        raycaster.intersectObject(
          model,
          true, // 第2引数の true は、model 配下の子オブジェクトも再帰的に調べる指定。
                // GLBは通常、ルートノードの下に複数メッシュを持つ。
        );

      if (
        // 交点がなければ、背景をクリックしたということ (たぶん、 length は、長さじゃなくて、配列の要素数。)
        intersections.length === 0
      ) {
        return;
      }

      // 交点は通常、カメラから近い順に並んでいるので、一番手前の交点を使う。
      const hit =
        intersections[0];

      marker.position.copy(
        // hit.point は、クリックされた表面位置のワールド座標
        hit.point,
      );

      marker.visible = true;

      // hit.point：シーン全体から見たワールド座標
      // objectPoint：モデルを原点としたローカル座標
      const objectPoint =
        model.worldToLocal(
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
    renderer.domElement
      .addEventListener(
        "click",
        handleClick,
      );

    let animationFrameId: number;

    function animate() {
      // 慣性付きのOrbitControlsの位置を少し進める
      controls.update();

      // 現在のカメラからシーンをCanvasへ描画
      renderer.render(
        scene,
        camera,
      );

      // ブラウザの次の描画タイミングで、もう一度 animate を呼ぶ予約
      // おおむね 60 FPS
      animationFrameId =
        requestAnimationFrame(
          animate,
        );
    }

    animate();

    // useEffect() の return 内の関数は、「クリーンアップ関数」と呼ばれ、
    // コンポーネントが画面から消える（アンマウントされる）とき、
    // または依存配列の onPointChange が変わってeffectを作り直す直前に呼ばれる。
    // つまり後始末約束の処理をここに書く。
    return () => {
      // 描画ループを停止
      // 停止しないと、画面を離れても描画が続く。
      cancelAnimationFrame(
        animationFrameId,
      );

      // クリックイベントを解除
      // 同じコンポーネントを開き直したとき、ハンドラが重複登録されるのを防ぐ
      renderer.domElement
        .removeEventListener(
          "click",
          handleClick,
        );

      // GPUやイベントに関係するリソースを解放
      // JavaScriptではThree.jsのGPUリソースを明示的に dispose(=処分) することが重要
      controls.dispose();

      renderer.dispose();

      markerGeometry.dispose();
      markerMaterial.dispose();

      if (
        container.contains(
          renderer.domElement,
        )
      ) {
        // Three.jsが作成したCanvas要素をReactのdivから取り除く
        container.removeChild(
          renderer.domElement,
        );
      }
    };
  }, [onPointChange]);
    
  return (
    <section className="viewer-panel">
      <div className="viewer-header">
        <div>
          <h2>CAD</h2>

          {point && (
            <span className="image-point-info">
              {" "}
              x={point.x.toFixed(4)},
              {" "}
              y={point.y.toFixed(4)},
              {" "}
              z={point.z.toFixed(4)}
            </span>
          )}
        </div>
      </div>

      <div
        ref={containerRef}
        className="viewer-content cad-viewer"
      ></div>
    </section>
  );
}

export default CadViewer;
