import type { ChangeEvent } from "react";
import { cameraFromJson, type Camera } from "./types";

type CameraLoaderProps = {
  camera: Camera | null;
  onCameraChange: (camera: Camera) => void;
};

function CameraLoader({ camera, onCameraChange }: CameraLoaderProps) {
  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    try {
      const text = await file.text();

      // TypeScriptによるruntime validationは、まだしていないことに注意。
      const data = JSON.parse(text);
      const loadedCamera = cameraFromJson(data);

      onCameraChange(loadedCamera);
    } catch (error) {
      console.error("Failed to load camera calibration:", error);
    }
  }

  return (
    <div className="camera-loader">
      {/* <label> は、フォームの入力欄に説明や操作用の見出しを結び付ける要素。
      中に <input> を含めると、ラベル部分をクリックしたときにも入力欄が操作される */}
      <label className="file-button">
        Open Camera
        <input
          type="file"
          accept=".json,application/json"
          onChange={handleFileChange}
        />
      </label>

      {camera && (
        <span>
          {/* <span> は、文章の一部をまとめるための汎用インライン要素。
          見た目や意味は特に持たず、CSSで装飾したり値を表示する用途に使う。 */}
          fx={camera.intrinsics.fx.toFixed(6)}, fy=
          {camera.intrinsics.fy.toFixed(6)}, cx=
          {camera.intrinsics.cx.toFixed(6)}, cy=
          {camera.intrinsics.cy.toFixed(6)}, width={camera.imageSize.width},
          height=
          {camera.imageSize.height}
        </span>
      )}
    </div>
  );
}

export default CameraLoader;
