import ImageViewer from "./ImageViewer";
import CadViewer from "./CadViewer";

function AnnotationPage() {
  return (
    <main className="workspace">
      <ImageViewer />
      <CadViewer />
    </main>
  );
}

export default AnnotationPage;