import "./landing.css";

export default function LandingPage() {
  return (
    <div className="landing-page">
      <header className="landing-header">
        <a href="/" className="landing-brand">
          Rupan
        </a>
        <a href="/annotate">Open workspace →</a>
      </header>
      <main>
        <section className="landing-hero">
          <p className="landing-eyebrow">Rusty Pose Annotation Tool</p>
          <h1>
            Annotate object poses
            <br />
            with 2D–3D correspondences.
          </h1>
          <p>
            Select matching points in an image and a CAD model, estimate a 6D
            pose, and inspect the result. Built with React, Rust, and OpenCV.
          </p>
          <a className="landing-cta" href="/annotate">
            Start annotating →
          </a>
          <p className="landing-note">
            Try the included sample. A brief human verification starts when you
            open the workspace.
          </p>
        </section>
        <section aria-labelledby="quick-start-title">
          <h2 id="quick-start-title">Quick start</h2>
          <ol className="landing-steps">
            <li>
              <h3>Prepare your scene</h3>
              <p>
                Start with the sample, or load your image, CAD model, and camera
                parameters.
              </p>
            </li>
            <li>
              <h3>Match points</h3>
              <p>
                Select the same location in the image and on the 3D model, then
                add the correspondence. Repeat for at least four points.
              </p>
            </li>
            <li>
              <h3>Estimate and review</h3>
              <p>
                Click Solve PnP. Inspect the pose overlay and reprojection
                error, adjust the result, and export your annotations.
              </p>
            </li>
          </ol>
        </section>
        <section className="landing-demo" aria-labelledby="demo-title">
          <h2 id="demo-title">See the workflow</h2>
          {/* スクリーンショットとGIFは、後から実際の素材に置き換える。 */}
          <div className="landing-media">
            <p>Workspace preview</p>
            <span>A screenshot and a short walkthrough are coming soon.</span>
          </div>
        </section>
      </main>
      <footer className="landing-footer">
        <p>Rupan — a pose annotation tool for computer vision and robotics.</p>
        <p>
          Sample assets: MVTec ITODD, provided by MVTec Software GmbH. Licensed
          under{" "}
          <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/">
            CC BY-NC-SA 4.0
          </a>
          .
        </p>
      </footer>
    </div>
  );
}
