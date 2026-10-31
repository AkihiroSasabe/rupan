import { useRef, useState } from "react";
import DepthTranslationPanel from "./DepthTranslationPanel";
import {
  eulerXyzFromRotation,
  rotationFromEulerXyz,
  type EulerConvention,
  type Vector3,
} from "./poseMath";
import type { DepthResidualStatistics } from "./depthTranslationRefinement";
import type { Pose, ReprojectionError } from "./types";

type EstimatedPosePanelProps = {
  pose: Pose | null;
  reprojectionError: ReprojectionError | null;
  pnpError: string | null;
  isSolving: boolean;
  isRefining: boolean;
  canRestore: boolean;
  canRefine: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onPoseChange: (pose: Pose, replaceCurrent?: boolean) => void;
  onRestorePnp: () => void;
  onRefine: () => void;
  onUndo: () => void;
  onRedo: () => void;
  depthStatistics: DepthResidualStatistics | null;
  isEvaluatingDepth: boolean;
  depthError: string | null;
  hasDepthSource: boolean;
};

function PoseNumberInput({
  label,
  value,
  disabled,
  onValueChange,
}: {
  label: string;
  value: number;
  disabled: boolean;
  onValueChange: (value: number, replaceCurrent: boolean) => void;
}) {
  const formatted = Number(value.toFixed(6)).toString();
  const [draft, setDraft] = useState<string | null>(null);
  const startValue = useRef(value);
  const lastAppliedValue = useRef(value);
  const hasChanged = useRef(false);
  return (
    <label className="pose-coordinate">
      <span>{label}</span>
      <input
        type="number"
        step="0.1"
        required
        aria-label={label}
        value={draft ?? formatted}
        disabled={disabled}
        onFocus={() => {
          startValue.current = value;
          lastAppliedValue.current = Number(formatted);
          hasChanged.current = false;
          setDraft(formatted);
        }}
        onChange={(event) => {
          const input = event.currentTarget;
          setDraft(input.value);
          const next = input.valueAsNumber;
          // 空欄や符号だけの入力中は、最後の有効な姿勢を維持する。
          if (
            input.value.trim() === "" ||
            !Number.isFinite(next) ||
            next === lastAppliedValue.current
          )
            return;
          onValueChange(next, hasChanged.current);
          lastAppliedValue.current = next;
          hasChanged.current = true;
        }}
        onBlur={() => {
          setDraft(null);
          hasChanged.current = false;
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            if (hasChanged.current) onValueChange(startValue.current, true);
            setDraft(null);
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

function EstimatedPosePanel(props: EstimatedPosePanelProps) {
  const { pose, reprojectionError, pnpError, isSolving, isRefining } = props;
  const busy = isSolving || isRefining;
  const [convention, setConvention] = useState<EulerConvention>("extrinsic");
  const angles = pose
    ? eulerXyzFromRotation(pose.rotationMatrix, convention)
    : null;
  return (
    <section className="pose-result">
      <h3>Estimated Pose</h3>
      <div className="pose-actions">
        <button
          onClick={props.onRestorePnp}
          disabled={!props.canRestore || busy}
        >
          Restore PnP
        </button>
        <button
          onClick={props.onRefine}
          disabled={!props.canRefine || busy}
          title="Translate the current pose along the camera ray through the rendered CAD mask centroid, using observed depth. Rotation is preserved."
        >
          {isRefining ? "Refining..." : "Refine Translation with Depth"}
        </button>
        <button
          onClick={props.onUndo}
          disabled={!props.canUndo || busy}
          title="Undo (Ctrl/Cmd+Z)"
        >
          Undo
        </button>
        <button
          onClick={props.onRedo}
          disabled={!props.canRedo || busy}
          title="Redo (Ctrl/Cmd+Shift+Z or Ctrl+Y)"
        >
          Redo
        </button>
      </div>
      {pnpError && <div className="pnp-error">PnP error: {pnpError}</div>}
      {isSolving ? (
        <p className="empty-result">Estimating pose...</p>
      ) : pose && angles ? (
        <>
          <div className="pose-values">
            <fieldset disabled={busy}>
              <legend>Translation (mm)</legend>
              <div className="pose-coordinate-row">
                {(["X", "Y", "Z"] as const).map((axis, index) => (
                  <PoseNumberInput
                    key={axis}
                    label={`T${axis}`}
                    value={pose.translation[index]}
                    disabled={busy}
                    onValueChange={(value, replaceCurrent) => {
                      const translation: Vector3 = [...pose.translation];
                      translation[index] = value;
                      props.onPoseChange(
                        { ...pose, translation },
                        replaceCurrent,
                      );
                    }}
                  />
                ))}
              </div>
            </fieldset>
            <fieldset disabled={busy}>
              <legend>
                <select
                  aria-label="Euler convention"
                  value={convention}
                  onChange={(event) =>
                    setConvention(event.target.value as EulerConvention)
                  }
                  title="Extrinsic: fixed camera axes. Intrinsic: moving object axes. Switching changes only the angle representation."
                >
                  <option value="extrinsic">Extrinsic Euler XYZ (°)</option>
                  <option value="intrinsic">Intrinsic Euler XYZ (°)</option>
                </select>
              </legend>
              <div className="pose-coordinate-row">
                {(["X", "Y", "Z"] as const).map((axis, index) => (
                  <PoseNumberInput
                    key={`${convention}-${axis}`}
                    label={`R${axis}`}
                    value={angles[index]}
                    disabled={busy}
                    onValueChange={(value, replaceCurrent) => {
                      const nextAngles: Vector3 = [...angles];
                      nextAngles[index] = value;
                      props.onPoseChange(
                        {
                          ...pose,
                          rotationMatrix: rotationFromEulerXyz(
                            nextAngles,
                            convention,
                          ),
                        },
                        replaceCurrent,
                      );
                    }}
                  />
                ))}
              </div>
            </fieldset>
          </div>
          {Math.abs(Math.abs(angles[1]) - 90) < 0.001 && (
            <p className="pose-help">
              Euler angles are ambiguous near Y = ±90°. Z is displayed as 0° at
              the singularity.
            </p>
          )}
          <details className="pose-matrix">
            <summary>Rotation Matrix</summary>
            <pre>
              {pose.rotationMatrix
                .map((row) => row.map((value) => value.toFixed(6)).join("  "))
                .join("\n")}
            </pre>
          </details>
          <div className="pose-error-summary">
            <div>
              {reprojectionError ? (
                <div className="pose-metric-values">
                  <p>
                    <span>Reprojection Mean Error</span>
                    <strong>{reprojectionError.meanPx.toFixed(3)} px</strong>
                  </p>
                  <p>
                    <span>Reprojection RMSE</span>
                    <strong>{reprojectionError.rmsePx.toFixed(3)} px</strong>
                  </p>
                </div>
              ) : (
                <p className="empty-result">
                  Unavailable: camera calibration, correspondences, and points
                  in front of the camera are required.
                </p>
              )}
            </div>
            <DepthTranslationPanel
              statistics={props.depthStatistics}
              isCalculating={props.isEvaluatingDepth}
              errorMessage={props.depthError}
              hasDepthSource={props.hasDepthSource}
            />
          </div>
        </>
      ) : (
        !pnpError && (
          <p className="empty-result">Pose has not been estimated.</p>
        )
      )}
    </section>
  );
}

export default EstimatedPosePanel;
