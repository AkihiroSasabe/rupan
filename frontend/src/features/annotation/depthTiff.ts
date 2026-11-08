import { fromArrayBuffer } from "geotiff";
import { MAX_DEPTH_PIXELS, type DepthImage } from "./depthImage.ts";

export async function decodeDepthTiff(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<DepthImage> {
  signal?.throwIfAborted();
  // 部分配列でも対象のファイルだけを渡し、元のバッファ全体を誤って読まない。
  const buffer =
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : bytes.slice().buffer;
  const tiff = await fromArrayBuffer(buffer);
  const image = await tiff.getImage(0);
  const directory = image.getFileDirectory();
  // 全ページを走査せず、次ページの有無だけで複数ページを拒否する。
  // SubIFDsに付属する縮小画像は使わず、先頭ページの元解像度だけを読む。
  if (directory.nextIFDByteOffset !== 0) {
    throw new Error("Depth TIFF must contain exactly one page.");
  }

  const width = image.getWidth();
  const height = image.getHeight();
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width * height > MAX_DEPTH_PIXELS
  ) {
    throw new Error(
      `Depth TIFF must contain 1 to ${MAX_DEPTH_PIXELS.toLocaleString("en-US")} pixels.`,
    );
  }
  if (
    image.getSamplesPerPixel() !== 1 ||
    image.getBitsPerSample() !== 32 ||
    image.getSampleFormat() !== 3
  ) {
    throw new Error(
      "Select a single-channel, 32-bit floating-point depth TIFF.",
    );
  }
  if ((await directory.loadValue("PhotometricInterpretation")) !== 1) {
    throw new Error("Depth TIFF must use BlackIsZero grayscale samples.");
  }
  const orientation = (await directory.loadValue("Orientation")) ?? 1;
  if (orientation !== 1) {
    throw new Error(
      "Depth TIFF must use top-left orientation (Orientation=1).",
    );
  }
  const compression = (await directory.loadValue("Compression")) ?? 1;
  if (![1, 5, 8, 32946].includes(compression)) {
    throw new Error(
      "Depth TIFF compression must be uncompressed, LZW or Deflate.",
    );
  }
  const predictor = (await directory.loadValue("Predictor")) ?? 1;
  if (![1, 3].includes(predictor) || (compression === 1 && predictor !== 1)) {
    throw new Error(
      "Depth TIFF uses an unsupported predictor. Use no predictor or the floating-point predictor.",
    );
  }

  signal?.throwIfAborted();
  const values = await image.readRasters({
    samples: [0],
    interleave: true,
    signal,
  });
  signal?.throwIfAborted();
  if (!(values instanceof Float32Array) || values.length !== width * height) {
    throw new Error(
      "The decoded TIFF depth array does not match its image size.",
    );
  }
  return { width, height, values };
}
