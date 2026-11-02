import { useId, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { CadPointOption, LinkedCorrespondence, Point2 } from "./types";

type CorrespondenceListProps = {
  actions: ReactNode;
  correspondences: LinkedCorrespondence[];
  cadPoints: CadPointOption[];
  perPointErrors: number[] | null;
  onRemove: (id: number) => void;
  onUpdate: (id: number, correspondence: LinkedCorrespondence) => void;
  onEditingChange: (
    correspondence: LinkedCorrespondence | null,
    imageOrigin: Point2 | null,
  ) => void;
};

type CoordinateDraft = {
  imageX: string;
  imageY: string;
  objectX: string;
  objectY: string;
  objectZ: string;
};

function createCoordinateDraft(
  correspondence: LinkedCorrespondence,
): CoordinateDraft {
  return {
    imageX: String(correspondence.imagePoint.x),
    imageY: String(correspondence.imagePoint.y),
    objectX: String(correspondence.objectPoint.x),
    objectY: String(correspondence.objectPoint.y),
    objectZ: String(correspondence.objectPoint.z),
  };
}

function toFiniteNumber(value: string): number | null {
  if (value.trim() === "") {
    return null;
  }

  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : null;
}

function createCorrespondenceFromDraft(
  correspondence: LinkedCorrespondence,
  draft: CoordinateDraft,
): LinkedCorrespondence | null {
  const imageX = toFiniteNumber(draft.imageX);
  const imageY = toFiniteNumber(draft.imageY);
  const objectX = toFiniteNumber(draft.objectX);
  const objectY = toFiniteNumber(draft.objectY);
  const objectZ = toFiniteNumber(draft.objectZ);

  if (
    imageX === null ||
    imageY === null ||
    objectX === null ||
    objectY === null ||
    objectZ === null
  ) {
    return null;
  }

  return {
    ...correspondence,
    imagePoint: { x: imageX, y: imageY },
    objectPoint: { x: objectX, y: objectY, z: objectZ },
  };
}

function SharedPointBadge({ label }: { label: string }) {
  const tooltipId = useId();
  const [position, setPosition] = useState<{
    top: number;
    left: number;
  } | null>(null);
  function showTooltip(element: HTMLElement) {
    const rect = element.getBoundingClientRect();
    setPosition({
      top: Math.max(8, rect.top - 36),
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 300)),
    });
  }
  return (
    <span
      className="shared-point-badge"
      tabIndex={0}
      aria-describedby={position ? tooltipId : undefined}
      onMouseEnter={(event) => showTooltip(event.currentTarget)}
      onMouseLeave={() => setPosition(null)}
      onFocus={(event) => showTooltip(event.currentTarget)}
      onBlur={() => setPosition(null)}
      onKeyDown={(event) => {
        if (event.key === "Escape") setPosition(null);
      }}
    >
      Shared
      {position &&
        createPortal(
          <span
            id={tooltipId}
            role="tooltip"
            className="shared-point-tooltip"
            style={position}
          >
            Editing {label} updates all linked instances.
          </span>,
          document.body,
        )}
    </span>
  );
}

