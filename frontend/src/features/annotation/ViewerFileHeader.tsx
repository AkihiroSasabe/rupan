import type { ChangeEventHandler } from "react";

type ViewerFileHeaderProps = {
  title: string;
  fileName: string | null;
  accept: string;
  openLabel: string;
  onFileChange: ChangeEventHandler<HTMLInputElement>;
};

function ViewerFileHeader({
  title,
  fileName,
  accept,
  openLabel,
  onFileChange,
}: ViewerFileHeaderProps) {
  return (
    <div className="viewer-title-row">
      <h2>{title}</h2>

      {fileName && (
        <p className="viewer-file-name" title={fileName}>
          {fileName}
        </p>
      )}

      <label className="file-button">
        <svg
          className="file-button-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 7.5V6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1.5" />
          <path d="M4.2 20h14.6a2 2 0 0 0 1.9-1.4l1.1-4A2 2 0 0 0 19.9 12H6.1a2 2 0 0 0-1.9 1.4l-1.1 4A2 2 0 0 0 4.2 20Z" />
        </svg>
        <span>Open</span>
        <input
          type="file"
          accept={accept}
          aria-label={openLabel}
          onChange={onFileChange}
        />
      </label>
    </div>
  );
}

export default ViewerFileHeader;
