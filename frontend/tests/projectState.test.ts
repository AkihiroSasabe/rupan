import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addAssets,
  clearFrameRefinements,
  createProject,
  DEFAULT_RULES,
  describeFile,
  filenameKey,
  parseProject,
  serializeProject,
  suggestPairs,
} from "../src/features/annotation/projectState.ts";
import { addCorrespondenceToState } from "../src/features/annotation/annotationState.ts";
import { commitPose } from "../src/features/annotation/poseHistory.ts";

function asset(
  name: string,
  kind: "rgb" | "depth" | "cad",
  lastModified = 123,
) {
  return describeFile(new File(["test"], name, { lastModified }), kind);
}

test("suffixは拡張子も含めて扱い、先頭と末尾が一致する場合だけキーを取り出す", () => {
  assert.equal(
    filenameKey("rgb_000001_color.png", "rgb_", "_color.png"),
    "000001",
  );
  assert.equal(filenameKey("000001.png", "", ".png"), "000001");
  assert.equal(filenameKey("000001.jpg", "", ".png"), null);
  assert.equal(filenameKey("other_000001.png", "rgb_", ".png"), null);
  assert.equal(filenameKey("a.png.backup", "", ".png"), null);
  assert.equal(filenameKey("rgb_.png", "rgb_", ".png"), null);
  assert.equal(filenameKey("001", "", ""), "001");
});

test("ルール対応は欠番があっても後続のペアをずらさない", () => {
  const rgb = [
    asset("1.png", "rgb"),
    asset("2.png", "rgb"),
    asset("3.png", "rgb"),
  ];
  const depth = [asset("3_depth.png", "depth"), asset("1_depth.png", "depth")];
  const pairs = suggestPairs(rgb, depth, "rules", DEFAULT_RULES);
  assert.deepEqual(
    pairs.map((pair) => pair.depthId),
    [depth[1].id, null, depth[0].id],
  );
  assert.equal(pairs[1].issue, "missing");
});

test("同じキーの候補が複数ある場合は勝手に決定しない", () => {
  const rgb = [asset("1.png", "rgb")];
  const depth = [
    asset("1_depth.png", "depth"),
    asset("1_depth.png", "depth", 456),
  ];
  assert.deepEqual(suggestPairs(rgb, depth, "rules", DEFAULT_RULES), [
    { rgbId: rgb[0].id, depthId: null, issue: "ambiguous" },
  ]);
  const duplicateRgb = [rgb[0], asset("1.png", "rgb", 456)];
  assert.ok(
    suggestPairs(duplicateRgb, [depth[0]], "rules", DEFAULT_RULES).every(
      (pair) => pair.issue === "ambiguous" && !pair.depthId,
    ),
  );
});

test("Filename orderはそれぞれ数値順に並べ、余ったRGBには深度を付けない", () => {
  const rgb = [
    asset("10.png", "rgb"),
    asset("2.png", "rgb"),
    asset("1.png", "rgb"),
  ];
  const depth = [asset("20.png", "depth"), asset("3.png", "depth")];
  const pairs = suggestPairs(rgb, depth, "order", DEFAULT_RULES);
  assert.deepEqual(
    pairs.map((pair) => pair.rgbId),
    [rgb[2].id, rgb[1].id, rgb[0].id],
  );
  assert.deepEqual(
    pairs.map((pair) => pair.depthId),
    [depth[1].id, depth[0].id, null],
  );
  assert.deepEqual(
    rgb.map((item) => item.name),
    ["10.png", "2.png", "1.png"],
  );
});

test("同じファイルの再選択はIDを保持し、同名でも異なるファイルや種類を混同しない", () => {
  const original = asset("1.png", "rgb");
  const result = addAssets(
    [{ ...original, file: null }],
    [
      asset("1.png", "rgb"),
      asset("1.png", "depth"),
      asset("1.png", "rgb", 456),
    ],
  );
  assert.equal(result.assets.length, 3);
  assert.equal(result.added.length, 2);
  assert.equal(result.skipped, 1);
  assert.equal(result.assets[0].id, original.id);
  assert.ok(result.assets[0].file);
});

