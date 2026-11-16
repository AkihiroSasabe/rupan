import { useEffect, useRef, useState } from "react";
import {
  matchImportFiles,
  parseAnnotationProject,
  type ImportedProject,
} from "./annotationImport";
import { cadFormat, type CadModel } from "./cadLibrary";
import {
  CadModelLoader,
  disposeCadObject,
  registerCadSource,
  unregisterCadSource,
} from "./cadModelResources";
import { decodeObservationData } from "./observationData";

export type ReadyImport = {
  project: ImportedProject;
  models: CadModel[];
  colors: Map<string, File>;
  geometries: Map<string, File>;
};

type Props = { onApply: (result: ReadyImport) => void; onClose: () => void };

export default function AnnotationImportDialog({ onApply, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [project, setProject] = useState<ImportedProject | null>(null);
  const [colors, setColors] = useState<File[]>([]);
  const [geometries, setGeometries] = useState<File[]>([]);
  const [cadFiles, setCadFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const readId = useRef(0);
  useEffect(() => {
    const dialog = dialogRef.current!;
    const pendingReads = readId;
    dialog.showModal();
    return () => {
      pendingReads.current++;
      dialog.close();
    };
  }, []);
  async function readJson(file: File | undefined) {
    const id = ++readId.current;
    setProject(null);
    setError(null);
    if (!file) return;
    try {
      const parsed = parseAnnotationProject(JSON.parse(await file.text()));
      if (id === readId.current) setProject(parsed);
    } catch (e) {
      if (id === readId.current)
        setError(e instanceof Error ? e.message : String(e));
    }
  }
  async function apply() {
    if (!project || busy) return;
    setBusy(true);
    setError(null);
    const models: CadModel[] = [];
    let transferred = false;
    try {
      const colorMap = matchImportFiles(
        project.images.map((im) => im.name),
        colors,
        "Color images",
      );
      const geometryMap = matchImportFiles(
        project.images.map((im) => im.geometryName),
        geometries,
        "Observations",
      );
      const cadMap = matchImportFiles(
        project.cad.map((model) => model.name),
        cadFiles,
        "CAD files",
      );
      for (const image of project.images) {
        try {
          const bitmap = await createImageBitmap(colorMap.get(image.name)!);
          const size = { width: bitmap.width, height: bitmap.height };
          bitmap.close();
          if (
            size.width !== image.camera.imageSize.width ||
            size.height !== image.camera.imageSize.height
          )
            throw new Error("Color image size does not match the JSON.");
          const obs = await decodeObservationData(
            new Uint8Array(
              await geometryMap.get(image.geometryName)!.arrayBuffer(),
            ),
          );
          if (
            (obs.kind === "depth" ? "depth_map" : "point_cloud") !==
            image.geometryType
          )
            throw new Error("Observation type does not match the JSON.");
          if (
            obs.kind === "depth" &&
            (obs.image.width !== size.width || obs.image.height !== size.height)
          )
            throw new Error("Depth and color image sizes do not match.");
        } catch (e) {
          throw new Error(
            `${image.name}: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
      }
      for (const item of project.cad) {
        const file = cadMap.get(item.name)!;
        const url = URL.createObjectURL(file);
        const format = cadFormat(item.name)!;
        const model: CadModel = {
          id: `import-cad-${crypto.randomUUID()}`,
          name: item.name,
          url,
          file,
          format,
          scaleMm: item.scale,
        };
        models.push(model);
        registerCadSource(url, { format, scaleMm: item.scale });
        try {
          const loaded = await new CadModelLoader().loadAsync(url);
          disposeCadObject(loaded.scene);
        } catch (e) {
          throw new Error(
            `${item.name}: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
      }
      onApply({ project, models, colors: colorMap, geometries: geometryMap });
      transferred = true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (!transferred)
        for (const model of models) {
          unregisterCadSource(model.url);
          URL.revokeObjectURL(model.url);
        }
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialogRef}
      className="image-import-dialog annotation-import-dialog"
      aria-labelledby="annotation-import-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <h2 id="annotation-import-title">Import annotations</h2>
      <p>
        Load an exported JSON and select the matching files. Import replaces the
        current workspace after all files are checked.
      </p>
      <label>
        Annotation JSON{" "}
        <input
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(event) => void readJson(event.target.files?.[0])}
        />
      </label>
      {project && (
        <>
          <p>
            {project.images.length} images, {project.cad.length} CAD files,{" "}
            {project.annotations.length} instances
          </p>
          <label>
            Color images{" "}
            <input
              type="file"
              accept=".png,.jpg,.jpeg,.webp,.bmp"
              multiple
              disabled={busy}
              onChange={(event) =>
                setColors(Array.from(event.target.files ?? []))
              }
            />
          </label>
          <p>Required: {project.images.map((im) => im.name).join(", ")}</p>
          <label>
            Depth maps / point clouds{" "}
            <input
              type="file"
              accept=".png,.tif,.tiff,.ply,.pcd"
              multiple
              disabled={busy}
              onChange={(event) =>
                setGeometries(Array.from(event.target.files ?? []))
              }
            />
          </label>
          <p>
            Required: {project.images.map((im) => im.geometryName).join(", ")}
          </p>
          <label>
            CAD files{" "}
            <input
              type="file"
              accept=".glb,.stl,.ply"
              multiple
              disabled={busy}
              onChange={(event) =>
                setCadFiles(Array.from(event.target.files ?? []))
              }
            />
          </label>
          <p>
            Required:{" "}
            {project.cad.map((model) => model.name).join(", ") || "None"}
          </p>
        </>
      )}
      {error && (
        <p className="export-error" role="alert">
          {error}
        </p>
      )}
      <div className="annotation-import-actions">
        <button type="button" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void apply()}
          disabled={!project || busy}
        >
          {busy ? "Checking files…" : "Import and replace workspace"}
        </button>
      </div>
    </dialog>
  );
}
