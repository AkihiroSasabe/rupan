import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pose } from "../src/features/annotation/types.ts";
import {
  compareFilenames,
  createImageEditor,
  imageImportError,
  pairImageFiles,
  pauseImageEditor,
} from "../src/features/annotation/imageCollection.ts";
import { addCorrespondenceToState } from "../src/features/annotation/annotationState.ts";
import {
  commitPose,
  undoPose,
  redoPose,
} from "../src/features/annotation/poseHistory.ts";

function file(name: string, lastModified = 100) {
  return new File(["unread image"], name, { lastModified });
}

let nextId = 0;
const createId = () => `image-${++nextId}`;

test("選択した順序に依存せず、数値順ではなく辞書順でRGBと深度を対応付ける", () => {
  const rgb = [file("2.jpg"), file("1.jpg"), file("10.jpg")];
  const depth = [
    file("10_depth.png"),
    file("2_depth.png"),
    file("1_depth.png"),
  ];
  const pairs = pairImageFiles(rgb, depth, [], createId);
  assert.deepEqual(
    pairs.map((pair) => [pair.rgb.name, pair.depth.name]),
    [
      ["1.jpg", "10_depth.png"],
      ["10.jpg", "1_depth.png"],
      ["2.jpg", "2_depth.png"],
    ],
  );
  assert.deepEqual(
    rgb.map((item) => item.name),
    ["2.jpg", "1.jpg", "10.jpg"],
  );
});

test("追加ファイルの名前が前に入っても、既存ペアと識別子は変わらない", () => {
  const existing = pairImageFiles(
    [file("20.png")],
    [file("30_depth.png")],
    [],
    createId,
  );
  const original = existing[0];
  const added = pairImageFiles(
    [file("1.png")],
    [file("2_depth.png")],
    existing,
    createId,
  );
  const all = [...existing, ...added].sort((a, b) =>
    compareFilenames(a.rgb.name, b.rgb.name),
  );
  assert.equal(all[1], original);
  assert.equal(all[1].depth.name, "30_depth.png");
  assert.notEqual(all[0].id, original.id);
});

test("枚数不一致・同名候補・非対応形式では部分的にも追加しない", () => {
  for (const [rgb, depth] of [
    [[], []],
    [[file("1.png"), file("2.png")], [file("1.png")]],
    [
      [file("1.png"), file("1.png", 200)],
      [file("1.png"), file("2.png")],
    ],
    [
      [file("1.png"), file("2.png")],
      [file("1.png"), file("1.png", 200)],
    ],
    [[file("1.txt")], [file("1.png")]],
    [[file("1.png")], [file("1.jpg")]],
  ] as [File[], File[]][]) {
    assert.throws(
      () =>
        pairImageFiles(rgb, depth, [], () => {
          throw new Error("ID must not be allocated");
        }),
      (error: Error) => error.message !== "ID must not be allocated",
    );
  }
});

test("同一ファイルの再追加を防ぎ、別ファイルやRGBと深度の同名は許容する", () => {
  const existing = pairImageFiles(
    [file("1.png")],
    [file("1.png")],
    [],
    createId,
  );
  assert.match(
    imageImportError([file("1.png")], [file("2.png")], existing)!,
    /already been added/,
  );
  assert.match(
    imageImportError([file("2.png")], [file("1.png")], existing)!,
    /already been added/,
  );
  assert.equal(
    imageImportError([file("1.png", 200)], [file("1.png", 200)], existing),
    null,
  );
});

test("大量の対応確認でも元ファイルの内容を読み出さず、File参照だけを保持する", () => {
  const rgb = Array.from({ length: 2000 }, (_, index) =>
    file(`${String(index).padStart(6, "0")}.png`),
  );
  const depth = rgb.map((item) => file(item.name)).reverse();
  for (const item of [...rgb, ...depth]) {
    item.arrayBuffer = () => {
      throw new Error("Must not read image data");
    };
    item.stream = () => {
      throw new Error("Must not read image data");
    };
    item.text = () => {
      throw new Error("Must not read image data");
    };
  }
  const pairs = pairImageFiles(rgb, depth, [], createId);
  assert.equal(pairs.length, 2000);
  assert.equal(pairs[0].rgb.file, rgb[0]);
  assert.equal(pairs[0].depth.file, depth[1999]);
});

test("画像の退避では対応点・姿勢・Undo/Redo・設定を保持し、実行中の計算だけを中断する", () => {
  const editor = createImageEditor(
    "instance-a",
    null,
    0.2,
    "/shared.glb",
    "shared.glb",
  );
  editor.annotation = addCorrespondenceToState(
    editor.annotation,
    "instance-a",
    1,
    { x: 10, y: 20 },
    {
      kind: "new",
      id: "cad-point-a",
      objectPoint: { x: 1, y: 2, z: 3 },
    },
  );
  const instance = editor.annotation.instances[0];
  const pose: Pose = {
    rotationMatrix: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    translation: [10, 20, 500],
  };
  instance.poseHistory = commitPose(instance.poseHistory, {
    pose,
    pnpPose: null,
    refinement: null,
  });
  instance.poseHistory = undoPose(instance.poseHistory);
  instance.isSolving = true;
  instance.isDepthRefining = true;
  const saved = pauseImageEditor(editor);
  assert.equal(instance.isSolving, true);
  assert.equal(saved.annotation.instances[0].isSolving, false);
  assert.equal(saved.annotation.instances[0].isDepthRefining, false);
  assert.equal(saved.annotation.instances[0].poseHistory, instance.poseHistory);
  assert.deepEqual(
    redoPose(saved.annotation.instances[0].poseHistory).present.pose
      ?.translation,
    [10, 20, 500],
  );
  assert.equal(saved.annotation.cadPoints, editor.annotation.cadPoints);
  assert.equal(saved.annotation.instances[0].correspondences.length, 1);
  assert.equal(saved.depthScaleMm, 0.2);
  assert.equal(saved.activeInstanceId, "instance-a");
  const second = createImageEditor(
    "instance-b",
    saved.camera,
    saved.depthScaleMm,
    instance.cadModelUrl,
    instance.cadFileName,
  );
  assert.equal(
    second.annotation.instances[0].cadModelUrl,
    instance.cadModelUrl,
  );
  assert.equal(second.annotation.instances[0].correspondences.length, 0);
  assert.notEqual(second.annotation, saved.annotation);
});
