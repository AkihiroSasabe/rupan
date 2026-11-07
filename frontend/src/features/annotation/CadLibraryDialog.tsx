import { useEffect, useMemo, useRef, useState } from "react";
import {
  cadImportError,
  cadModelLabels,
  cadUsage,
  type CadModel,
} from "./cadLibrary";
import type { AnnotationInstance } from "./annotationState";

type Props = {
  models: CadModel[];
  instances: AnnotationInstance[];
  onApply: (files: File[], removedIds: string[]) => void;
  onClose: () => void;
};
const PAGE_SIZE = 50;

export default function CadLibraryDialog({
  models,
  instances,
  onApply,
  onClose,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const usage = useMemo(() => cadUsage(instances), [instances]);
  const labels = useMemo(() => cadModelLabels(models), [models]);
  const retained = models.filter((model) => !removedIds.includes(model.id));
  const error = cadImportError(files, retained);
  const rows = [
    ...retained.map((model) => ({
      key: model.id,
      name: labels.get(model.id)!,
      count: usage.get(model.id) ?? 0,
      modelId: model.id,
      file: null as File | null,
    })),
    ...files.map((file, index) => ({
      key: `new-${index}`,
      name: file.name,
      count: 0,
      modelId: null as string | null,
      file,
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
      <p>
        Register GLB models for use across all images. Adding models keeps
        existing annotations unchanged.
      </p>
      <div className="image-import-inputs">
        <label className="file-button">
          Select CAD models
          <input
            type="file"
            multiple
            accept=".glb,model/gltf-binary"
            aria-label="Select CAD models"
            onChange={(event) => {
              setFiles(Array.from(event.target.files ?? []));
              event.target.value = "";
              setPage(0);
            }}
          />
        </label>
        <span>{files.length} selected</span>
      </div>
      <div className="image-pair-preview">
        <table aria-label="CAD models">
          <thead>
            <tr>
              <th scope="col">CAD model</th>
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
                <td colSpan={3}>No CAD models.</td>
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
                            setFiles((current) =>
                              current.filter((file) => file !== row.file),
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
      <p className="image-import-hint">
        Only models unused across all images can be deleted. Apply saves
        changes; Cancel discards them.
      </p>
      <div className="image-import-actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          disabled={Boolean(error) || (!files.length && !removedIds.length)}
          onClick={() => onApply(files, removedIds)}
        >
          Apply
        </button>
      </div>
    </dialog>
  );
}
