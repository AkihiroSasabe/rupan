import { useEffect, useMemo, useRef, useState } from "react";
import {
  imageImportError,
  sortImageFiles,
  type ImagePair,
} from "./imageCollection";

type Props = {
  images: ImagePair[];
  onAdd: (rgb: File[], depth: File[]) => void;
  onClose: () => void;
};

const PAGE_SIZE = 50;

export default function ImageImportDialog({ images, onAdd, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [rgb, setRgb] = useState<File[]>([]);
  const [depth, setDepth] = useState<File[]>([]);
  const [page, setPage] = useState(0);
  const sortedRgb = useMemo(() => sortImageFiles(rgb), [rgb]);
  const sortedDepth = useMemo(() => sortImageFiles(depth), [depth]);
  const error = imageImportError(rgb, depth, images);
  const hasSelection = rgb.length > 0 || depth.length > 0;
  const total = Math.max(rgb.length, depth.length);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  useEffect(() => {
    const dialog = dialogRef.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="image-import-dialog"
      aria-labelledby="image-import-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose();
      }}
    >
      <h2 id="image-import-title">Add images</h2>
      <p>
        Select equal numbers of RGB images and depth maps. Each group is sorted
        in lexicographic filename order, then paired by position.
      </p>
      <div className="image-import-inputs">
        <label className="file-button">
          Select RGB images
          <input
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,image/bmp,.png,.jpg,.jpeg,.webp,.bmp"
            aria-label="Select RGB images"
            onChange={(event) => {
              setRgb(Array.from(event.target.files ?? []));
              setPage(0);
            }}
          />
        </label>
        <span>{rgb.length} selected</span>
        <label className="file-button">
          Select depth maps
          <input
            type="file"
            multiple
            accept="image/png,.png"
            aria-label="Select depth maps"
            onChange={(event) => {
              setDepth(Array.from(event.target.files ?? []));
              setPage(0);
            }}
          />
        </label>
        <span>{depth.length} selected</span>
      </div>
      <p className="image-import-hint">
        Depth maps: aligned 16-bit grayscale, non-interlaced PNG. Example order:
        1.png, 10.png, 2.png. Existing pairs and annotations are kept.
      </p>
      {hasSelection && (
        <>
          <div className="image-pair-preview">
            <table>
              <thead>
                <tr>
                  <th scope="col">RGB image</th>
                  <th scope="col">Depth map</th>
                </tr>
              </thead>
              <tbody>
                {Array.from(
                  { length: Math.min(PAGE_SIZE, total - page * PAGE_SIZE) },
                  (_, offset) => {
                    const index = page * PAGE_SIZE + offset;
                    return (
                      <tr key={index}>
                        <td title={sortedRgb[index]?.name}>
                          {sortedRgb[index]?.name ?? "—"}
                        </td>
                        <td title={sortedDepth[index]?.name}>
                          {sortedDepth[index]?.name ?? "—"}
                        </td>
                      </tr>
                    );
                  },
                )}
              </tbody>
            </table>
          </div>
          {pageCount > 1 && (
            <div className="image-import-pagination">
              <button
                type="button"
                disabled={page === 0}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </button>
              <span>
                {page + 1} / {pageCount}
              </span>
              <button
                type="button"
                disabled={page + 1 === pageCount}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </div>
          )}
          {error ? (
            <p role="alert" className="image-import-error">
              {error}
            </p>
          ) : (
            <p>
              Check the pairs before adding. Missing files can shift the
              pairing.
            </p>
          )}
        </>
      )}
      <div className="image-import-actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          disabled={Boolean(error)}
          onClick={() => onAdd(rgb, depth)}
        >
          Add
        </button>
      </div>
    </dialog>
  );
}
