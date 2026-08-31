import type { Pose, ReprojectionError } from "./types";

type EstimatedPosePanelProps = {
  pose: Pose | null;
  reprojectionError: ReprojectionError | null;
  pnpError: string | null;
  isSolving: boolean;
};

function EstimatedPosePanel({
  pose,
  reprojectionError,
  pnpError,
  isSolving,
}: EstimatedPosePanelProps) {
  return (
    <section className="pose-result">
      <h3>Estimated Pose</h3>

      {pnpError && <div className="pnp-error">PnP error: {pnpError}</div>}

      {isSolving ? (
        <p className="empty-result">Estimating pose...</p>
      ) : pose ? (
        <>
          <div className="pose-values">
            <div>
              <h4>Rotation Matrix</h4>
              {/* prettier-ignore */}
              <pre>
                {pose.rotationMatrix
                  .map((row) =>
                    row.map((value) => value.toFixed(6))
                      .join("  "))
                  .join("\n")}
              </pre>
            </div>
            <div>
              <h4>Translation</h4>
              {/* prettier-ignore */}
              <pre>
                {pose.translation
                  .map((value) => value.toFixed(6))
                  .join("  ")
                }
              </pre>
            </div>
          </div>

          {reprojectionError && (
            <div className="reprojection-summary">
              <h4>Reprojection Error</h4>
              <p>Mean: {reprojectionError.meanPx.toFixed(3)} px</p>
              <p>RMSE: {reprojectionError.rmsePx.toFixed(3)} px</p>
            </div>
          )}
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
