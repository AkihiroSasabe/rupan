import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cadImportError,
  cadUsage,
  cadModelLabels,
  cadFormat,
  cadScaleError,
  type CadModel,
} from "../src/features/annotation/cadLibrary.ts";
import { createAnnotationInstance } from "../src/features/annotation/annotationState.ts";

function file(name: string, modified = 100) {
  return new File(["unread model"], name, { lastModified: modified });
}
function model(id: string, source: File): CadModel {
  return {
    id,
    file: source,
    name: source.name,
    url: `blob:${id}`,
    format: cadFormat(source.name)!,
    scaleMm: 1,
  };
}

test("CAD登録はファイルを展開せず、対応形式と再選択の重複を検証する", () => {
  const source = file("part.glb");
  source.arrayBuffer = () => {
    throw new Error("Do not decode unselected models");
  };
  assert.equal(cadImportError([source], []), null);
  assert.equal(cadImportError([file("part.STL"), file("part.PLY")], []), null);
  assert.match(cadImportError([file("part.obj")], [])!, /GLB/);
  assert.match(
    cadImportError([file("part.glb")], [model("cad-1", source)])!,
    /unique/,
  );
  assert.match(
    cadImportError([file("part.glb"), file("part.glb")], [])!,
    /unique/,
  );
  assert.match(
    cadImportError([file("part.glb", 200)], [model("cad-1", source)])!,
    /unique/,
  );
});

test("CADの倍率は有限の正数だけを許可する", () => {
  for (const scale of [1, 10, 1000, 0.001])
    assert.equal(cadScaleError(scale), null);
  for (const scale of [0, -1, NaN, Infinity, -Infinity])
    assert.ok(cadScaleError(scale));
});

test("使用数は全画像を通してCADのIDごとに集計し、同名ファイルを混同しない", () => {
  const instances = [
    createAnnotationInstance("a", 0, "blob:a", "part.glb", "image-1", "cad-1"),
    createAnnotationInstance("b", 0, "blob:a", "part.glb", "image-2", "cad-1"),
    createAnnotationInstance("c", 1, "blob:b", "part.glb", "image-2", "cad-2"),
  ];
  assert.deepEqual(
    [...cadUsage(instances)],
    [
      ["cad-1", 2],
      ["cad-2", 1],
    ],
  );
  const labels = cadModelLabels([
    model("cad-1", file("part.glb")),
    model("cad-2", file("part.glb", 200)),
  ]);
  assert.equal(labels.get("cad-1"), "part.glb (1)");
  assert.equal(labels.get("cad-2"), "part.glb (2)");
});
