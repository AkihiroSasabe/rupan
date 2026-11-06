import { useEffect, useRef, type ChangeEvent } from "react";
import { cameraFromJson, type Camera } from "./types";

type CameraLoaderProps = {
  camera: Camera | null;
  onCameraChange: (camera: Camera) => void;
  disabled?: boolean;
};

type IntrinsicKey = keyof Camera["intrinsics"];
type DistortionKey = keyof Camera["distortion"];

function CameraLoader({
  camera,
  onCameraChange,
  disabled = false,
}: CameraLoaderProps) {
  const mountedRef = useRef(false);
  const loadIdRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    const loadId = ++loadIdRef.current;
    if (!file) {
      return;
    }
    try {
      const text = await file.text();

      // TypeScriptによるruntime validationは、まだしていないことに注意。
      const data = JSON.parse(text);
      const loadedCamera = cameraFromJson(data);

      // 画像切り替え前や、古いファイル選択の結果を反映しない。
      if (mountedRef.current && loadIdRef.current === loadId)
        onCameraChange(loadedCamera);
    } catch (error) {
      console.error("Failed to load camera calibration:", error);
    }
  }

  function handleIntrinsicChange(
    key: IntrinsicKey,
    event: ChangeEvent<HTMLInputElement>,
  ) {
    if (!camera) {
      return;
    }

    const value = event.currentTarget.valueAsNumber;
    // 空欄や数値として未完成の入力中は、現在のカメラ設定を変更しない。
    if (!Number.isFinite(value)) {
      return;
    }

    onCameraChange({
      ...camera,
      intrinsics: {
        ...camera.intrinsics,
        [key]: value,
      },
    });
  }

  function handleDistortionChange(
    key: DistortionKey,
    event: ChangeEvent<HTMLInputElement>,
  ) {
    if (!camera) {
      return;
    }

    const value = event.currentTarget.valueAsNumber;
    if (!Number.isFinite(value)) {
      return;
    }

    onCameraChange({
      ...camera,
      distortion: {
        ...camera.distortion,
        [key]: value,
      },
    });
  }

  return (
    <div className="camera-loader">
      {/* <label> は、フォームの入力欄に説明や操作用の見出しを結び付ける要素。
      中に <input> を含めると、ラベル部分をクリックしたときにも入力欄が操作される */}
      <label className="file-button" aria-disabled={disabled}>
        Open Camera
        <input
          type="file"
          accept=".json,application/json"
          onChange={handleFileChange}
          disabled={disabled}
        />
      </label>

      {camera && (
        <div className="camera-parameter-fields">
          <label>
            fx
            <input
              type="number"
              step="any"
              value={camera.intrinsics.fx}
              onChange={(event) => handleIntrinsicChange("fx", event)}
            />
          </label>
          <label>
            fy
            <input
              type="number"
              step="any"
              value={camera.intrinsics.fy}
              onChange={(event) => handleIntrinsicChange("fy", event)}
            />
          </label>
          <label>
            cx
            <input
              type="number"
              step="any"
              value={camera.intrinsics.cx}
              onChange={(event) => handleIntrinsicChange("cx", event)}
            />
          </label>
          <label>
            cy
            <input
              type="number"
              step="any"
              value={camera.intrinsics.cy}
              onChange={(event) => handleIntrinsicChange("cy", event)}
            />
          </label>
          <label>
            k1
            <input
              type="number"
              step="any"
              value={camera.distortion.k1}
              onChange={(event) => handleDistortionChange("k1", event)}
            />
          </label>
          <label>
            k2
            <input
              type="number"
              step="any"
              value={camera.distortion.k2}
              onChange={(event) => handleDistortionChange("k2", event)}
            />
          </label>
          <label>
            k3
            <input
              type="number"
              step="any"
              value={camera.distortion.k3}
              onChange={(event) => handleDistortionChange("k3", event)}
            />
          </label>
          <label>
            p1
            <input
              type="number"
              step="any"
              value={camera.distortion.p1}
              onChange={(event) => handleDistortionChange("p1", event)}
            />
          </label>
          <label>
            p2
            <input
              type="number"
              step="any"
              value={camera.distortion.p2}
              onChange={(event) => handleDistortionChange("p2", event)}
            />
          </label>
        </div>
      )}
    </div>
  );
}

export default CameraLoader;
