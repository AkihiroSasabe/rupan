import { useState } from "react";

import ImageViewer from "./ImageViewer";
import CadViewer from "./CadViewer";
import CorrespondenceList from "./CorrespondenceList";
import type { Point2, Point3, Correspondence } from "./types";


function AnnotationPage() {
  // stateを子(ImageViewer())から、親(AnnotationPage())に持ち上げる（lifting state up）
  //     画像の2Dの点 <-> CADの3Dの点 の対応付けをするために、親であるAnnotationPage()が、画像の2Dの点を保持する必要がある。
  const [imagePoint, setImagePoint] = useState<Point2 | null>(null);
  const [objectPoint, setObjectPoint] = useState<Point3 | null>(null);
  const [correspondences, setCorrespondences] = useState<Correspondence[]>([]);

  // 画像と物体の両方の点が選ばれているときだけ対応点を追加する関数
  function addCorrespondence() {
    if (!imagePoint || !objectPoint) {
      return;
    }
    const correspondence: Correspondence = {
      id: Date.now(),
      imagePoint,
      objectPoint,
    }

    setCorrespondences((current) => [
      ...current,
      correspondence,
    ]);

    setImagePoint(null);
    setObjectPoint(null);
  }
  
  return (
    <main className="annotation-page">
      <div className="workspace">
        <ImageViewer
          point={imagePoint}
          correspondences={correspondences}
          onPointChange={setImagePoint}
          onImageChange={() => setImagePoint(null)}
        />

        <CadViewer
          point={objectPoint}
          correspondences={correspondences}
          onPointChange={setObjectPoint}
        />
      </div>

      <div className="correspondence-controls">
        <button
          onClick={addCorrespondence}
          disabled={!imagePoint || !objectPoint}
        >
          Add Correspondence
        </button>
      </div>

      <CorrespondenceList
        correspondences={correspondences}
      />
    </main>
  );
}

export default AnnotationPage;