import type { DepthResidualStatistics } from "./depthTranslationRefinement";

type DepthTranslationPanelProps = {
  statistics: DepthResidualStatistics | null;
  isCalculating: boolean;
  errorMessage: string | null;
  hasDepthSource: boolean;
};

function DepthTranslationPanel({
  statistics,
  isCalculating,
  errorMessage,
  hasDepthSource,
}: DepthTranslationPanelProps) {
  return (
    <div>
      {errorMessage ? (
        <div className="pnp-error">{errorMessage}</div>
      ) : isCalculating ? (
        <p className="empty-result" role="status">
          Recalculating depth error...
        </p>
      ) : statistics ? (
        <div className="pose-metric-values">
          <p>
            <span>Depth median absolute error</span>
            <strong>{statistics.medianAbsoluteErrorMm.toFixed(3)} mm</strong>
          </p>
          <p title="Median of observed depth minus rendered CAD depth. Positive: observed surface is farther away; negative: closer.">
            <span>Depth median signed error</span>
            <strong>{statistics.medianErrorMm.toFixed(3)} mm</strong>
          </p>
        </div>
      ) : (
        <p className="empty-result">
          {hasDepthSource
            ? "Camera calibration is required."
            : "Load a depth image to evaluate the current pose."}
        </p>
      )}
    </div>
  );
}

export default DepthTranslationPanel;
