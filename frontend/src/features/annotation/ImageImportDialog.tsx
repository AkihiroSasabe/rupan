import { useEffect, useMemo, useRef, useState } from "react";
import {
  imageImportError,
  sortImageFiles,
  type ImagePair,
} from "./imageCollection";

type Props = {
  images: ImagePair[];
  depthScaleMm: number;
  onApply: (
    rgb: File[],
    depth: File[],
    removedIds: string[],
    depthScaleMm: number,
  ) => void;
  onClose: () => void;
};

type PairRow = {
  key: string;
  rgbName: string | undefined;
  depthName: string | undefined;
  existingId: string | null;
  pendingIndex: number | null;
};

const PAGE_SIZE = 50;

export default function ImageImportDialog({
  images,
  depthScaleMm,
  onApply,
  onClose,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [rgb, setRgb] = useState<File[]>([]);
  const [depth, setDepth] = useState<File[]>([]);
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const [importScale, setImportScale] = useState(String(depthScaleMm));
  const scale = Number(importScale);
  const validScale = Number.isFinite(scale) && scale > 0;
  const sortedRgb = useMemo(() => sortImageFiles(rgb), [rgb]);
  const sortedDepth = useMemo(() => sortImageFiles(depth), [depth]);
  const retainedImages = useMemo(() => {
    const removed = new Set(removedIds);
    return images.filter((image) => !removed.has(image.id));
  }, [images, removedIds]);
  const hasSelection = rgb.length > 0 || depth.length > 0;
  const error = hasSelection
    ? imageImportError(rgb, depth, retainedImages)
    : null;
  const rows: PairRow[] = [
    ...retainedImages.map((image) => ({
      key: image.id,
      rgbName: image.rgb.name,
      depthName: image.depth.name,
      existingId: image.id,
      pendingIndex: null,
    })),
    ...Array.from(
      { length: Math.max(rgb.length, depth.length) },
      (_, index) => ({
        key: `pending-${index}`,
        rgbName: sortedRgb[index]?.name,
        depthName: sortedDepth[index]?.name,
        existingId: null,
        pendingIndex: index,
      }),
    ),
  ];
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);

  useEffect(() => {
    const dialog = dialogRef.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  function deletePair(row: PairRow) {
    if (row.existingId !== null) {
      setRemovedIds((current) => [...current, row.existingId!]);
    } else if (row.pendingIndex !== null) {
      // 対応済みの両ファイルを一緒に外し、残るペアの対応を変えない。
      const rgbFile = sortedRgb[row.pendingIndex];
      const depthFile = sortedDepth[row.pendingIndex];
      setRgb((current) => current.filter((file) => file !== rgbFile));
      setDepth((current) => current.filter((file) => file !== depthFile));
    }
    setPage(currentPage);
  }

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
      <h2 id="image-import-title">Manage images</h2>
      <div className="image-import-inputs">
        <label className="file-button">
          <svg className="file-button-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 7.5V6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1.5" />
            <path d="M4.2 20h14.6a2 2 0 0 0 1.9-1.4l1.1-4A2 2 0 0 0 19.9 12H6.1a2 2 0 0 0-1.9 1.4l-1.1 4A2 2 0 0 0 4.2 20Z" />
          </svg>
          Select RGB images
          <input
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,image/bmp,.png,.jpg,.jpeg,.webp,.bmp"
            aria-label="Select RGB images"
            onChange={(event) => {
              setRgb(Array.from(event.target.files ?? []));
              event.target.value = "";
              setPage(0);
            }}
          />
        </label>
        <span className="image-import-file-info">PNG, JPG, WebP, BMP · {rgb.length} selected</span>
        <label className="file-button">
          <svg className="file-button-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 7.5V6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1.5" />
            <path d="M4.2 20h14.6a2 2 0 0 0 1.9-1.4l1.1-4A2 2 0 0 0 19.9 12H6.1a2 2 0 0 0-1.9 1.4l-1.1 4A2 2 0 0 0 4.2 20Z" />
          </svg>
          Select depth maps / point clouds
          <input
            type="file"
            multiple
            accept="image/png,image/tiff,.png,.tif,.tiff,.ply,.pcd"
            aria-label="Select depth maps / point clouds"
            onChange={(event) => {
              setDepth(Array.from(event.target.files ?? []));
              event.target.value = "";
              setPage(0);
            }}
          />
        </label>
        <span className="image-import-file-info">PNG, TIFF / PLY, PCD · {depth.length} selected</span>
      </div>
      <label className="image-import-scale">
        Depth / point cloud scale (mm per value)
        <input
          type="number"
          min="0.000001"
          step="any"
          value={importScale}
          onChange={(event) => setImportScale(event.target.value)}
        />
      </label>
      {hasSelection && !validScale && (
        <p role="alert" className="image-import-error">
          mm per value must be a positive number.
        </p>
      )}
      <div className="image-pair-heading">
        <strong>Image and depth data pairs</strong>
        <span>Paired by filename order</span>
      </div>
      <div className="image-pair-preview">
        <table aria-label="Image and depth data pairs">
          <thead>
            <tr>
              <th scope="col">RGB image</th>
              <th scope="col">Depth map / point cloud</th>
              <th scope="col" className="image-pair-actions">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={3}>No image pairs.</td>
              </tr>
            ) : (
              rows
                .slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE)
                .map((row) => (
                  <tr key={row.key}>
                    <td title={row.rgbName}>
                      {row.pendingIndex !== null && (
                        <span className="image-pair-new">New</span>
                      )}
                      {row.rgbName ?? "—"}
                    </td>
                    <td title={row.depthName}>{row.depthName ?? "—"}</td>
                    <td className="image-pair-actions">
                      <button
                        type="button"
                        aria-label={`Delete pair ${row.rgbName ?? row.depthName}`}
                        onClick={() => deletePair(row)}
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
      {removedIds.length > 0 && (
        <p className="image-import-error">
          Deleting a pair also removes its annotations.
        </p>
      )}
      <details className="image-import-details">
        <summary>Format requirements</summary>
        <ul>
          <li>
            <strong>Pairing</strong><br />
            Select equal numbers of RGB images and depth maps or point clouds.<br />
            Filename order is lexicographic: 1.png, 10.png, 2.png.<br />
            Missing files can shift the pairs.
          </li>
          <li><strong>Depth maps:</strong> Aligned to RGB and containing camera Z depth.</li>
          <li><strong>Depth PNG:</strong> 16-bit grayscale, non-interlaced.</li>
          <li>
            <strong>Depth TIFF:</strong> Single-page, single-channel float32.
            Uncompressed, LZW or Deflate; top-left orientation.
          </li>
          <li>
            <strong>Point clouds:</strong> RGB camera coordinates (X right, Y down,
            Z forward).
          </li>
          <li>
            <strong>Scale</strong><br />
            Applies to newly added pairs. It multiplies depth pixel values or
            point cloud XYZ coordinates.<br />
            Use 1 for mm, 1000 for m, or 0.1 for 0.1 mm units.<br />
            Adjust each image later using Point Cloud mm/value.
          </li>
        </ul>
      </details>
      <div className="image-import-actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          disabled={
            Boolean(error) ||
            (hasSelection && !validScale) ||
            (!hasSelection && removedIds.length === 0)
          }
          onClick={() => onApply(rgb, depth, removedIds, scale)}
        >
          Apply
        </button>
      </div>
    </dialog>
  );
}
