import {
  cadPointsForModel,
  resolveCorrespondences,
  type AnnotationState,
} from "./annotationState";
import type { CadModel } from "./cadLibrary";
import { createCadDepthRenderSession } from "./cadDepthRenderer";
import {
  cameraFromCalibration,
  type CameraCalibration,
} from "./cameraCalibration";
import { analyzeDepthResiduals } from "./depthTranslationRefinement";
import { decodeObservationData } from "./observationData";
import { projectPointCloudToDepth } from "./pointCloudData";
import {
  calculateReprojectionError,
  extrinsicXyzFromRotation,
} from "./poseMath";
import type { ImageFileSource, ImagePair } from "./imageCollection";

import { encodeCocoMask } from "./cocoMask";

async function loadBlob(source: ImageFileSource): Promise<Blob> {
  if (source.file) return source.file;
  const response = await fetch(source.url);
  if (!response.ok)
    throw new Error(`Could not load ${source.name}: HTTP ${response.status}`);
  return response.blob();
}

type ExportImageSettings = {
  cameraCalibration: CameraCalibration;
  depthScaleMm: number;
};

export async function buildAnnotationExport(
  images: ImagePair[],
  models: CadModel[],
  state: AnnotationState,
  settings: Map<string, ExportImageSettings>,
) {
  if (!images.length) throw new Error("No images are registered.");
  const unfinished = state.instances.filter(
    (instance) =>
      !instance.poseHistory.present.pose ||
      instance.isSolving ||
      instance.isDepthRefining,
  );
  if (unfinished.length) {
    const details = unfinished
      .map(
        (instance) =>
          `${images.find((image) => image.id === instance.imageId)?.rgb.name ?? "Unknown image"}: instance ${instance.number}`,
      )
      .join("\n");
    throw new Error(
      `Settle the pose of every instance before exporting:\n${details}`,
    );
  }
  const cad = models.map((model) => ({
    cad_file_name: model.name,
    scale_mm_per_unit: model.scaleMm,
    points_mm: Object.fromEntries(
      cadPointsForModel(state, model.id).map((point) => [
        point.label,
        [point.objectPoint.x, point.objectPoint.y, point.objectPoint.z],
      ]),
    ),
  }));
  const imageEntries = [];
  const annotations = [];
  for (const image of images) {
    try {
      const imageSettings = settings.get(image.id);
      if (!imageSettings) throw new Error("Image settings are unavailable.");
      if (
        !Number.isFinite(imageSettings.depthScaleMm) ||
        imageSettings.depthScaleMm <= 0
      )
        throw new Error("The observation scale must be positive.");
      const bitmap = await createImageBitmap(await loadBlob(image.rgb));
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      const camera = cameraFromCalibration(
        imageSettings.cameraCalibration,
        size,
      );
      if (
        !camera ||
        camera.imageSize.width !== size.width ||
        camera.imageSize.height !== size.height
      )
        throw new Error(
          "Camera parameters are invalid or the image size does not match.",
        );
      const observation = await decodeObservationData(
        new Uint8Array(await (await loadBlob(image.depth)).arrayBuffer()),
      );
      const imageInstances = state.instances.filter(
        (instance) => instance.imageId === image.id,
      );
      // 現在のCAD深度描画は歪みに対応しないため、誤ったマスクを出力しない。
      if (
        imageInstances.length &&
        Object.values(camera.distortion).some(
          (value) => Math.abs(value) > Number.EPSILON,
        )
      )
        throw new Error(
          "CAD mask export requires zero distortion coefficients. Use an undistorted image and its camera parameters.",
        );
      let depth = observation.kind === "depth" ? observation.image : null;
      if (observation.kind === "point-cloud" && imageInstances.length)
        depth = projectPointCloudToDepth(observation.cloud, camera, size);
      if (depth && (depth.width !== size.width || depth.height !== size.height))
        throw new Error("Observation and color image sizes do not match.");
      imageEntries.push({
        color_file_name: image.rgb.name,
        ...size,
        intrinsics: camera.intrinsics,
        distortion: camera.distortion,
        observed_geometry_data: {
          type: observation.kind === "depth" ? "depth_map" : "point_cloud",
          geometry_file_name: image.depth.name,
          scale_mm_per_value: imageSettings.depthScaleMm,
        },
      });
      for (const instance of imageInstances) {
        const model = models.find((item) => item.id === instance.cadModelId);
        if (!model)
          throw new Error(
            `CAD for instance ${instance.number} is unavailable.`,
          );
        const pose = instance.poseHistory.present.pose!;
        const points = cadPointsForModel(state, model.id);
        const labels = new Map(points.map((point) => [point.id, point.label]));
        const correspondences = resolveCorrespondences(
          instance,
          state.cadPoints,
        );
        const reprojection = calculateReprojectionError(
          pose,
          camera,
          correspondences,
        );
        const session = await createCadDepthRenderSession(
          model.url,
          camera,
          size.width,
          size.height,
        );
        try {
          const rendered = session.render(pose);
          const mask = encodeCocoMask(rendered.mask, size.width, size.height);
          let stats = null;
          if (depth && mask.area) {
            try {
              stats = analyzeDepthResiduals(
                rendered,
                depth,
                imageSettings.depthScaleMm,
              );
            } catch (error) {
              if (
                !(error instanceof Error) ||
                error.message !==
                  "The CAD mask contains no valid observed depth values."
              )
                throw error;
            }
          }
          annotations.push({
            id: annotations.length,
            color_file_name: image.rgb.name,
            cad_file_name: model.name,
            correspondences: correspondences.map((point) => ({
              image_point: [point.imagePoint.x, point.imagePoint.y],
              cad_point_id: labels.get(point.cadPointId)!,
            })),
            pose: {
              translation_mm: pose.translation,
              rotation_matrix: pose.rotationMatrix,
              euler_angles_extrinsic_xyz_degree: extrinsicXyzFromRotation(
                pose.rotationMatrix,
              ),
            },
            projected_cad_mask: mask,
            metric: {
              depth_median_absolute_error_mm:
                stats?.medianAbsoluteErrorMm ?? null,
              depth_median_signed_error_mm: stats?.medianErrorMm ?? null,
              count_for_valid_depth_in_projected_cad_mask:
                stats?.validDepthPixelCount ?? 0,
              reprojection_mean_error_px: reprojection?.meanPx ?? null,
              reprojection_rmse_px: reprojection?.rmsePx ?? null,
            },
          });
        } finally {
          session.dispose();
        }
      }
    } catch (error) {
      throw new Error(
        `${image.rgb.name}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return { format_version: "1.0", cad, images: imageEntries, annotations };
}
