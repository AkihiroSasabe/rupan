import { useState } from "react";

import ImageViewer from "./ImageViewer";
import CadViewer from "./CadViewer";
import type { Point2, Point3 } from "./types";


function AnnotationPage() {
  // stateを子(ImageViewer())から、親(AnnotationPage())に持ち上げる（lifting state up）
  //     画像の2Dの点 <-> CADの3Dの点 の対応付けをするために、親であるAnnotationPage()が、画像の2Dの点を保持する必要がある。
  const [imagePoint, setImagePoint] = useState<Point2 | null>(null);
  const [objectPoint, setObjectPoint] = useState<Point3 | null>(null);
  
  return (
    <main className="workspace">
      <ImageViewer 
        point={imagePoint}
        onPointChange={setImagePoint}
        onImageChange={() => setImagePoint(null)}
      />
      <CadViewer
        point={objectPoint}
        onPointChange={setObjectPoint}
      />
    </main>
  );
}

export default AnnotationPage;