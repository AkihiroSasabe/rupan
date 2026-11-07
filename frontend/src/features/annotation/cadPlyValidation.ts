type Property = { name: string; type: string; countType?: string };
type Element = { name: string; count: number; properties: Property[] };

// ローダーが扱わない多角形や点群を、面の欠落したモデルとして表示しないよう事前検証する。
export function validatePlyFaces(data: ArrayBuffer) {
  const bytes = new Uint8Array(data);
  const headerText = new TextDecoder().decode(bytes.subarray(0, 1024 * 1024));
  const end = /^end_header[\t ]*\r?\n/m.exec(headerText);
  if (!headerText.startsWith("ply\n") && !headerText.startsWith("ply\r\n"))
    throw new Error("Invalid PLY header.");
  if (!end) throw new Error("Missing or oversized PLY header.");
  const header = headerText.slice(0, end.index + end[0].length);
  const offset = new TextEncoder().encode(header).length;
  const format = /^format (\S+) 1\.0\r?$/m.exec(header)?.[1];
  if (
    !["ascii", "binary_little_endian", "binary_big_endian"].includes(
      format ?? "",
    )
  )
    throw new Error("Unsupported PLY encoding.");
  const elements: Element[] = [];
  for (const line of header.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (fields[0] === "element") {
      const count = Number(fields[2]);
      if (!Number.isSafeInteger(count) || count < 0)
        throw new Error("Invalid PLY element count.");
      elements.push({ name: fields[1]!, count, properties: [] });
    } else if (fields[0] === "property") {
      const element = elements.at(-1);
      if (!element) throw new Error("Invalid PLY property.");
      element.properties.push(
        fields[1] === "list"
          ? { name: fields[4]!, type: fields[3]!, countType: fields[2]! }
          : { name: fields[2]!, type: fields[1]! },
      );
    }
  }
  const vertexCount =
    elements.find((element) => element.name === "vertex")?.count ?? 0;
  const faces = elements.find((element) => element.name === "face");
  if (!faces?.count)
    throw new Error(
      "This PLY contains only points. A CAD model with surface faces is required.",
    );
  if (
    !faces.properties.some(
      (property) =>
        ["vertex_indices", "vertex_index"].includes(property.name) &&
        property.countType,
    )
  )
    throw new Error("PLY surface faces have no vertex indices.");
  const tokens =
    format === "ascii"
      ? new TextDecoder().decode(bytes.subarray(offset)).matchAll(/\S+/g)
      : null;
  const view = new DataView(data);
  const littleEndian = format === "binary_little_endian";
  let cursor = offset;
  const scalarTypes: Record<string, [number, (offset: number) => number]> = {
    char: [1, (i) => view.getInt8(i)],
    int8: [1, (i) => view.getInt8(i)],
    uchar: [1, (i) => view.getUint8(i)],
    uint8: [1, (i) => view.getUint8(i)],
    short: [2, (i) => view.getInt16(i, littleEndian)],
    int16: [2, (i) => view.getInt16(i, littleEndian)],
    ushort: [2, (i) => view.getUint16(i, littleEndian)],
    uint16: [2, (i) => view.getUint16(i, littleEndian)],
    int: [4, (i) => view.getInt32(i, littleEndian)],
    int32: [4, (i) => view.getInt32(i, littleEndian)],
    uint: [4, (i) => view.getUint32(i, littleEndian)],
    uint32: [4, (i) => view.getUint32(i, littleEndian)],
    float: [4, (i) => view.getFloat32(i, littleEndian)],
    float32: [4, (i) => view.getFloat32(i, littleEndian)],
    double: [8, (i) => view.getFloat64(i, littleEndian)],
    float64: [8, (i) => view.getFloat64(i, littleEndian)],
  };
  function read(type: string): number {
    const scalar = scalarTypes[type];
    if (!scalar) throw new Error(`Unsupported PLY property type: ${type}`);
    if (tokens) {
      const token = tokens.next();
      if (token.done) throw new Error("Truncated PLY data.");
      const value = Number(token.value[0]);
      if (!Number.isFinite(value))
        throw new Error(
          "The PLY model contains invalid coordinates or property values.",
        );
      return value;
    }
    if (cursor + scalar[0] > data.byteLength)
      throw new Error("Truncated PLY data.");
    const value = scalar[1](cursor);
    cursor += scalar[0];
    return value;
  }
  for (const element of elements) {
    if (element.count && !element.properties.length)
      throw new Error("Missing PLY properties.");
    for (let i = 0; i < element.count; i++) {
      for (const property of element.properties) {
        if (!property.countType) {
          read(property.type);
          continue;
        }
        const count = read(property.countType);
        if (
          !Number.isSafeInteger(count) ||
          count < 0 ||
          count > data.byteLength
        )
          throw new Error("Invalid PLY list length.");
        const isFace =
          element.name === "face" &&
          ["vertex_indices", "vertex_index"].includes(property.name);
        if (isFace && count !== 3 && count !== 4)
          throw new Error(
            "PLY faces must be triangles or quads. Triangulate the model before importing.",
          );
        for (let j = 0; j < count; j++) {
          const value = read(property.type);
          if (
            isFace &&
            (!Number.isInteger(value) || value < 0 || value >= vertexCount)
          )
            throw new Error("The PLY model has invalid face indices.");
        }
      }
    }
  }
}
