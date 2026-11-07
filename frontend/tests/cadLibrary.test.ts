import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cadImportError,
  cadUsage,
  cadModelLabels,
  type CadModel,
} from "../src/features/annotation/cadLibrary.ts";
import { createAnnotationInstance } from "../src/features/annotation/annotationState.ts";

function file(name: string, modified = 100) {
  return new File(["unread model"], name, { lastModified: modified });
}
function model(id: string, source: File): CadModel {
  return { id, file: source, name: source.name, url: `blob:${id}` };
}

test("CAD登録はファイルを展開せず、GLB形式と再選択の重複を検証する", () => {
  const source = file("part.glb");
  source.arrayBuffer = () => {
    throw new Error("Do not decode unselected models");
  };
  assert.equal(cadImportError([source], []), null);
  assert.match(cadImportError([file("part.obj")], [])!, /GLB/);
  assert.match(
    cadImportError([file("part.glb")], [model("cad-1", source)])!,
    /already/,
  );
  assert.match(
    cadImportError([file("part.glb"), file("part.glb")], [])!,
    /already/,
  );
  assert.equal(
    cadImportError([file("part.glb", 200)], [model("cad-1", source)]),
    null,
  );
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
