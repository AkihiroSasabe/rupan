import { Color, SRGBColorSpace } from "three";
import { MAX_DEPTH_PIXELS, type DepthImage } from "./depthImage.ts";
import type { Camera, ImageSize } from "./types.ts";

export type PointCloudData = {
  // 元ファイルと同じ単位のRGBカメラ座標。表示用の軸反転はここでは行わない。
  positions: Float32Array;
  colors: Float32Array | null;
};

export const MAX_POINT_CLOUD_POINTS = 16_777_216;
const MAX_BYTES = 512 * 1024 * 1024;

type Field = { name: string; type: string; count: number; listType?: string };
type Element = { name: string; count: number; fields: Field[] };

const scalarSizes: Record<string, number> = {
  char: 1,
  int8: 1,
  uchar: 1,
  uint8: 1,
  short: 2,
  int16: 2,
  ushort: 2,
  uint16: 2,
  int: 4,
  int32: 4,
  uint: 4,
  uint32: 4,
  float: 4,
  float32: 4,
  double: 8,
  float64: 8,
};

function integer(
  value: number,
  label: string,
  maximum = MAX_POINT_CLOUD_POINTS,
) {
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum)
    throw new Error(`Invalid or oversized point cloud ${label}.`);
  return value;
}

function scalarSize(type: string) {
  const size = scalarSizes[type];
  if (!size) throw new Error(`Unsupported point cloud scalar type: ${type}.`);
  return size;
}

function binaryValue(
  view: DataView,
  offset: number,
  type: string,
  little: boolean,
) {
  switch (type) {
    case "char":
    case "int8":
      return view.getInt8(offset);
    case "uchar":
    case "uint8":
      return view.getUint8(offset);
    case "short":
    case "int16":
      return view.getInt16(offset, little);
    case "ushort":
    case "uint16":
      return view.getUint16(offset, little);
    case "int":
    case "int32":
      return view.getInt32(offset, little);
    case "uint":
    case "uint32":
      return view.getUint32(offset, little);
    case "float":
    case "float32":
      return view.getFloat32(offset, little);
    case "double":
    case "float64":
      return view.getFloat64(offset, little);
    default:
      throw new Error(`Unsupported point cloud scalar type: ${type}.`);
  }
}

function asciiReader(bytes: Uint8Array) {
  const tokens = new TextDecoder().decode(bytes).matchAll(/\S+/g);
  return () => {
    const token = tokens.next();
    if (token.done) throw new Error("Truncated point cloud data.");
    const text = token.value[0];
    // センサーが出力する無効点は許容するが、数値でない文字列は破損として扱う。
    if (/^[+-]?nan$/i.test(text)) return NaN;
    if (/^[+]?inf(?:inity)?$/i.test(text)) return Infinity;
    if (/^-inf(?:inity)?$/i.test(text)) return -Infinity;
    const value = Number(text);
    if (!Number.isFinite(value)) throw new Error("Invalid point cloud number.");
    return value;
  };
}

function createOutput(count: number, fields: Field[]) {
  if (!count) throw new Error("The point cloud has no points.");
  if (
    !["x", "y", "z"].every((name) =>
      fields.some((f) => f.name === name && f.count === 1 && !f.listType),
    )
  )
    throw new Error("The point cloud must contain scalar x, y and z fields.");
  const positions = new Float32Array(count * 3);
  const rgbFields = ["red", "green", "blue"].every((name) =>
    fields.some((f) => f.name === name),
  );
  const packedField = fields.find(
    (f) => ["rgb", "rgba"].includes(f.name) && f.count === 1,
  );
  const colors = rgbFields || packedField ? new Float32Array(count * 3) : null;
  const packed = new DataView(new ArrayBuffer(4));
  const color = new Color();
  return {
    positions,
    colors,
    set(index: number, values: Record<string, number>) {
      positions.set([values.x, values.y, values.z], index * 3);
      if (!colors) return;
      if (packedField) {
        if (packedField.type === "float" || packedField.type === "float32")
          packed.setFloat32(0, values[packedField.name], true);
        else packed.setUint32(0, values[packedField.name], true);
        const rgb = packed.getUint32(0, true);
        color.setRGB(
          ((rgb >>> 16) & 255) / 255,
          ((rgb >>> 8) & 255) / 255,
          (rgb & 255) / 255,
          SRGBColorSpace,
        );
      } else {
        const channels = ["red", "green", "blue"].map((name) => {
          const type = fields.find((f) => f.name === name)!.type;
          const scale = ["uchar", "uint8"].includes(type)
            ? 255
            : ["ushort", "uint16"].includes(type)
              ? 65535
              : 1;
          return Math.max(0, Math.min(1, values[name] / scale));
        });
        color.setRGB(channels[0], channels[1], channels[2], SRGBColorSpace);
      }
      colors.set(color.toArray(), index * 3);
    },
  };
}

