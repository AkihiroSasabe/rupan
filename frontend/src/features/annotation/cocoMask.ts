export function encodeCocoMask(
  mask: Uint8Array,
  width: number,
  height: number,
) {
  if (mask.length !== width * height) throw new Error("Invalid mask size.");
  const runs: number[] = [];
  let previous = 0,
    run = 0,
    area = 0;
  let minX = width,
    minY = height,
    maxX = -1,
    maxY = -1;
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      const value = mask[y * width + x] ? 1 : 0;
      if (value !== previous) {
        runs.push(run);
        run = 0;
        previous = value;
      }
      run++;
      if (value) {
        area++;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  }
  runs.push(run);
  let counts = "";
  for (let i = 0; i < runs.length; i++) {
    let value = runs[i] - (i > 2 ? runs[i - 2] : 0);
    let more: boolean;
    do {
      let c = value & 31;
      value >>= 5;
      more = (c & 16) !== 0 ? value !== -1 : value !== 0;
      if (more) c |= 32;
      counts += String.fromCharCode(c + 48);
    } while (more);
  }
  return {
    encoding: "coco_compressed_rle",
    size: [height, width],
    counts,
    area,
    bbox: area
      ? {
          min_x: minX,
          min_y: minY,
          width: maxX - minX + 1,
          height: maxY - minY + 1,
        }
      : null,
  };
}
