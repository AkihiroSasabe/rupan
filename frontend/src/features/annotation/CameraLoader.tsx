import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  cameraFromJson,
  cameraToJson,
  type Camera,
  type ImageSize,
} from "./types";
import {
  cameraFromCalibration,
  createCameraCalibration,
  type CameraCalibration,
} from "./cameraCalibration";

type CameraLoaderProps = {
  calibration: CameraCalibration;
  imageSize: ImageSize | null;
  onCameraChange: (calibration: CameraCalibration) => void;
};

type IntrinsicKey = keyof Camera["intrinsics"];
type DistortionKey = keyof Camera["distortion"];

function CameraLoader({
  calibration,
  imageSize,
  onCameraChange,
}: CameraLoaderProps) {
  const mountedRef = useRef(false);
  const loadIdRef = useRef(0);
  const [exportError, setExportError] = useState<string | null>(null);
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

      const data = JSON.parse(text);
      const loadedCalibration = createCameraCalibration(cameraFromJson(data));
      if (!cameraFromCalibration(loadedCalibration, null)) {
        throw new Error("Invalid camera calibration.");
      }

      // 画像切り替え前や、古いファイル選択の結果を反映しない。
      if (mountedRef.current && loadIdRef.current === loadId)
        onCameraChange(loadedCalibration);
    } catch (error) {
      console.error("Failed to load camera calibration:", error);
    }
  }

  function exportCamera() {
    const camera = cameraFromCalibration(calibration, imageSize);
    if (!camera) {
      setExportError(
        "Enter valid camera parameters and load an image with a known size before exporting.",
      );
      return;
    }
    setExportError(null);
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(cameraToJson(camera), null, 2)], {
        type: "application/json",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "camera.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function handleIntrinsicChange(
    key: IntrinsicKey,
    event: ChangeEvent<HTMLInputElement>,
  ) {
    // ファイルの読み込み中に手動編集した場合は、遅れて届く結果を反映しない。
    loadIdRef.current++;
    onCameraChange({
      ...calibration,
      // 手動設定では、サンプルやJSONのサイズを流用せず実画像から取得する。
      imageSize: null,
      intrinsics: {
        ...calibration.intrinsics,
        [key]: event.currentTarget.value,
      },
    });
  }

  function handleDistortionChange(
    key: DistortionKey,
    event: ChangeEvent<HTMLInputElement>,
  ) {
    loadIdRef.current++;
    onCameraChange({
      ...calibration,
      imageSize: null,
      distortion: {
        ...calibration.distortion,
        [key]: event.currentTarget.value,
      },
    });
  }

  return (
    <div className="camera-loader">
      {/* <label> は、フォームの入力欄に説明や操作用の見出しを結び付ける要素。
      中に <input> を含めると、ラベル部分をクリックしたときにも入力欄が操作される */}
      <label className="file-button">
        Import
        <input
          type="file"
          aria-label="Import camera"
          accept=".json,application/json"
          onChange={handleFileChange}
        />
      </label>
      <button
        type="button"
        className="file-button"
        aria-label="Export camera"
        onClick={exportCamera}
      >
        Export
      </button>

      <div className="camera-parameter-fields">
        <label>
          fx
          <input
            type="number"
            step="any"
            value={calibration.intrinsics.fx}
            onChange={(event) => handleIntrinsicChange("fx", event)}
          />
        </label>
        <label>
          fy
          <input
            type="number"
            step="any"
            value={calibration.intrinsics.fy}
            onChange={(event) => handleIntrinsicChange("fy", event)}
          />
        </label>
        <label>
          cx
          <input
            type="number"
            step="any"
            value={calibration.intrinsics.cx}
            onChange={(event) => handleIntrinsicChange("cx", event)}
          />
        </label>
        <label>
          cy
          <input
            type="number"
            step="any"
            value={calibration.intrinsics.cy}
            onChange={(event) => handleIntrinsicChange("cy", event)}
          />
        </label>
        <label>
          k1
          <input
            type="number"
            step="any"
            value={calibration.distortion.k1}
            onChange={(event) => handleDistortionChange("k1", event)}
          />
        </label>
        <label>
          k2
          <input
            type="number"
            step="any"
            value={calibration.distortion.k2}
            onChange={(event) => handleDistortionChange("k2", event)}
          />
        </label>
        <label>
          k3
          <input
            type="number"
            step="any"
            value={calibration.distortion.k3}
            onChange={(event) => handleDistortionChange("k3", event)}
          />
        </label>
        <label>
          p1
          <input
            type="number"
            step="any"
            value={calibration.distortion.p1}
            onChange={(event) => handleDistortionChange("p1", event)}
          />
        </label>
        <label>
          p2
          <input
            type="number"
            step="any"
            value={calibration.distortion.p2}
            onChange={(event) => handleDistortionChange("p2", event)}
          />
        </label>
      </div>
      {exportError && (
        <span className="export-error" role="alert">
          {exportError}
        </span>
      )}
    </div>
  );
}

export default CameraLoader;