function decodePly(
  bytes: Uint8Array,
  header: string,
  offset: number,
): PointCloudData {
  const format = /^format\s+(\S+)\s+1\.0\s*$/m.exec(header)?.[1];
  if (
    !["ascii", "binary_little_endian", "binary_big_endian"].includes(
      format ?? "",
    )
  )
    throw new Error("Unsupported PLY encoding.");
  const elements: Element[] = [];
  for (const line of header.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts[0] === "element") {
      elements.push({
        name: parts[1],
        count: integer(Number(parts[2]), "element count"),
        fields: [],
      });
    } else if (parts[0] === "property") {
      const element = elements.at(-1);
      if (!element) throw new Error("Invalid PLY property.");
      const list = parts[1] === "list";
      const field: Field = {
        name: parts[list ? 4 : 2],
        type: parts[list ? 3 : 1],
        count: 1,
        listType: list ? parts[2] : undefined,
      };
      scalarSize(field.type);
      if (field.listType) scalarSize(field.listType);
      element.fields.push(field);
    }
  }
  const vertex = elements.find((e) => e.name === "vertex");
  if (!vertex) throw new Error("The PLY has no vertex element.");
  const output = createOutput(vertex.count, vertex.fields);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const next = format === "ascii" ? asciiReader(bytes.subarray(offset)) : null;
  let cursor = offset;
  function read(type: string): number {
    if (next) return next();
    const size = scalarSize(type);
    if (cursor + size > bytes.length) throw new Error("Truncated PLY data.");
    const value = binaryValue(
      view,
      cursor,
      type,
      format === "binary_little_endian",
    );
    cursor += size;
    return value;
  }
  for (const element of elements) {
    if (element.count && !element.fields.length)
      throw new Error("Missing PLY properties.");
    for (let i = 0; i < element.count; i++) {
      const values: Record<string, number> = {};
      for (const field of element.fields) {
        if (field.listType) {
          const count = integer(
            read(field.listType),
            "list length",
            bytes.length,
          );
          for (let j = 0; j < count; j++) read(field.type);
        } else values[field.name] = read(field.type);
      }
      // 面が含まれていても再メッシュ化せず、元の頂点だけを点群として読む。
      if (element === vertex) output.set(i, values);
    }
  }
  return output;
}

function decompressLzf(input: Uint8Array, size: number) {
  const output = new Uint8Array(size);
  let source = 0;
  let target = 0;
  while (source < input.length) {
    const control = input[source++];
    if (control < 32) {
      const length = control + 1;
      if (source + length > input.length || target + length > size)
        throw new Error("Invalid compressed PCD data.");
      output.set(input.subarray(source, source + length), target);
      source += length;
      target += length;
    } else {
      let length = control >>> 5;
      let reference = target - ((control & 31) << 8) - 1;
      if (length === 7) {
        if (source >= input.length)
          throw new Error("Truncated compressed PCD data.");
        length += input[source++];
      }
      if (source >= input.length)
        throw new Error("Truncated compressed PCD data.");
      reference -= input[source++];
      length += 2;
      if (reference < 0 || target + length > size)
        throw new Error("Invalid compressed PCD data.");
      for (let j = 0; j < length; j++) output[target++] = output[reference++];
    }
  }
  if (target !== size) throw new Error("Truncated compressed PCD data.");
  return output;
}

