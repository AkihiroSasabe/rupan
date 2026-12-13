import { useEffect, useRef, useState } from "react";
import { createCadDepthRenderSession } from "./cadDepthRenderer";
import { sampleCadSurface } from "./icpCadSampling";
import { composeIcpStep, type IcpStep } from "./icpMath";
import type { Camera, Pose } from "./types";
import type { DepthSource } from "./useDepthStatistics";

type Entry = { pose: Pose; step: IcpStep | null };
type Props = {
  pose: Pose | null;
  camera: Camera | null;
  source: DepthSource | null;
  cadModelUrl: string | null;
  disabled: boolean;
  onPreview: (pose: Pose | null) => void;
  onApply: (pose: Pose) => void;
};

function IcpPanel({
  pose,
  camera,
  source,
  cadModelUrl,
  disabled,
  onPreview,
  onApply,
}: Props) {
  const [method, setMethod] = useState("plane");
  const [mode, setMode] = useState("projective");
  const [maxDistance, setMaxDistance] = useState(10);
  const [radius, setRadius] = useState(2);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [index, setIndex] = useState(0);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);
  const generation = useRef(0);

  useEffect(() => {
    generation.current += 1;
    cancelRef.current?.();
    setEntries([]);
    setIndex(0);
    setRunning(false);
    setError(null);
    return () => {
      generation.current += 1;
      cancelRef.current?.();
    };
  }, [pose, camera, source, cadModelUrl]);

  function clear() {
    generation.current += 1;
    cancelRef.current?.();
    setRunning(false);
    setEntries([]);
    setIndex(0);
    setError(null);
    onPreview(null);
  }

  function select(next: number) {
    setIndex(next);
    onPreview(next === 0 ? null : entries[next].pose);
  }

  async function run(iterations: number) {
    if (!pose || !camera || !source || !cadModelUrl || running) return;
    if (
      !Number.isFinite(maxDistance) ||
      maxDistance <= 0 ||
      !Number.isInteger(radius) ||
      radius < 0 ||
      radius > 8
    ) {
      setError(
        "Set a positive distance and a search radius between 0 and 8 pixels.",
      );
      return;
    }
    const currentGeneration = ++generation.current;
    let worker: Worker | null = null;
    let rejectPending: ((reason: Error) => void) | null = null;
    let session: Awaited<
      ReturnType<typeof createCadDepthRenderSession>
    > | null = null;
    let cancelled = false;
    const controller = new AbortController();
    cancelRef.current = () => {
      cancelled = true;
      controller.abort();
      worker?.terminate();
      rejectPending?.(new Error("Cancelled"));
    };
    setRunning(true);
    setError(null);
    const current = entries.length
      ? entries.slice(0, index + 1)
      : [{ pose, step: null }];
    let currentPose = current[current.length - 1].pose;
    try {
      let samples: Float32Array | null = null;
      if (mode === "full")
        samples = await sampleCadSurface(cadModelUrl, 20000, controller.signal);
      else
        session = await createCadDepthRenderSession(
          cadModelUrl,
          camera,
          source.image.width,
          source.image.height,
        );
      if (cancelled) return;
      worker = new Worker(new URL("./icpWorker.ts", import.meta.url), {
        type: "module",
      });
      const send = (message: object, transfers: Transferable[] = []) =>
        new Promise<number[] | null>((resolve, reject) => {
          rejectPending = reject;
          worker!.onerror = () => {
            rejectPending = null;
            reject(new Error("ICP worker failed."));
          };
          worker!.onmessage = (
            event: MessageEvent<{
              type: string;
              result?: number[];
              message?: string;
            }>,
          ) => {
            rejectPending = null;
            if (event.data.type === "error")
              reject(new Error(event.data.message ?? "ICP failed."));
            else resolve(event.data.result ?? null);
          };
          worker!.postMessage(message, transfers);
        });
      const { width, height } = source.image;
      const { fx, fy, cx, cy } = camera.intrinsics;
      // 大きな画像でも各回の探索点が概ね3万点以下になるようにする。
      const stride = Math.max(
        1,
        Math.ceil(Math.sqrt((width * height) / 30000)),
      );
      if (mode === "full") {
        if (!samples || !source.cloud)
          throw new Error("Full-surface ICP requires a point cloud.");
        const cloud = source.cloud.positions.slice();
        await send(
          {
            type: "init-full",
            cad: samples,
            cloud,
            scale: source.scaleMmPerValue,
            maxDistance,
            plane: method === "plane",
          },
          [samples.buffer, cloud.buffer],
        );
      } else {
        const depth = Float32Array.from(source.image.values);
        await send(
          {
            type: "init",
            depth,
            config: [
              width,
              height,
              fx,
              fy,
              cx,
              cy,
              source.scaleMmPerValue,
              maxDistance,
              radius,
              method === "plane" ? 1 : 0,
              stride,
            ],
          },
          [depth.buffer],
        );
      }
      for (let i = 0; i < iterations; i++) {
        if (cancelled) break;
        let result: number[] | null;
        if (mode === "full")
          result = await send({
            type: "step-full",
            pose: [
              ...currentPose.rotationMatrix.flat(),
              ...currentPose.translation,
            ],
          });
        else {
          if (!session) throw new Error("CAD depth renderer is unavailable.");
          const cad = session.render(currentPose).values;
          result = await send({ type: "step", cad }, [cad.buffer]);
        }
        if (cancelled || !result) break;
        const step = composeIcpStep(currentPose, result);
        currentPose = step.pose;
        current.push({ pose: currentPose, step });
        setEntries([...current]);
        setIndex(current.length - 1);
        onPreview(currentPose);
        if (step.translationMm < 0.005 && step.rotationDegrees < 0.002) break;
      }
    } catch (reason) {
      if (!cancelled)
        setError(reason instanceof Error ? reason.message : "ICP failed.");
    } finally {
      worker?.terminate();
      session?.dispose();
      if (generation.current === currentGeneration) {
        cancelRef.current = null;
        setRunning(false);
      }
    }
  }

  const unsupportedDistortion =
    camera &&
    Object.values(camera.distortion).some(
      (v) => !Number.isFinite(v) || Math.abs(v) > Number.EPSILON,
    );
  const ready = Boolean(
    pose &&
    camera &&
    source &&
    cadModelUrl &&
    (mode !== "full" || source.cloud) &&
    !unsupportedDistortion &&
    !disabled,
  );
  const selected = entries[index];
  const step = selected?.step;
  return (
    <section className="icp-panel">
      <h4>ICP</h4>
      <p className="pose-help">
        {mode === "full"
          ? "Aligns the full CAD surface with nearby observed 3D points. Background points may affect the result."
          : "Aligns the rendered visible CAD surface with valid depth."}{" "}
        Preview is not saved until Apply.
      </p>
      {unsupportedDistortion && (
        <p className="pnp-error">ICP requires zero camera distortion.</p>
      )}
      <div className="icp-options">
        <label>
          Input
          <select
            value={mode}
            disabled={running}
            onChange={(event) => {
              clear();
              setMode(event.target.value);
            }}
          >
            <option value="projective">Visible surface and depth</option>
            <option value="full">Full surface and point cloud</option>
          </select>
        </label>
        <label>
          Method{" "}
          <select
            value={method}
            disabled={running}
            onChange={(event) => {
              clear();
              setMethod(event.target.value);
            }}
          >
            <option value="plane">Point-to-plane</option>
            <option value="point">Point-to-point</option>
          </select>
        </label>
        <label>
          Max distance (mm){" "}
          <input
            type="number"
            min="0.001"
            step="1"
            value={Number.isNaN(maxDistance) ? "" : maxDistance}
            disabled={running}
            onChange={(event) => {
              clear();
              setMaxDistance(event.currentTarget.valueAsNumber);
            }}
          />
        </label>
        {mode === "projective" && (
          <label>
            Search radius (px){" "}
            <input
              type="number"
              min="0"
              max="8"
              step="1"
              value={Number.isNaN(radius) ? "" : radius}
              disabled={running}
              onChange={(event) => {
                clear();
                setRadius(event.currentTarget.valueAsNumber);
              }}
            />
          </label>
        )}
      </div>
      {mode === "full" && !source?.cloud && (
        <p className="pose-help">
          Load a PLY or PCD point cloud for full-surface ICP.
        </p>
      )}
      <div className="pose-actions">
        <button
          type="button"
          disabled={!ready || running}
          onClick={() => void run(1)}
        >
          One iteration
        </button>
        <button
          type="button"
          disabled={!ready || running}
          onClick={() => void run(10)}
        >
          Run up to 10
        </button>
        <button
          type="button"
          disabled={!running}
          onClick={() => {
            generation.current += 1;
            cancelRef.current?.();
            cancelRef.current = null;
            setRunning(false);
          }}
        >
          Stop
        </button>
      </div>
      {running && <p role="status">Calculating ICP…</p>}
      {error && (
        <p className="pnp-error" role="alert">
          {error}
        </p>
      )}
      {entries.length > 1 && (
        <>
          <div className="pose-actions">
            <button
              type="button"
              disabled={running || index === 0}
              onClick={() => select(index - 1)}
            >
              Previous
            </button>
            <span>
              Iteration {index} / {entries.length - 1}
            </span>
            <button
              type="button"
              disabled={running || index >= entries.length - 1}
              onClick={() => select(index + 1)}
            >
              Next
            </button>
            <button
              type="button"
              disabled={running || index === 0 || !ready}
              onClick={() => {
                onApply(entries[index].pose);
                clear();
              }}
            >
              Apply
            </button>
            <button type="button" disabled={running} onClick={clear}>
              Discard
            </button>
          </div>
          {step && (
            <div className="pose-metric-values">
              <p>
                <span>
                  Matches /{" "}
                  {mode === "full"
                    ? "nearby observed points"
                    : "CAD candidates"}{" "}
                  before this iteration
                </span>
                <strong>
                  {step.count.toLocaleString()} /{" "}
                  {step.candidates.toLocaleString()} (
                  {((100 * step.count) / step.candidates).toFixed(1)}%)
                </strong>
              </p>
              <p>
                <span>Match distance RMSE before this iteration</span>
                <strong>{step.rmse.toFixed(3)} mm</strong>
              </p>
              <p>
                <span>Iteration change</span>
                <strong>
                  {step.translationMm.toFixed(3)} mm,{" "}
                  {step.rotationDegrees.toFixed(3)}°
                </strong>
              </p>
              {(step.count < 30 || step.count / step.candidates < 0.2) && (
                <p className="pnp-error">
                  Few points matched. The estimated pose may be unreliable.
                </p>
              )}
              {step.weak && (
                <p className="pnp-error">
                  Some directions are weakly constrained by the observed
                  geometry. Check the pose and reprojection error.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
export default IcpPanel;
