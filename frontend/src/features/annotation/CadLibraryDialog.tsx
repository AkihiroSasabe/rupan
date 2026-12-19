import { useEffect, useMemo, useRef, useState } from "react";
import {
  cadImportError,
  cadModelLabels,
  cadScaleError,
  cadUsage,
  type CadImport,
  type CadModel,
} from "./cadLibrary";
import type { AnnotationInstance } from "./annotationState";

type Props = {
  models: CadModel[];
  instances: AnnotationInstance[];
  onApply: (imports: CadImport[], removedIds: string[]) => void;
  onClose: () => void;
};
const PAGE_SIZE = 50;
const UNIT_SCALES = { mm: 1, cm: 10, m: 1000 };
type Draft = {
  file: File;
  unit: keyof typeof UNIT_SCALES | "custom";
  scale: string;
};
function scaleOf(draft: Draft) {
  return draft.unit === "custom"
    ? Number(draft.scale)
    : UNIT_SCALES[draft.unit];
}

export default function CadLibraryDialog({
  models,
  instances,
  onApply,
  onClose,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const usage = useMemo(() => cadUsage(instances), [instances]);
  const labels = useMemo(() => cadModelLabels(models), [models]);
  const retained = models.filter((model) => !removedIds.includes(model.id));
  const error =
    cadImportError(
      drafts.map((draft) => draft.file),
      retained,
    ) ?? drafts.map((draft) => cadScaleError(scaleOf(draft))).find(Boolean);
  const rows = [
    ...retained.map((model) => ({
      key: model.id,
      name: labels.get(model.id)!,
      count: usage.get(model.id) ?? 0,
      modelId: model.id,
      file: null as File | null,
      draft: null as Draft | null,
      scaleMm: model.scaleMm,
    })),
    ...drafts.map((draft, index) => ({
      key: `new-${index}`,
      name: draft.file.name,
      count: 0,
      modelId: null as string | null,
      file: draft.file,
      draft,
      scaleMm: scaleOf(draft),
    })),
  ];
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  useEffect(() => {
    const dialog = dialogRef.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="image-import-dialog"
      aria-labelledby="cad-library-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose();
      }}
    >
      <h2 id="cad-library-title">Manage CAD models</h2>
      <div className="image-import-inputs">
        <label className="file-button">
          <svg className="file-button-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 7.5V6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1.5" />
            <path d="M4.2 20h14.6a2 2 0 0 0 1.9-1.4l1.1-4A2 2 0 0 0 19.9 12H6.1a2 2 0 0 0-1.9 1.4l-1.1 4A2 2 0 0 0 4.2 20Z" />
          </svg>
          Select CAD models
          <input
            type="file"
            multiple
            accept=".glb,.stl,.ply"
            aria-label="Select CAD models"
            onChange={(event) => {
              setDrafts(
                Array.from(event.target.files ?? [], (file) => ({
                  file,
                  unit: "mm",
                  scale: "1",
                })),
              );
              event.target.value = "";
              setPage(0);
            }}
          />
        </label>
        <span className="image-import-file-info">STL, PLY, GLB · {drafts.length} selected</span>
      </div>
      <div className="image-pair-preview">
        <table aria-label="CAD models">
          <thead>
            <tr>
              <th scope="col">CAD model</th>
              <th scope="col" className="cad-unit-column">
                Scale
              </th>
              <th scope="col" className="cad-usage-column">
                Instances
              </th>
              <th scope="col" className="image-pair-actions">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={4}>No CAD models.</td>
              </tr>
            ) : (
              rows
                .slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE)
                .map((row) => (
                  <tr key={row.key}>
                    <td title={row.name}>
                      {row.file && <span className="image-pair-new">New</span>}
                      {row.name}
                    </td>
                    <td className="cad-unit-cell">
                      {row.draft ? (
                        <>
                          <select
                            aria-label={`Source unit for ${row.name}`}
                            value={row.draft.unit}
                            onChange={(event) => {
                              const unit = event.target.value as Draft["unit"];
                              setDrafts((current) =>
                                current.map((draft) =>
                                  draft === row.draft
                                    ? { ...draft, unit }
                                    : draft,
                                ),
                              );
                            }}
                          >
                            <option value="mm">mm</option>
                            <option value="cm">cm</option>
                            <option value="m">m</option>
                            <option value="custom">Custom</option>
                          </select>
                          {row.draft.unit === "custom" && (
                            <input
                              type="number"
                              step="any"
                              min="0"
                              aria-label={`Scale in mm per unit for ${row.name}`}
                              value={row.draft.scale}
                              onChange={(event) => {
                                const scale = event.target.value;
                                setDrafts((current) =>
                                  current.map((draft) =>
                                    draft === row.draft
                                      ? { ...draft, scale }
                                      : draft,
                                  ),
                                );
                              }}
                            />
                          )}
                          <span>{row.scaleMm} mm/unit</span>
                        </>
                      ) : (
                        `${row.scaleMm} mm/unit`
                      )}
                    </td>
                    <td>{row.count}</td>
                    <td className="image-pair-actions">
                      <button
                        type="button"
                        disabled={row.count > 0}
                        title={
                          row.count > 0
                            ? "Used by instances. Change or delete those instances first."
                            : undefined
                        }
                        aria-label={`Delete CAD model ${row.name}`}
                        onClick={() => {
                          if (row.modelId)
                            setRemovedIds((current) => [
                              ...current,
                              row.modelId!,
                            ]);
                          else
                            setDrafts((current) =>
                              current.filter(
                                (draft) => draft.file !== row.file,
                              ),
                            );
                          setPage(currentPage);
                        }}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))
            )}
          </tbody>
        </table>
      </div>
      {pageCount > 1 && (
        <div className="image-import-pagination">
          <button
            type="button"
            disabled={currentPage === 0}
            onClick={() => setPage(currentPage - 1)}
          >
            Previous
          </button>
          <span>
            {currentPage + 1} / {pageCount}
          </span>
          <button
            type="button"
            disabled={currentPage + 1 === pageCount}
            onClick={() => setPage(currentPage + 1)}
          >
            Next
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="image-import-error">
          {error}
        </p>
      )}
      {rows.some((row) => row.count > 0) && (
        <p className="image-import-hint">
          Models used by instances cannot be deleted.
        </p>
      )}
      <details className="image-import-details">
        <summary>Format and scale requirements</summary>
        <ul>
          <li><strong>PLY:</strong> Surface models only; point-only files are unsupported.</li>
          <li>
            <strong>Scale:</strong> Select the source unit for each new model.
            The default is mm.<br />
            Custom scale is mm per model unit (e.g. 1000 for meters).
            Coordinates and translations use mm.
          </li>
        </ul>
      </details>
      <div className="image-import-actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          disabled={Boolean(error) || (!drafts.length && !removedIds.length)}
          onClick={() =>
            onApply(
              drafts.map((draft) => ({
                file: draft.file,
                scaleMm: scaleOf(draft),
              })),
              removedIds,
            )
          }
        >
          Apply
        </button>
      </div>
    </dialog>
  );
}
