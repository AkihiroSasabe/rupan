import { decodeDepthPng } from "./depthPng.ts";
import type { DepthImage } from "./depthImage.ts";

export async function decodeDepthImage(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<DepthImage> {
  // 拡張子やMIME型ではなく、ファイル先頭の識別情報で形式を判定する。
  signal?.throwIfAborted();
  if (
    bytes[0] === 137 &&
    bytes[1] === 80 &&
    bytes[2] === 78 &&
    bytes[3] === 71
  ) {
    return decodeDepthPng(bytes);
  }
  if (
    (bytes[0] === 73 && bytes[1] === 73 && bytes[2] === 42 && bytes[3] === 0) ||
    (bytes[0] === 77 && bytes[1] === 77 && bytes[2] === 0 && bytes[3] === 42)
  ) {
    // TIFFを開くときだけライブラリを読み込み、PNG利用時の初期読み込みを増やさない。
    const { decodeDepthTiff } = await import("./depthTiff.ts");
    signal?.throwIfAborted();
    return decodeDepthTiff(bytes, signal);
  }
  throw new Error(
    "Select a 16-bit grayscale PNG or a float32 TIFF (classic TIFF, not BigTIFF).",
  );
}
