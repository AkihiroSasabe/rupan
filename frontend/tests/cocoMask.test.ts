import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeCocoMask } from "../src/features/annotation/cocoMask.ts";

// COCOの復号規則で展開し、列優先のマスクに戻す。
function decode(counts: string, width: number, height: number) {
  const runs: number[] = [];
  let offset = 0;
  while (offset < counts.length) {
    let value = 0,
      shift = 0,
      code = 0;
    do {
      code = counts.charCodeAt(offset++) - 48;
      value |= (code & 31) << shift;
      shift += 5;
    } while (code & 32);
    if (code & 16) value |= -1 << shift;
    if (runs.length > 2) value += runs[runs.length - 2];
    runs.push(value);
  }
  const result = new Uint8Array(width * height);
  let index = 0;
  runs.forEach((run, i) => {
    for (let j = 0; j < run; j++, index++)
      result[(index % height) * width + Math.floor(index / height)] = i % 2;
  });
  assert.equal(index, width * height);
  return result;
}

test("COCO圧縮RLEは列優先でマスクを復元し、面積とbboxも一致する", () => {
  const mask = Uint8Array.from([0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0]);
  const encoded = encodeCocoMask(mask, 4, 3);
  assert.deepEqual(encoded.size, [3, 4]);
  assert.equal(encoded.area, 4);
  assert.deepEqual(encoded.bbox, { min_x: 1, min_y: 0, width: 2, height: 3 });
  assert.deepEqual(decode(encoded.counts, 4, 3), mask);
  assert.equal(encodeCocoMask(Uint8Array.from([0, 0, 0, 0]), 2, 2).counts, "4");
  assert.equal(
    encodeCocoMask(Uint8Array.from([1, 1, 1, 1]), 2, 2).counts,
    "04",
  );
  assert.equal(encodeCocoMask(Uint8Array.from([0, 0, 0, 0]), 2, 2).bbox, null);
});
