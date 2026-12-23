import { useEffect, useState } from "react";
import "./landing.css";

const introHeading = { id: "intro-title", title: "はじめに" };
const guideHeading = { id: "guide-title", title: "使い方" };
const guideSteps = {
  prepare: { id: "prepare-title", title: "1. データを準備する" },
  estimate: { id: "estimate-title", title: "2. 対応点を選んで姿勢を推定する" },
  refine: { id: "refine-title", title: "3. 必要に応じて姿勢を調整する" },
  export: { id: "export-title", title: "4. 結果を書き出す" },
};
const sourceHeading = {
  id: "sample-source-title",
  title: "サンプルデータの出典",
};
const stepHeadings = Object.values(guideSteps);
const headings = [
  introHeading,
  guideHeading,
  ...stepHeadings,
  sourceHeading,
];

function LandingToc({ activeId }: { activeId: string }) {
  function headingLink({ id, title }: (typeof headings)[number]) {
    return (
      <a
        href={`#${id}`}
        aria-current={activeId === id ? "location" : undefined}
      >
        {title}
      </a>
    );
  }

  return (
    <nav className="landing-toc" aria-label="目次">
      <ul>
        <li>{headingLink(introHeading)}</li>
        <li>
          {headingLink(guideHeading)}
          <ul>
            {stepHeadings.map((heading) => (
              <li key={heading.id}>{headingLink(heading)}</li>
            ))}
          </ul>
        </li>
        <li>{headingLink(sourceHeading)}</li>
      </ul>
    </nav>
  );
}

export default function LandingPage() {
  const [activeId, setActiveId] = useState(introHeading.id);

  useEffect(() => {
    const elements = headings.flatMap(({ id }) => {
      const heading = document.getElementById(id);
      return heading ? [heading] : [];
    });
    const linkedHeading = () =>
      elements.find(({ id }) => window.location.hash === `#${id}`);
    const scrollRoot = document.documentElement;

    function updateActiveHeading() {
      const remainingScroll =
        scrollRoot.scrollHeight - window.innerHeight - window.scrollY;
      const target = linkedHeading();

      if (target) {
        const top = target.getBoundingClientRect().top;
        const margin = parseFloat(getComputedStyle(target).scrollMarginTop);
        const reachedTarget = Math.abs(top - margin) <= 1;
        const visibleAtEnd =
          remainingScroll <= 1 && top >= margin && top < window.innerHeight;
        if (reachedTarget || visibleAtEnd) {
          setActiveId(target.id);
          return;
        }
      }

      // ページ末尾に近づくと判定位置を下げ、上端まで届かない見出しも拾う。
      const endRange = window.innerHeight * 0.1;
      const endProgress =
        window.scrollY > 0
          ? 1 - Math.min(1, Math.max(0, remainingScroll) / endRange)
          : 0;
      const readingLine = 72 + (window.innerHeight - 72) * endProgress;
      const currentHeading = elements.findLast(
        (heading) => heading.getBoundingClientRect().top <= readingLine,
      );
      setActiveId(currentHeading?.id ?? introHeading.id);
    }

    // 直リンクの見出しは、React がページを表示したあとにスクロールする。
    linkedHeading()?.scrollIntoView();
    updateActiveHeading();
    window.addEventListener("scroll", updateActiveHeading, { passive: true });
    window.addEventListener("resize", updateActiveHeading);
    window.addEventListener("hashchange", updateActiveHeading);
    return () => {
      window.removeEventListener("scroll", updateActiveHeading);
      window.removeEventListener("resize", updateActiveHeading);
      window.removeEventListener("hashchange", updateActiveHeading);
    };
  }, []);

  return (
    <div className="landing-page landing-layout">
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
        <section aria-labelledby={introHeading.id}>
          <h2 id={introHeading.id} tabIndex={-1}>
            {introHeading.title}
          </h2>
          <p>
            Rupanは、ブラウザで使える6自由度の姿勢アノテーションツールです。撮影画像と3D
            CADモデルで同じ箇所を選ぶと、カメラから見た物体の位置と向きを推定できます。推定した姿勢は画像や点群に重ねて確認でき、手動や自動で調整できます。
          </p>
          <p>インストール不要で、付属のサンプルを開いてすぐに試せます。</p>
          <a className="landing-cta" href="/annotate">
            作業画面を開く
          </a>
          <div className="landing-video">
            <p>デモ動画</p>
            <video
              controls
              preload="none"
              playsInline
              aria-label="Rupanのデモ動画"
              poster="/video/rupan-demo-poster.jpg"
              src="/video/261223_rupan_how_to_use_v2_caption.mp4"
            >
              お使いのブラウザでは動画を再生できません。
            </video>
          </div>
        </section>

        <details className="landing-toc-mobile">
          <summary>目次</summary>
          <LandingToc activeId={activeId} />
        </details>

        <section className="landing-guide" aria-labelledby={guideHeading.id}>
          <h2 id={guideHeading.id} tabIndex={-1}>
            {guideHeading.title}
          </h2>

          <section aria-labelledby={guideSteps.prepare.id}>
            <h3 id={guideSteps.prepare.id} tabIndex={-1}>
              {guideSteps.prepare.title}
            </h3>
            <p>
              サンプルを使う場合は、画像・深度マップ・CADモデル・カメラ設定が読み込まれているので、手順2から始められます。
            </p>
            <p>
              自分のデータを使う場合は、<code>Clear workspace</code> を押してから、次の手順で登録します。
            </p>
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
                からそのファイルを読み込めます。登録済みの全画像に現在の設定を適用するには、
                <code>Apply to all images</code>{" "}
                を押します。画像ごとにカメラ設定や画像サイズが合っていることを確認し、
                姿勢を推定済みの場合は適用後に再計算してください。
              </li>
            </ol>
          </section>

          <section aria-labelledby={guideSteps.estimate.id}>
            <h3 id={guideSteps.estimate.id} tabIndex={-1}>
              {guideSteps.estimate.title}
            </h3>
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

          <section aria-labelledby={guideSteps.refine.id}>
            <h3 id={guideSteps.refine.id} tabIndex={-1}>
              {guideSteps.refine.title}
            </h3>
            <p>
              画像上でCADモデルが対象物と重なって見えても、奥行きにずれが残ることがあります。点群で重なり具合を確認し、必要に応じて姿勢を調整します。
            </p>
            <table
              className="landing-refinement"
              aria-labelledby={guideSteps.refine.id}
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

          <section aria-labelledby={guideSteps.export.id}>
            <h3 id={guideSteps.export.id} tabIndex={-1}>
              {guideSteps.export.title}
            </h3>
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

      <aside className="landing-toc-sidebar">
        <p className="landing-toc-title">目次</p>
        <LandingToc activeId={activeId} />
      </aside>

      <footer className="landing-footer" aria-labelledby={sourceHeading.id}>
        <h2 id={sourceHeading.id} tabIndex={-1}>
          {sourceHeading.title}
        </h2>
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
