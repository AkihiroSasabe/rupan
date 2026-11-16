import type { AnnotationInstance } from "./annotationState.ts";

export type CadFormat = "glb" | "stl" | "ply";
export type CadImport = { file: File; scaleMm: number };

export function cadFormat(name: string): CadFormat | null {
  const extension = name.split(/[?#]/, 1)[0]?.split(".").pop()?.toLowerCase();
  return extension === "glb" || extension === "stl" || extension === "ply"
    ? extension
    : null;
}

export function cadScaleError(scaleMm: number): string | null {
  return Number.isFinite(scaleMm) && scaleMm > 0
    ? null
    : "CAD scale (mm per model unit) must be a positive, finite number.";
}

export type CadModel = {
  id: string;
  name: string;
  url: string;
  file: File | null;
  format: CadFormat;
  scaleMm: number;
};

export const DEFAULT_CAD_MODEL: CadModel = {
  id: "/models/sample.glb",
  name: "sample.glb",
  url: "/models/sample.glb",
  file: null,
  format: "glb",
  scaleMm: 1,
};

function fileIdentity(file: File): string {
  return JSON.stringify([
    file.name,
    file.size,
    file.lastModified,
    file.webkitRelativePath ?? "",
  ]);
}

export function cadImportError(
  files: readonly File[],
  models: readonly CadModel[],
): string | null {
  if (files.some((file) => !cadFormat(file.name)))
    return "CAD models must be GLB, STL, or PLY files.";
  const names = files.map((file) => file.name);
  if (
    new Set(names).size !== names.length ||
    names.some((name) => models.some((model) => model.name === name))
  )
    return "CAD filenames must be unique among registered models.";
  const identities = files.map(fileIdentity);
  const existing = new Set(
    models.flatMap((model) => (model.file ? [fileIdentity(model.file)] : [])),
  );
  if (
    new Set(identities).size !== identities.length ||
    identities.some((id) => existing.has(id))
  ) {
    return "Some selected CAD files have already been added. Select only new files.";
  }
  return null;
}

export function cadUsage(
  instances: readonly AnnotationInstance[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const instance of instances)
    counts.set(instance.cadModelId, (counts.get(instance.cadModelId) ?? 0) + 1);
  return counts;
}

export function cadModelLabels(
  models: readonly CadModel[],
): Map<string, string> {
  const totals = new Map<string, number>();
  const seen = new Map<string, number>();
  models.forEach((model) =>
    totals.set(model.name, (totals.get(model.name) ?? 0) + 1),
  );
  return new Map(
    models.map((model) => {
      const index = (seen.get(model.name) ?? 0) + 1;
      seen.set(model.name, index);
      return [
        model.id,
        totals.get(model.name)! > 1 ? `${model.name} (${index})` : model.name,
      ];
    }),
  );
}
