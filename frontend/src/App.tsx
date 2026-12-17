import { lazy, Suspense, useEffect } from "react";
import LandingPage from "./LandingPage";

// 重い3D表示用のコードは、作業画面を開くときに読み込む。
const AnnotationApp = lazy(() => import("./AnnotationApp"));

export default function App() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  useEffect(() => {
    document.documentElement.lang = path === "/" ? "ja" : "en";
  }, [path]);

  if (path === "/") return <LandingPage />;
  if (path === "/annotate") {
    return (
      <Suspense fallback={<p role="status">Loading annotation workspace...</p>}>
        <AnnotationApp />
      </Suspense>
    );
  }
  return (
    <main className="landing-page">
      <h1>Page not found</h1>
      <a href="/">Back to Rupan</a>
    </main>
  );
}
