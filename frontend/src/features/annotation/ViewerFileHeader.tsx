import type { ChangeEventHandler, ReactNode } from "react";

type ViewerFileHeaderProps = {
  title: string;
  fileName: string | null;
  accept?: string;
  openLabel: string;
  onFileChange?: ChangeEventHandler<HTMLInputElement>;
  onOpen?: () => void;
  children?: ReactNode;
  disabled?: boolean;
  hideOpen?: boolean;
};

function ViewerFileHeader({
  title,
  fileName,
  accept,
  openLabel,
  onFileChange,
  onOpen,
  children,
  disabled = false,
  hideOpen = false,
}: ViewerFileHeaderProps) {
  const buttonContent = (
    <>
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
    </>
  );
  return (
    <div className="viewer-title-row">
      <h2>{title}</h2>

      {children}
      {!children && fileName && (
        <p className="viewer-file-name" title={fileName}>
          {fileName}
        </p>
      )}

      {!hideOpen &&
        (onOpen ? (
          <button
            type="button"
            className="file-button"
            aria-label={openLabel}
            onClick={onOpen}
            disabled={disabled}
          >
            {buttonContent}
          </button>
        ) : (
          <label className="file-button" aria-disabled={disabled}>
            {buttonContent}
            <input
              type="file"
              accept={accept}
              aria-label={openLabel}
              onChange={onFileChange}
              disabled={disabled}
            />
          </label>
        ))}
    </div>
  );
}

export default ViewerFileHeader;