function CorrespondenceList({
  actions,
  correspondences,
  cadPoints,
  perPointErrors,
  onRemove,
  onUpdate,
  onEditingChange,
}: CorrespondenceListProps) {
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<CoordinateDraft | null>(null);

  function updateDraft(
    correspondence: LinkedCorrespondence,
    field: keyof CoordinateDraft,
    value: string,
  ) {
    if (!draft) {
      return;
    }

    const updatedDraft = { ...draft, [field]: value };
    setDraft(updatedDraft);
    onEditingChange(
      createCorrespondenceFromDraft(correspondence, updatedDraft),
      correspondence.imagePoint,
    );
  }

  function saveCorrespondence(correspondence: LinkedCorrespondence) {
    if (!draft) {
      return;
    }

    const updatedCorrespondence = createCorrespondenceFromDraft(
      correspondence,
      draft,
    );
    if (!updatedCorrespondence) {
      return;
    }

    onUpdate(correspondence.id, updatedCorrespondence);
    setEditingId(null);
    setDraft(null);
    onEditingChange(null, null);
  }

  const canSave =
    draft !== null &&
    Object.values(draft).every((value) => toFiniteNumber(value) !== null);
  return (
    <section className="correspondence-list">
      <h3>2D-3D Correspondences</h3>
      <div className="correspondence-controls">{actions}</div>

      {correspondences.length === 0 ? (
        <p className="empty-result">No correspondences yet.</p>
      ) : (
        <div className="correspondence-table-scroll">
          <table className="correspondence-table">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Image point (px)</th>
                <th scope="col">Object point (mm)</th>
                <th scope="col">Error (px)</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {correspondences.map((correspondence, index) => {
                const isEditing = editingId === correspondence.id;
                const cadPoint = cadPoints.find(
                  (point) => point.id === correspondence.cadPointId,
                );

                return (
                  <tr key={correspondence.id}>
                    <th scope="row">{index}</th>
                    <td>
                      {isEditing && draft ? (
                        <>
                          <input
                            className="coordinate-input"
                            type="number"
                            step="1"
                            aria-label={`Correspondence ${index} image x`}
                            value={draft.imageX}
                            onChange={(event) =>
                              updateDraft(
                                correspondence,
                                "imageX",
                                event.target.value,
                              )
                            }
                          />
                          <input
                            className="coordinate-input"
                            type="number"
                            step="1"
                            aria-label={`Correspondence ${index} image y`}
                            value={draft.imageY}
                            onChange={(event) =>
                              updateDraft(
                                correspondence,
                                "imageY",
                                event.target.value,
                              )
                            }
                          />
                        </>
                      ) : (
                        <>
                          ({correspondence.imagePoint.x.toFixed(1)},{" "}
                          {correspondence.imagePoint.y.toFixed(1)})
                        </>
                      )}
                    </td>
                    <td>
                      <span className="cad-point-reference">
                        {cadPoint?.label}
                      </span>
                      {isEditing && cadPoint && cadPoint.instanceCount > 1 && (
                        <SharedPointBadge label={cadPoint.label} />
                      )}
                      {isEditing && draft ? (
                        <>
                          <input
                            className="coordinate-input"
                            type="number"
                            step="0.1"
                            aria-label={`Correspondence ${index} object x`}
                            value={draft.objectX}
                            onChange={(event) =>
                              updateDraft(
                                correspondence,
                                "objectX",
                                event.target.value,
                              )
                            }
                          />
                          <input
                            className="coordinate-input"
                            type="number"
                            step="0.1"
                            aria-label={`Correspondence ${index} object y`}
                            value={draft.objectY}
                            onChange={(event) =>
                              updateDraft(
                                correspondence,
                                "objectY",
                                event.target.value,
                              )
                            }
                          />
                          <input
                            className="coordinate-input"
                            type="number"
                            step="0.1"
                            aria-label={`Correspondence ${index} object z`}
                            value={draft.objectZ}
                            onChange={(event) =>
                              updateDraft(
                                correspondence,
                                "objectZ",
                                event.target.value,
                              )
                            }
                          />
                        </>
                      ) : (
                        <>
                          ({correspondence.objectPoint.x.toFixed(4)},{" "}
                          {correspondence.objectPoint.y.toFixed(4)},{" "}
                          {correspondence.objectPoint.z.toFixed(4)})
                        </>
                      )}
                    </td>
                    <td>
                      {perPointErrors?.[index] === undefined
                        ? "—"
                        : perPointErrors[index].toFixed(3)}
                    </td>
                    <td>
                      {isEditing ? (
                        <>
                          <button
                            type="button"
                            onClick={() => saveCorrespondence(correspondence)}
                            disabled={!canSave}
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(null);
                              setDraft(null);
                              onEditingChange(null, null);
                            }}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(correspondence.id);
                              setDraft(createCoordinateDraft(correspondence));
                              onEditingChange(
                                correspondence,
                                correspondence.imagePoint,
                              );
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemove(correspondence.id)}
                          >
                            Remove
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default CorrespondenceList;
