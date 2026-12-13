import { useEffect, useState } from "react";
import {
  createCadDepthRenderSession,
  type CadDepthRenderSession,
} from "./cadDepthRenderer";
import {
  analyzeDepthResiduals,
  type DepthResidualStatistics,
} from "./depthTranslationRefinement";
import type { DepthImage } from "./depthImage";
import type { PointCloudData } from "./pointCloudData";
import type { Camera, Pose } from "./types";

export type DepthSource = {
  image: DepthImage;
  scaleMmPerValue: number;
  cloud?: PointCloudData | null;
};

export function useDepthStatistics(
  pose: Pose | null,
  camera: Camera | null,
  cadModelUrl: string | null,
  source: DepthSource | null,
) {
  const [loaded, setLoaded] = useState<{
    camera: Camera;
    cadModelUrl: string;
    source: DepthSource;
    session: CadDepthRenderSession | null;
    error: string | null;
  } | null>(null);
  const [result, setResult] = useState<{
    loaded: typeof loaded;
    pose: Pose;
    statistics: DepthResidualStatistics | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    // 切り替え前の深度配列を結果stateからも解放する。
    setLoaded(null);
    setResult(null);
    if (!camera || !cadModelUrl || !source) return;
    let active = true;
    let session: CadDepthRenderSession | null = null;
    async function load(
      camera: Camera,
      cadModelUrl: string,
      source: DepthSource,
    ) {
      try {
        if (
          Object.values(camera.distortion).some(
            (value) => Math.abs(value) > Number.EPSILON,
          )
        ) {
          throw new Error(
            "Depth evaluation requires zero distortion coefficients.",
          );
        }
        session = await createCadDepthRenderSession(
          cadModelUrl,
          camera,
          source.image.width,
          source.image.height,
        );
        if (!active) {
          session.dispose();
          return;
        }
        setLoaded({
          camera: camera,
          cadModelUrl: cadModelUrl,
          source: source,
          session,
          error: null,
        });
      } catch (error) {
        if (active)
          setLoaded({
            camera: camera,
            cadModelUrl: cadModelUrl,
            source: source,
            session: null,
            error:
              error instanceof Error
                ? error.message
                : "Depth evaluation failed.",
          });
      }
    }
    void load(camera, cadModelUrl, source);
    return () => {
      active = false;
      session?.dispose();
    };
  }, [camera, cadModelUrl, source]);

  const current =
    loaded?.camera === camera &&
    loaded?.cadModelUrl === cadModelUrl &&
    loaded?.source === source
      ? loaded
      : null;
  useEffect(() => {
    if (!pose || !current?.session) return;
    const session = current.session;
    // 連続した姿勢変更をまとめ、描画用モデルとWebGLコンテキストは再利用する。
    const timer = window.setTimeout(() => {
      try {
        const statistics = analyzeDepthResiduals(
          session.render(pose),
          current.source.image,
          current.source.scaleMmPerValue,
        );
        setResult({ loaded: current, pose, statistics, error: null });
      } catch (error) {
        setResult({
          loaded: current,
          pose,
          statistics: null,
          error:
            error instanceof Error ? error.message : "Depth evaluation failed.",
        });
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [pose, current]);

  // 結果が計算対象の姿勢・入力と一致する場合だけ表示する。
  const matching =
    result?.pose === pose && result?.loaded === current ? result : null;
  const available = Boolean(pose && camera && cadModelUrl && source);
  return {
    statistics: available ? (matching?.statistics ?? null) : null,
    error: available ? (current?.error ?? matching?.error ?? null) : null,
    isCalculating: available && !current?.error && !matching,
  };
}
