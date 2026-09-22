import { unzlibSync } from "fflate";

export type DepthImage = {
  width: number;
  height: number;
  values: Uint16Array;
};

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const MAX_DEPTH_PIXELS = 16_777_216;

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset] * 2 ** 24 +
    bytes[offset + 1] * 2 ** 16 +
    bytes[offset + 2] * 2 ** 8 +
    bytes[offset + 3]
  );
}

function paethPredictor(
  left: number,
  above: number,
  upperLeft: number,
): number {
  const prediction = left + above - upperLeft;
  const leftDistance = Math.abs(prediction - left);
  const aboveDistance = Math.abs(prediction - above);
  const upperLeftDistance = Math.abs(prediction - upperLeft);

  if (leftDistance <= aboveDistance && leftDistance <= upperLeftDistance) {
    return left;
  }
  if (aboveDistance <= upperLeftDistance) {
    return above;
  }
  return upperLeft;
}

/**
 * 16-bitグレースケール・非インターレースPNGを深度値へ復元する。
 * Canvas経由では16-bit値が8-bitへ縮小される可能性があるため、PNG本体を読む。
 */
export function decodeDepthPng(pngBytes: Uint8Array): DepthImage {
  if (
    pngBytes.length < PNG_SIGNATURE.length ||
    PNG_SIGNATURE.some((byte, index) => pngBytes[index] !== byte)
  ) {
    throw new Error("The selected file is not a PNG.");
  }

  let offset = PNG_SIGNATURE.length;
  let width = 0;
  let height = 0;
  let hasHeader = false;
  let hasEnd = false;
  const compressedParts: Uint8Array[] = [];
  let compressedLength = 0;

  while (offset < pngBytes.length) {
    if (offset + 12 > pngBytes.length) {
      throw new Error("The PNG file ended unexpectedly.");
    }

    const length = readUint32(pngBytes, offset);
    const typeOffset = offset + 4;
    const dataOffset = offset + 8;
    const dataEnd = dataOffset + length;
    const nextOffset = dataEnd + 4;

    if (dataEnd < dataOffset || nextOffset > pngBytes.length) {
      throw new Error("The PNG chunk length is invalid.");
    }

    const type = String.fromCharCode(
      pngBytes[typeOffset],
      pngBytes[typeOffset + 1],
      pngBytes[typeOffset + 2],
      pngBytes[typeOffset + 3],
    );

    if (type === "IHDR") {
      if (hasHeader || length !== 13) {
        throw new Error("The PNG header is invalid.");
      }

      width = readUint32(pngBytes, dataOffset);
      height = readUint32(pngBytes, dataOffset + 4);
      const bitDepth = pngBytes[dataOffset + 8];
      const colorType = pngBytes[dataOffset + 9];
      const compressionMethod = pngBytes[dataOffset + 10];
      const filterMethod = pngBytes[dataOffset + 11];
      const interlaceMethod = pngBytes[dataOffset + 12];

      if (
        width === 0 ||
        height === 0 ||
        width * height > MAX_DEPTH_PIXELS ||
        bitDepth !== 16 ||
        colorType !== 0 ||
        compressionMethod !== 0 ||
        filterMethod !== 0 ||
        interlaceMethod !== 0
      ) {
        throw new Error("Select a 16-bit grayscale, non-interlaced PNG.");
      }

      hasHeader = true;
    } else if (type === "IDAT") {
      if (!hasHeader) {
        throw new Error("The PNG contains image data before its header.");
      }
      const part = pngBytes.slice(dataOffset, dataEnd);
      compressedParts.push(part);
      compressedLength += part.length;
    } else if (type === "IEND") {
      hasEnd = true;
      break;
    }

    offset = nextOffset;
  }

  if (!hasHeader || !hasEnd || compressedParts.length === 0) {
    throw new Error("The PNG does not contain readable depth image data.");
  }

  const compressed = new Uint8Array(compressedLength);
  let compressedOffset = 0;
  compressedParts.forEach((part) => {
    compressed.set(part, compressedOffset);
    compressedOffset += part.length;
  });

  let raw: Uint8Array;
  try {
    raw = unzlibSync(compressed);
  } catch {
    throw new Error("The PNG compressed data could not be decompressed.");
  }

  const rowByteLength = width * 2;
  const expectedLength = height * (rowByteLength + 1);
  if (raw.length !== expectedLength) {
    throw new Error("The decompressed PNG size is invalid.");
  }

  const values = new Uint16Array(width * height);
  const previousRow = new Uint8Array(rowByteLength);
  const currentRow = new Uint8Array(rowByteLength);
  let rawOffset = 0;

  for (let y = 0; y < height; y += 1) {
    const filterType = raw[rawOffset];
    rawOffset += 1;

    for (let x = 0; x < rowByteLength; x += 1) {
      const source = raw[rawOffset + x];
      const left = x >= 2 ? currentRow[x - 2] : 0;
      const above = previousRow[x];
      const upperLeft = x >= 2 ? previousRow[x - 2] : 0;

      switch (filterType) {
        case 0:
          currentRow[x] = source;
          break;
        case 1:
          currentRow[x] = (source + left) & 0xff;
          break;
        case 2:
          currentRow[x] = (source + above) & 0xff;
          break;
        case 3:
          currentRow[x] = (source + Math.floor((left + above) / 2)) & 0xff;
          break;
        case 4:
          currentRow[x] =
            (source + paethPredictor(left, above, upperLeft)) & 0xff;
          break;
        default:
          throw new Error("The PNG uses an unsupported filter.");
      }
    }

    for (let x = 0; x < width; x += 1) {
      const byteOffset = x * 2;
      values[y * width + x] =
        currentRow[byteOffset] * 256 + currentRow[byteOffset + 1];
    }

    previousRow.set(currentRow);
    rawOffset += rowByteLength;
  }

  return { width, height, values };
}
