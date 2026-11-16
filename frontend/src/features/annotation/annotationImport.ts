import { cadPointLabel } from "./annotationState.ts";
import { cadFormat } from "./cadLibrary.ts";
import type { Camera, Pose } from "./types.ts";

export type ImportedCad = {
  name: string;
  scale: number;
  points: Record<string, [number, number, number]>;
};
export type ImportedImage = {
  name: string;
  geometryName: string;
  geometryType: "depth_map" | "point_cloud";
  scale: number;
  camera: Camera;
};
export type ImportedAnnotation = {
  imageName: string;
  cadName: string;
  pose: Pose;
  correspondences: { imagePoint: [number, number]; cadPoint: string }[];
};
export type ImportedProject = {
  cad: ImportedCad[];
  images: ImportedImage[];
  annotations: ImportedAnnotation[];
};

function fail(message: string): never {
  throw new Error(message);
}
function obj(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail(`${label} must be an object.`);
  return value as Record<string, unknown>;
}
function list(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) return fail(`${label} must be an array.`);
  return value;
}
function str(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim())
    return fail(`${label} must be a non-empty string.`);
  return value;
}
function num(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    return fail(`${label} must be a finite number.`);
  return value;
}
function positive(value: unknown, label: string): number {
  const n = num(value, label);
  if (n <= 0) return fail(`${label} must be positive.`);
  return n;
}
function vec(value: unknown, n: number, label: string): number[] {
  const a = list(value, label);
  if (a.length !== n) return fail(`${label} must contain ${n} numbers.`);
  return a.map((v) => num(v, label));
}
function unique(names: string[], label: string) {
  if (new Set(names).size !== names.length)
    fail(`Duplicate ${label} names in JSON.`);
}

