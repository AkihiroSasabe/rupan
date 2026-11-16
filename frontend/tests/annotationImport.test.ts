import { test } from "node:test";
import assert from "node:assert/strict";
import {
  matchImportFiles,
  parseAnnotationProject,
} from "../src/features/annotation/annotationImport.ts";

function fixture() {
  return {
    format_version: "1.0",
    cad: [
      {
        cad_file_name: "part.stl",
        scale_mm_per_unit: 2,
        points_mm: { A: [1, 2, 3], B: [3, 2, 1] },
      },
    ],
    images: [
      {
        color_file_name: "a.png",
        width: 4,
        height: 3,
        intrinsics: { fx: 4, fy: 4, cx: 2, cy: 1 },
        distortion: { k1: 0, k2: 0, p1: 0, p2: 0, k3: 0 },
        observed_geometry_data: {
          type: "depth_map",
          geometry_file_name: "d.png",
          scale_mm_per_value: 0.1,
        },
      },
    ],
    annotations: [
      {
        id: 0,
        color_file_name: "a.png",
        cad_file_name: "part.stl",
        correspondences: [{ image_point: [1, 2], cad_point_id: "B" }],
        pose: {
          translation_mm: [0, 0, 10],
          rotation_matrix: [
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, 1],
          ],
          euler_angles_extrinsic_xyz_degree: [0, 0, 0],
        },
        projected_cad_mask: {
          encoding: "coco_compressed_rle",
          size: [3, 4],
          counts: "<",
          area: 0,
          bbox: null,
        },
        metric: {
          depth_median_absolute_error_mm: null,
          depth_median_signed_error_mm: null,
          count_for_valid_depth_in_projected_cad_mask: 0,
          reprojection_mean_error_px: null,
          reprojection_rmse_px: null,
        },
      },
    ],
  };
}
test("出力形式から姿勢、共有点、画像単位の設定を復元する", () => {
  const project = parseAnnotationProject(fixture());
  assert.deepEqual(project.annotations[0].pose.translation, [0, 0, 10]);
  assert.deepEqual(project.cad[0].points.B, [3, 2, 1]);
  assert.equal(project.annotations[0].correspondences[0].cadPoint, "B");
  assert.equal(project.images[0].scale, 0.1);
});
test("形式や参照が不正なJSONは復元しない", () => {
  const bad = fixture();
  bad.annotations[0].correspondences[0].cad_point_id = "C";
  assert.throws(() => parseAnnotationProject(bad), /reference/);
  const rotation = fixture();
  rotation.annotations[0].pose.rotation_matrix[0][0] = -1;
  assert.throws(() => parseAnnotationProject(rotation), /rotation/);
  const version = fixture();
  version.format_version = "2.0";
  assert.throws(() => parseAnnotationProject(version), /version/);
  const duplicate = fixture();
  duplicate.images.push(duplicate.images[0]);
  assert.throws(() => parseAnnotationProject(duplicate), /Duplicate/);
});
test("ファイル名で照合し、不足、余分、重複を検出する", () => {
  const a = new File(["a"], "a.png"),
    b = new File(["b"], "b.png");
  assert.equal(matchImportFiles(["a.png"], [a], "Images").get("a.png"), a);
  assert.throws(() => matchImportFiles(["a.png"], [], "Images"), /Missing/);
  assert.throws(
    () => matchImportFiles(["a.png"], [a, b], "Images"),
    /Unexpected/,
  );
  assert.throws(
    () => matchImportFiles(["a.png"], [a, a], "Images"),
    /Duplicate/,
  );
});
