import type { DepthTranslationRefinementResult } from "./depthTranslationRefinement";

type DepthTranslationPanelProps = {
  canRefine: boolean;
  isRefining: boolean;
  depthScaleMm: number | null;
  result: DepthTranslationRefinementResult | null;
  errorMessage: string | null;
  onRefine: () => void;
  onClear: () => void;
};

function DepthTranslationPanel({
  canRefine,
  isRefining,
  depthScaleMm,
  result,
  errorMessage,
  onRefine,
  onClear,
}: DepthTranslationPanelProps) {
  return (
    <section className="depth-refinement-panel">
      <div className="depth-refinement-heading">
        <h3>Depth Translation</h3>
        {depthScaleMm !== null && (
          <span className="image-info">{depthScaleMm} mm/value</span>
        )}
      </div>

      <div className="depth-refinement-actions">
        <button onClick={onRefine} disabled={!canRefine || isRefining}>
          {isRefining ? "Refining..." : "Refine along mask-centroid ray"}
        </button>
        {result && (
          <button onClick={onClear} disabled={isRefining}>
            Restore PnP
          </button>
        )}
      </div>

      {errorMessage && <div className="pnp-error">{errorMessage}</div>}

      {!result && !errorMessage && (
        <p className="empty-result">
          {!canRefine
            ? "PnP pose and depth image are required."
            : "The correction has not been calculated."}
        </p>
      )}

      {result && (
        <div className="depth-refinement-values">
          <p>
            <span>Median depth error</span>
            <strong>{result.deltaZMm.toFixed(3)} mm</strong>
          </p>
          <p>
            <span>Mask centroid</span>
            <strong>
              ({result.maskCentroid.x.toFixed(2)},{" "}
              {result.maskCentroid.y.toFixed(2)}) px
            </strong>
          </p>
          <p>
            <span>Translation offset</span>
            <strong>
              {result.translationOffsetMm
                .map((value) => value.toFixed(3))
                .join("  ")}{" "}
              mm
            </strong>
          </p>
          <p>
            <span>Valid depth</span>
            <strong>
              {result.initialStatistics.validDepthPixelCount.toLocaleString()} /{" "}
              {result.initialStatistics.maskPixelCount.toLocaleString()} (
              {(result.initialStatistics.validDepthRatio * 100).toFixed(1)}
              %)
            </strong>
          </p>
          <p>
            <span>Median |error|</span>
            <strong>
              {result.initialStatistics.medianAbsoluteErrorMm.toFixed(3)} →{" "}
              {result.refinedStatistics.medianAbsoluteErrorMm.toFixed(3)} mm
            </strong>
          </p>
          <p>
            <span>Residual median</span>
            <strong>
              {result.refinedStatistics.medianErrorMm.toFixed(3)} mm
            </strong>
          </p>
        </div>
      )}
    </section>
  );
}

export default DepthTranslationPanel;
