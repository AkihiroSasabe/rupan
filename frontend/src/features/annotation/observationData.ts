import { decodeDepthImage } from "./depthDecoder.ts";
import type { DepthImage } from "./depthImage.ts";
import { decodePointCloud, type PointCloudData } from "./pointCloudData.ts";

export type ObservationData =
  | { kind: "depth"; image: DepthImage }
  | { kind: "point-cloud"; cloud: PointCloudData };

export async function decodeObservationData(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<ObservationData> {
  signal?.throwIfAborted();
  // ファイル名ではなく内容で画像と点群を判定する。
  if (
    (bytes[0] === 137 && bytes[1] === 80) ||
    (bytes[0] === 73 && bytes[1] === 73) ||
    (bytes[0] === 77 && bytes[1] === 77)
  ) {
    return { kind: "depth", image: await decodeDepthImage(bytes, signal) };
  }
  return { kind: "point-cloud", cloud: decodePointCloud(bytes) };
}
