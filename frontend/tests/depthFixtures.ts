import { crc32, deflateSync } from "node:zlib";

export function depthPng(values: number[], width = values.length): Uint8Array {
  const height = values.length / width;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 16;
  const raw = Buffer.alloc(height * (1 + width * 2));
  values.forEach((value, index) => {
    const y = Math.floor(index / width);
    raw.writeUInt16BE(value, y * (1 + width * 2) + 1 + (index % width) * 2);
  });
  function chunk(type: string, data: Buffer) {
    const payload = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(payload));
    return Buffer.concat([length, payload, checksum]);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

type TiffOptions = {
  width?: number;
  height?: number;
  littleEndian?: boolean;
  compression?: number;
  predictor?: number;
  orientation?: number;
  bits?: number;
  sampleFormat?: number;
  samples?: number;
  photometric?: number;
  multiplePages?: boolean;
  subImage?: boolean;
};

export function depthTiff(
  values: number[],
  options: TiffOptions = {},
): Uint8Array {
  const width = options.width ?? values.length;
  const height = options.height ?? values.length / width;
  const littleEndian = options.littleEndian ?? true;
  const compression = options.compression ?? 1;
  const predictor = options.predictor ?? 1;
  let raw = new Uint8Array(values.length * 4);
  const rawView = new DataView(raw.buffer);
  values.forEach((value, index) =>
    rawView.setFloat32(index * 4, value, littleEndian),
  );
  if (predictor === 3) {
    // 浮動小数点予測子はバイトごとに並べ替え、行内の差分を保存する。
    const predicted = new Uint8Array(raw.length);
    for (let y = 0; y < height; y += 1) {
      const row = new Uint8Array(width * 4);
      for (let b = 0; b < 4; b += 1) {
        for (let x = 0; x < width; x += 1) {
          row[b * width + x] = raw[y * width * 4 + x * 4 + (3 - b)];
        }
      }
      for (let i = row.length - 1; i > 0; i -= 1) row[i] -= row[i - 1];
      predicted.set(row, y * width * 4);
    }
    raw = predicted;
  }
  let payload: Uint8Array = raw;
  if (compression === 8 || compression === 32946) payload = deflateSync(raw);
  if (compression === 5) {
    // 小さな試験画像用。辞書を毎回リセットして9ビットのLZWコードだけで記述する。
    const codes = [...raw].flatMap((byte) => [256, byte]);
    codes.push(257);
    const bits = codes
      .map((code) => code.toString(2).padStart(9, "0"))
      .join("");
    payload = Uint8Array.from(
      { length: Math.ceil(bits.length / 8) },
      (_, index) =>
        parseInt(bits.slice(index * 8, index * 8 + 8).padEnd(8, "0"), 2),
    );
  }
  const tags = [
    [256, 4, width],
    [257, 4, height],
    [258, 3, options.bits ?? 32],
    [259, 3, compression],
    [262, 3, options.photometric ?? 1],
    [273, 4, 0],
    [274, 3, options.orientation ?? 1],
    [277, 3, options.samples ?? 1],
    [278, 4, height],
    [279, 4, payload.length],
    [284, 3, 1],
    [317, 3, predictor],
    [339, 3, options.sampleFormat ?? 3],
  ];
  if (options.subImage) tags.push([330, 4, 8]);
  tags.sort((a, b) => a[0] - b[0]);
  const dataOffset = 8 + 2 + tags.length * 12 + 4;
  tags.find(([tag]) => tag === 273)![2] = dataOffset;
  const bytes = new Uint8Array(dataOffset + payload.length);
  const view = new DataView(bytes.buffer);
  bytes.set(littleEndian ? [73, 73] : [77, 77]);
  view.setUint16(2, 42, littleEndian);
  view.setUint32(4, 8, littleEndian);
  view.setUint16(8, tags.length, littleEndian);
  tags.forEach(([tag, type, value], index) => {
    const offset = 10 + index * 12;
    view.setUint16(offset, tag, littleEndian);
    view.setUint16(offset + 2, type, littleEndian);
    view.setUint32(offset + 4, 1, littleEndian);
    if (type === 3) view.setUint16(offset + 8, value, littleEndian);
    else view.setUint32(offset + 8, value, littleEndian);
  });
  view.setUint32(dataOffset - 4, options.multiplePages ? 8 : 0, littleEndian);
  bytes.set(payload, dataOffset);
  return bytes;
}
