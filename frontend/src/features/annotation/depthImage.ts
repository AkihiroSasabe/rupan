export type DepthImage = {
  width: number;
  height: number;
  values: Uint16Array | Float32Array;
};

export const MAX_DEPTH_PIXELS = 16_777_216;

export function isValidDepth(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

export type DepthStatistics = {
  minValue: number;
  medianValue: number;
  maxValue: number;
};

export function calculateDepthStatistics(
  image: DepthImage,
): DepthStatistics | null {
  const { values } = image;
  if (values instanceof Float32Array) {
    let count = 0;
    for (const value of values) {
      if (isValidDepth(value)) count += 1;
    }
    if (count === 0) return null;

    // 元の画素位置を保つため、有効値だけを別の配列へコピーして数値順に並べる。
    const sorted = new Float32Array(count);
    let index = 0;
    for (const value of values) {
      if (isValidDepth(value)) sorted[index++] = value;
    }
    sorted.sort();
    return {
      minValue: sorted[0],
      medianValue:
        (sorted[Math.floor((count - 1) / 2)] + sorted[Math.floor(count / 2)]) /
        2,
      maxValue: sorted[count - 1],
    };
  }

  // uint16では値ごとの個数を数え、従来どおりソートせずに中央値を求める。
  const counts = new Uint32Array(65_536);
  let count = 0;
  let minValue = Infinity;
  let maxValue = -Infinity;
  for (const value of values) {
    if (!isValidDepth(value)) continue;
    counts[value] += 1;
    count += 1;
    minValue = Math.min(minValue, value);
    maxValue = Math.max(maxValue, value);
  }
  if (count === 0) return null;

  const lowerIndex = Math.floor((count - 1) / 2);
  const upperIndex = Math.floor(count / 2);
  let cumulative = 0;
  let lower = 0;
  for (let value = minValue; value <= maxValue; value += 1) {
    cumulative += counts[value];
    if (cumulative > lowerIndex && lower === 0) lower = value;
    if (cumulative > upperIndex) {
      return { minValue, medianValue: (lower + value) / 2, maxValue };
    }
  }
  return null;
}
