import "./landing.css";

export default function LandingPage() {
  return (
    <div className="landing-page">
      <main className="landing-main">
        <h1>
          <img
            className="landing-title-icon"
            src="/rupan_favicon_gear.png"
            alt=""
            width={40}
            height={40}
          />
          <span>Rupan: Rusty Pose Annotation Tool</span>
        </h1>
        <section aria-labelledby="intro-title">
          <h2 id="intro-title">はじめに</h2>
          <p>
            Rupanは、ブラウザで使える6自由度の姿勢アノテーションツールです。撮影画像と3D
            CADモデルで同じ箇所を選ぶと、カメラから見た物体の位置と向きを推定できます。推定した姿勢は画像や点群に重ねて確認でき、手動や自動で調整できます。
          </p>
          <p>インストール不要で、付属のサンプルを開いてすぐに試せます。</p>
          <a className="landing-cta" href="/annotate">
            作業画面を開く
          </a>
        </section>

        <section className="landing-guide" aria-labelledby="guide-title">
          <h2 id="guide-title">使い方</h2>

          <section aria-labelledby="prepare-title">
            <h3 id="prepare-title">1. データを準備する</h3>
            <p>
              サンプルを使う場合は、画像・深度マップ・CADモデル・カメラ設定が読み込まれているので、手順2から始められます。
            </p>
            <p>自分のデータを使う場合は、次の手順で登録します。</p>
            <ol>
              <li>
                <strong>画像と深度データを選ぶ。</strong> <code>Image</code> の{" "}
                <code>Open</code> を押して <code>Manage images</code> を開き、
                <code>Select RGB images</code> で画像を、
                <code>Select depth maps / point clouds</code>{" "}
                で対応する深度マップ（PNG／TIFF）または点群（PLY／PCD）を選びます。画像1枚につき、深度マップまたは点群が1ファイル必要です。複数登録するときは、画像と深度データがそれぞれファイル名順に並び、同じ順番のものが組み合わされます。一覧でペアを確認してください。深度マップは撮影画像の各画素に位置合わせし、点群は撮影したカメラの座標系に揃えておきます。
              </li>
              <li>
                <strong>深度データの単位を設定する。</strong>{" "}
                <code>Manage images</code> の{" "}
                <code>Depth / point cloud scale (mm/value)</code>{" "}
                に、ファイル内の値 <code>1</code> が何 mm に相当するかを入力して{" "}
                <code>Apply</code> を押します。たとえば、値の単位が mm なら{" "}
                <code>1</code>、m なら <code>1000</code> です。
              </li>
              <li>
                <strong>CADモデルを登録する。</strong> <code>CAD</code> の{" "}
                <code>Open</code> を押して <code>Manage CAD models</code>{" "}
                を開き、
                <code>Select CAD models</code>{" "}
                でモデル（GLB／STL／面を含むPLY）を選びます。モデルの単位を{" "}
                <code>mm</code>、<code>cm</code>、<code>m</code>、
                <code>Custom</code> から指定して <code>Apply</code> を押し、
                <code>CAD</code> のモデル一覧で対象物に合うモデルを選びます。
              </li>
              <li>
                <strong>カメラを設定する。</strong> <code>Camera</code>{" "}
                欄に、その画像に対応する焦点距離（
                <code>fx</code>、<code>fy</code>）と光学中心（<code>cx</code>、
                <code>cy</code>）をピクセル単位で入力します。一度設定すれば、
                <code>Camera</code> 欄の <code>Export</code> で{" "}
                <code>camera.json</code>{" "}
                に保存できます。同じカメラ設定を使う画像では、
                <code>Camera</code> 欄の <code>Import</code>{" "}
                からそのファイルを読み込めます。
              </li>
            </ol>
          </section>

          <section aria-labelledby="estimate-title">
            <h3 id="estimate-title">2. 対応点を選んで姿勢を推定する</h3>
            <ol>
              <li>
                <code>Image</code>{" "}
                の撮影画像上で、対象物の角や穴の中心など、見分けやすい箇所を選びます。
              </li>
              <li>
                <code>CAD</code>{" "}
                のビューアー上で、3Dモデル上の同じ箇所を選びます。
              </li>
              <li>
                <code>2D-3D Correspondences</code> 欄の{" "}
                <code>Add Correspondence</code>{" "}
                を押して1組の対応点を登録します。
              </li>
              <li>
                対応点を4組以上登録したら、<code>2D-3D Correspondences</code>{" "}
                欄の <code>Solve PnP</code> を押します。
              </li>
            </ol>
            <p>
              推定した姿勢でのCADモデルが <code>Image</code>{" "}
              の撮影画像上に投影され、<code>Point Cloud</code>{" "}
              の点群にも重ねて表示されます。<code>Estimated Pose</code>{" "}
              では、位置・オイラー角・回転行列が表示されます。
            </p>
          </section>

          <section aria-labelledby="refine-title">
            <h3 id="refine-title">3. 必要に応じて姿勢を調整する</h3>
            <p>
              画像上でCADモデルが対象物と重なって見えても、奥行きにずれが残ることがあります。点群で重なり具合を確認し、必要に応じて姿勢を調整します。
            </p>
            <table
              className="landing-refinement"
              aria-labelledby="refine-title"
            >
              <thead>
                <tr>
                  <th scope="col">調整したいこと</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">奥行きのずれを補正する</th>
                  <td>
                    <code>Estimated Pose</code> 欄の{" "}
                    <code>Refine Translation with Depth</code>{" "}
                    を押します。観測した深度を使い、向きを保ったままモデルの位置を補正します。
                  </td>
                </tr>
                <tr>
                  <th scope="row">点群を見ながら手で合わせる</th>
                  <td>
                    <code>Point Cloud</code>{" "}
                    で、黄色いリングをドラッグすると画面の手前から奥に向かう軸を中心に回転し、中央の点をドラッグすると画面に沿って移動します。
                  </td>
                </tr>
                <tr>
                  <th scope="row">深度データに合わせて自動で微調整する</th>
                  <td>
                    CADモデルを対象物の近くまで合わせてから、
                    <code>Pose refinement with ICP</code> 欄の{" "}
                    <code>Run 1 iteration</code> で1回、
                    <code>Run up to 10 iterations</code>{" "}
                    で最大10回の調整を行います。結果を確認し、採用する姿勢で{" "}
                    <code>Apply</code> を押します。
                  </td>
                </tr>
                <tr>
                  <th scope="row">位置や角度を数値で指定する</th>
                  <td>
                    <code>Estimated Pose</code> で位置（<code>TX</code>、
                    <code>TY</code>、<code>TZ</code>、単位は mm）とオイラー角（
                    <code>RX</code>、<code>RY</code>、<code>RZ</code>
                    、単位は度）を編集します。
                  </td>
                </tr>
              </tbody>
            </table>
          </section>

          <section aria-labelledby="export-title">
            <h3 id="export-title">4. 結果を書き出す</h3>
            <p>
              同じ画像に別の対象物がある場合は、<code>Instances</code> 欄の{" "}
              <code>New Instance</code>{" "}
              を押して追加します。別の画像に進む場合は、
              <code>Image</code> 上部の一覧から選びます。
            </p>
            <p>
              すべての対象物の姿勢が決まったら、<code>Annotations</code> 欄の{" "}
              <code>Export</code>{" "}
              を押します。姿勢、対応点、画像上に投影したCADモデルのマスク、誤差の指標がJSONにまとまります。
            </p>
          </section>
        </section>
      </main>

      <footer className="landing-footer" aria-labelledby="sample-source-title">
        <h2 id="sample-source-title">サンプルデータの出典</h2>
        <p>
          サンプル画像・深度マップ・3Dモデルには、MVTec Software GmbHの{" "}
          <strong>MVTec ITODD</strong>{" "}
          データセットの一部を使用しています。関連論文は Drost et al.,{" "}
          <cite>
            Introducing MVTec ITODD — A Dataset for 3D Object Recognition in
            Industry
          </cite>
          （2017）です。サンプルデータは{" "}
          <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/">
            CC BY-NC-SA 4.0
          </a>{" "}
          で提供されています。
        </p>
      </footer>
    </div>
  );
}