export function parseAnnotationProject(data: unknown): ImportedProject {
  const root = obj(data, "JSON");
  if (root.format_version !== "1.0")
    fail("Unsupported format_version. Expected 1.0.");
  const cad = list(root.cad, "cad").map((value, index): ImportedCad => {
    const c = obj(value, `cad[${index}]`);
    const name = str(c.cad_file_name, "CAD filename");
    if (!cadFormat(name)) fail(`Unsupported CAD file: ${name}`);
    const rawPoints = obj(c.points_mm, `CAD points: ${name}`);
    const keys = Object.keys(rawPoints);
    // アプリ上の共有点ラベルと保存された対応先が一致する順序にする。
    const points: ImportedCad["points"] = {};
    for (let i = 0; i < keys.length; i++) {
      const label = cadPointLabel(i);
      if (!Object.hasOwn(rawPoints, label))
        fail(`Invalid CAD point labels in ${name}.`);
      points[label] = vec(rawPoints[label], 3, `CAD point ${label}`) as [
        number,
        number,
        number,
      ];
    }
    return {
      name,
      scale: positive(c.scale_mm_per_unit, `CAD scale: ${name}`),
      points,
    };
  });
  unique(
    cad.map((c) => c.name),
    "CAD",
  );
  const images = list(root.images, "images").map(
    (value, index): ImportedImage => {
      const im = obj(value, `images[${index}]`);
      const name = str(im.color_file_name, "Color filename");
      if (!/\.(png|jpe?g|webp|bmp)$/i.test(name))
        fail(`Unsupported color image: ${name}`);
      const width = positive(im.width, "width"),
        height = positive(im.height, "height");
      if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height))
        fail(`Invalid image size: ${name}`);
      const intr = obj(im.intrinsics, "intrinsics"),
        dist = obj(im.distortion, "distortion"),
        geo = obj(im.observed_geometry_data, "observed_geometry_data");
      const geometryName = str(geo.geometry_file_name, "Geometry filename");
      const geometryType = geo.type;
      if (geometryType !== "depth_map" && geometryType !== "point_cloud")
        return fail(`Unsupported observation type: ${name}`);
      if (!/\.(png|tiff?|ply|pcd)$/i.test(geometryName))
        fail(`Unsupported observation file: ${geometryName}`);
      return {
        name,
        geometryName,
        geometryType,
        scale: positive(geo.scale_mm_per_value, "Observation scale"),
        camera: {
          imageSize: { width, height },
          intrinsics: {
            fx: positive(intr.fx, "fx"),
            fy: positive(intr.fy, "fy"),
            cx: num(intr.cx, "cx"),
            cy: num(intr.cy, "cy"),
          },
          distortion: {
            k1: num(dist.k1, "k1"),
            k2: num(dist.k2, "k2"),
            p1: num(dist.p1, "p1"),
            p2: num(dist.p2, "p2"),
            k3: num(dist.k3, "k3"),
          },
        },
      };
    },
  );
  if (!images.length) fail("JSON contains no images.");
  unique(
    images.map((im) => im.name),
    "color image",
  );
  unique(
    images.map((im) => im.geometryName),
    "observation",
  );
  const ids = new Set<number>();
  const annotations = list(root.annotations, "annotations").map(
    (value, index): ImportedAnnotation => {
      const a = obj(value, `annotations[${index}]`);
      const id = num(a.id, "Annotation id");
      if (!Number.isSafeInteger(id) || id < 0 || ids.has(id))
        fail("Annotation ids must be unique non-negative integers.");
      ids.add(id);
      const imageName = str(a.color_file_name, "Annotation image"),
        cadName = str(a.cad_file_name, "Annotation CAD");
      const image = images.find((im) => im.name === imageName),
        model = cad.find((c) => c.name === cadName);
      if (!image || !model)
        return fail(`Unknown image or CAD in annotation ${id}.`);
      const p = obj(a.pose, "pose"),
        rows = list(p.rotation_matrix, "rotation_matrix");
      if (rows.length !== 3) fail("rotation_matrix must have three rows.");
      const matrix = rows.map((row) =>
        vec(row, 3, "rotation_matrix"),
      ) as Pose["rotationMatrix"];
      for (let i = 0; i < 3; i++)
        for (let j = 0; j < 3; j++) {
          const dot = matrix[i].reduce(
            (sum, x, k) => sum + x * matrix[j][k],
            0,
          );
          if (Math.abs(dot - (i === j ? 1 : 0)) > 0.001)
            fail(`Invalid rotation matrix in annotation ${id}.`);
        }
      const det =
        matrix[0][0] *
          (matrix[1][1] * matrix[2][2] - matrix[1][2] * matrix[2][1]) -
        matrix[0][1] *
          (matrix[1][0] * matrix[2][2] - matrix[1][2] * matrix[2][0]) +
        matrix[0][2] *
          (matrix[1][0] * matrix[2][1] - matrix[1][1] * matrix[2][0]);
      if (Math.abs(det - 1) > 0.001)
        fail(`Invalid rotation matrix in annotation ${id}.`);
      vec(p.euler_angles_extrinsic_xyz_degree, 3, "Euler angles");
      const mask = obj(a.projected_cad_mask, "projected_cad_mask");
      const size = vec(mask.size, 2, "mask size");
      if (
        mask.encoding !== "coco_compressed_rle" ||
        typeof mask.counts !== "string" ||
        size[0] !== image.camera.imageSize.height ||
        size[1] !== image.camera.imageSize.width
      )
        fail(`Invalid mask in annotation ${id}.`);
      const area = num(mask.area, "mask area");
      if (!Number.isSafeInteger(area) || area < 0 || area > size[0] * size[1])
        fail(`Invalid mask area in annotation ${id}.`);
      if (area > 0) {
        const box = obj(mask.bbox, "mask bbox");
        for (const key of ["min_x", "min_y", "width", "height"])
          num(box[key], `bbox ${key}`);
      } else if (mask.bbox !== null)
        fail(`Invalid empty mask bbox in annotation ${id}.`);
      const metric = obj(a.metric, "metric");
      for (const key of [
        "depth_median_absolute_error_mm",
        "depth_median_signed_error_mm",
        "reprojection_mean_error_px",
        "reprojection_rmse_px",
      ])
        if (metric[key] !== null) num(metric[key], key);
      const validCount = num(
        metric.count_for_valid_depth_in_projected_cad_mask,
        "valid depth count",
      );
      if (
        !Number.isSafeInteger(validCount) ||
        validCount < 0 ||
        validCount > area
      )
        fail(`Invalid valid depth count in annotation ${id}.`);
      const seen = new Set<string>();
      const correspondences = list(a.correspondences, "correspondences").map(
        (item) => {
          const pair = obj(item, "correspondence"),
            cadPoint = str(pair.cad_point_id, "CAD point ID");
          if (!Object.hasOwn(model.points, cadPoint) || seen.has(cadPoint))
            fail(
              `Invalid CAD point reference ${cadPoint} in annotation ${id}.`,
            );
          seen.add(cadPoint);
          return {
            imagePoint: vec(pair.image_point, 2, "image point") as [
              number,
              number,
            ],
            cadPoint,
          };
        },
      );
      return {
        imageName,
        cadName,
        correspondences,
        pose: {
          rotationMatrix: matrix,
          translation: vec(p.translation_mm, 3, "translation_mm") as [
            number,
            number,
            number,
          ],
        },
      };
    },
  );
  return { cad, images, annotations };
}

export function matchImportFiles(
  required: string[],
  files: File[],
  label: string,
): Map<string, File> {
  const map = new Map<string, File>();
  for (const file of files) {
    if (map.has(file.name)) fail(`Duplicate ${label} file: ${file.name}`);
    map.set(file.name, file);
  }
  const missing = required.filter((name) => !map.has(name));
  const extra = files
    .map((file) => file.name)
    .filter((name) => !required.includes(name));
  if (missing.length || extra.length)
    fail(
      `${label}: ${missing.length ? `Missing: ${missing.join(", ")}. ` : ""}${extra.length ? `Unexpected: ${extra.join(", ")}.` : ""}`,
    );
  return map;
}