test("プロジェクトは画素や元ファイルを含まず、注釈・姿勢履歴・対応関係を保存して復元する", () => {
  const project = createProject();
  const rgb = asset("1.png", "rgb");
  const depth = asset("1_depth.png", "depth");
  const cad = asset("part.glb", "cad");
  project.assets = [rgb, depth, cad];
  const frame = project.frames[0];
  frame.rgbId = rgb.id;
  frame.depthId = depth.id;
  frame.complete = true;
  const instance = frame.editor.annotation.instances[0];
  instance.cadModelUrl = `asset:${cad.id}`;
  instance.cadFileName = cad.name;
  frame.editor.annotation = addCorrespondenceToState(
    frame.editor.annotation,
    instance.id,
    1,
    { x: 10, y: 20 },
    { kind: "new", id: "cad-point-1", objectPoint: { x: 1, y: 2, z: 3 } },
  );
  const annotated = frame.editor.annotation.instances[0];
  annotated.poseHistory = commitPose(annotated.poseHistory, {
    pose: {
      rotationMatrix: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
      translation: [10, 20, 1000],
    },
    pnpPose: null,
    refinement: null,
  });
  annotated.isSolving = true;
  const text = serializeProject(project);
  const restored = parseProject(text);
  assert.equal(text.includes('"file"'), false);
  assert.ok(restored.assets.every((item) => item.file === null));
  assert.equal(restored.frames[0].rgbId, rgb.id);
  assert.equal(restored.frames[0].depthId, depth.id);
  assert.equal(restored.frames[0].complete, true);
  assert.equal(
    restored.frames[0].editor.annotation.instances[0].isSolving,
    false,
  );
  assert.deepEqual(
    restored.frames[0].editor.annotation.instances[0].poseHistory,
    annotated.poseHistory,
  );
  assert.deepEqual(
    restored.frames[0].editor.annotation.cadPoints,
    frame.editor.annotation.cadPoints,
  );
});

test("異常な保存ファイルや切れた参照を読み込まない", () => {
  const project = createProject();
  const document = JSON.parse(serializeProject(project));
  for (const mutate of [
    (value: typeof document) => {
      value.version = 999;
    },
    (value: typeof document) => {
      value.frames[0].rgbId = "missing";
    },
    (value: typeof document) => {
      value.frames[0].editor.annotation.instances[0].cadModelUrl =
        "https://example.org/model.glb";
    },
    (value: typeof document) => {
      value.frames[0].editor.annotation.instances[0].poseHistory.present.pose =
        {};
    },
    (value: typeof document) => {
      value.frames[0].editor.activeInstanceId = "missing";
    },
    (value: typeof document) => {
      value.frames[0].depthScaleMm = 0;
    },
    (value: typeof document) => {
      value.frames[0].editor.annotation.instances.push(
        value.frames[0].editor.annotation.instances[0],
      );
    },
  ]) {
    const invalid = structuredClone(document);
    mutate(invalid);
    assert.throws(
      () => parseProject(JSON.stringify(invalid)),
      /Invalid or unsupported/,
    );
  }
});

test("深度の変更は姿勢とUndo履歴を保ち、補正結果と完了状態だけを解除する", () => {
  const project = createProject();
  const original = project.frames[0];
  original.complete = true;
  original.editor.annotation.instances[0].poseHistory = commitPose(
    original.editor.annotation.instances[0].poseHistory,
    {
      pose: {
        rotationMatrix: [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
        translation: [1, 2, 300],
      },
      pnpPose: null,
      refinement: null,
    },
  );
  const changed = clearFrameRefinements(original);
  assert.equal(changed.complete, false);
  assert.deepEqual(
    changed.editor.annotation.instances[0].poseHistory,
    original.editor.annotation.instances[0].poseHistory,
  );
  assert.equal(original.complete, true);
});

test("大量のメタデータからも画素を読み出さずに対応付けできる", () => {
  const rgb = Array.from({ length: 2000 }, (_, index) =>
    asset(`${index}.png`, "rgb"),
  );
  const depth = Array.from({ length: 2000 }, (_, index) =>
    asset(`${index}_depth.png`, "depth"),
  ).reverse();
  const pairs = suggestPairs(rgb, depth, "rules", DEFAULT_RULES);
  assert.equal(pairs.length, 2000);
  assert.ok(pairs.every((pair) => pair.depthId && pair.issue === null));
});