function decodePcd(
  bytes: Uint8Array,
  header: string,
  offset: number,
): PointCloudData {
  const entries = new Map(
    header.split(/\r?\n/).map((line) => {
      const [name, ...values] = line.replace(/#.*/, "").trim().split(/\s+/);
      return [name, values] as const;
    }),
  );
  const names = entries.get("FIELDS") ?? [];
  const sizes = entries.get("SIZE") ?? [];
  const types = entries.get("TYPE") ?? [];
  const counts = entries.get("COUNT") ?? names.map(() => "1");
  if (
    !names.length ||
    new Set(names).size !== names.length ||
    [sizes, types, counts].some((a) => a.length !== names.length)
  )
    throw new Error("Invalid PCD fields.");
  const width = integer(Number(entries.get("WIDTH")?.[0]), "width");
  const height = integer(Number(entries.get("HEIGHT")?.[0]), "height");
  const count = integer(
    Number(entries.get("POINTS")?.[0] ?? width * height),
    "point count",
  );
  if (count !== width * height)
    throw new Error("PCD dimensions do not match POINTS.");
  const fields = names.map((name, i): Field => {
    const type = (
      {
        F: { 4: "float32", 8: "float64" },
        I: { 1: "int8", 2: "int16", 4: "int32" },
        U: { 1: "uint8", 2: "uint16", 4: "uint32" },
      } as Record<string, Record<string, string>>
    )[types[i]]?.[sizes[i]];
    scalarSize(type);
    const fieldCount = integer(Number(counts[i]), "field count");
    if (!fieldCount) throw new Error("Invalid PCD field count.");
    return { name, type, count: fieldCount };
  });
  const rowSize = fields.reduce(
    (sum, f) => sum + scalarSize(f.type) * f.count,
    0,
  );
  const byteCount = integer(rowSize * count, "data size", MAX_BYTES);
  const format = entries.get("DATA")?.[0];
  if (!["ascii", "binary", "binary_compressed"].includes(format ?? ""))
    throw new Error("Unsupported PCD encoding.");
  let payload = bytes.subarray(offset);
  if (format === "binary_compressed") {
    if (payload.length < 8) throw new Error("Truncated compressed PCD header.");
    const lengths = new DataView(
      payload.buffer,
      payload.byteOffset,
      payload.byteLength,
    );
    const compressed = lengths.getUint32(0, true);
    if (
      lengths.getUint32(4, true) !== byteCount ||
      compressed > payload.length - 8
    )
      throw new Error("Invalid compressed PCD size.");
    payload = decompressLzf(payload.subarray(8, 8 + compressed), byteCount);
  } else if (format === "binary" && payload.length < byteCount)
    throw new Error("Truncated binary PCD data.");
  const output = createOutput(count, fields);
  const next = format === "ascii" ? asciiReader(payload) : null;
  const view = new DataView(
    payload.buffer,
    payload.byteOffset,
    payload.byteLength,
  );
  for (let i = 0; i < count; i++) {
    const values: Record<string, number> = {};
    let fieldOffset = 0;
    for (const field of fields) {
      const size = scalarSize(field.type);
      for (let j = 0; j < field.count; j++) {
        const location =
          format === "binary_compressed"
            ? count * fieldOffset + (i * field.count + j) * size
            : i * rowSize + fieldOffset + j * size;
        const value = next
          ? next()
          : binaryValue(view, location, field.type, true);
        if (j === 0) values[field.name] = value;
      }
      fieldOffset += size * field.count;
    }
    output.set(i, values);
  }
  // VIEWPOINTは撮影視点のメタデータ。入力XYZをRGBカメラ座標としてそのまま扱う。
  return output;
}

export function decodePointCloud(bytes: Uint8Array): PointCloudData {
  if (bytes.length > MAX_BYTES)
    throw new Error("Point cloud files must not exceed 512 MiB.");
  const prefix = new TextDecoder().decode(bytes.subarray(0, 1024 * 1024));
  const isPly = /^ply\r?\n/.test(prefix);
  const end = (
    isPly ? /^end_header[\t ]*\r?\n/m : /^DATA[\t ]+\S+[\t ]*\r?\n/m
  ).exec(prefix);
  if (!end) throw new Error("Missing or oversized PLY/PCD header.");
  const header = prefix.slice(0, end.index + end[0].length);
  const offset = new TextEncoder().encode(header).length;
  const data = isPly
    ? decodePly(bytes, header, offset)
    : decodePcd(bytes, header, offset);
  // NaNを含むセンサーの無効点は、描画と投影の双方から除く。
  let validCount = 0;
  for (let i = 0; i < data.positions.length; i += 3) {
    if (
      !Number.isFinite(data.positions[i]) ||
      !Number.isFinite(data.positions[i + 1]) ||
      !Number.isFinite(data.positions[i + 2])
    )
      continue;
    data.positions.copyWithin(validCount * 3, i, i + 3);
    data.colors?.copyWithin(validCount * 3, i, i + 3);
    validCount++;
  }
  if (!validCount)
    throw new Error("The point cloud contains no finite XYZ points.");
  return validCount * 3 === data.positions.length
    ? data
    : {
        positions: data.positions.slice(0, validCount * 3),
        colors: data.colors?.slice(0, validCount * 3) ?? null,
      };
}

export function projectPointCloudToDepth(
  cloud: PointCloudData,
  camera: Camera,
  size: ImageSize,
): DepthImage {
  const { width, height } = size;
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width * height > MAX_DEPTH_PIXELS
  )
    throw new Error(
      `Projected depth must contain at most ${MAX_DEPTH_PIXELS.toLocaleString()} pixels.`,
    );
  if (camera.imageSize.width !== width || camera.imageSize.height !== height)
    throw new Error("The camera and RGB image sizes do not match.");
  const { fx, fy, cx, cy } = camera.intrinsics;
  if (![fx, fy, cx, cy].every(Number.isFinite) || fx <= 0 || fy <= 0)
    throw new Error("Invalid camera intrinsics.");
  if (
    Object.values(camera.distortion).some(
      (value) => !Number.isFinite(value) || Math.abs(value) > Number.EPSILON,
    )
  )
    throw new Error(
      "Point cloud depth projection requires zero distortion coefficients.",
    );
  const values = new Float32Array(width * height);
  for (let i = 0; i < cloud.positions.length; i += 3) {
    const x = cloud.positions[i];
    const y = cloud.positions[i + 1];
    const z = cloud.positions[i + 2];
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(z) ||
      z <= 0
    )
      continue;
    // 既存の深度点群生成と同じ整数の画素中心へ丸め、小数の誤差による隣画素へのずれを防ぐ。
    const u = Math.round((fx * x) / z + cx);
    const v = Math.round((fy * y) / z + cy);
    if (u < 0 || u >= width || v < 0 || v >= height) continue;
    // 点がない画素は0のままにし、補間や点の拡大は行わない。
    const index = v * width + u;
    if (values[index] === 0 || z < values[index]) values[index] = z;
  }
  return { width, height, values };
}
