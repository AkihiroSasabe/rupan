import type { Correspondence } from "./types";

type CorrespondenceListProps = {
  correspondences: Correspondence[];
  perPointErrors: number[] | null;
  onRemove: (id: number) => void;
};

function CorrespondenceList({
  correspondences,
  perPointErrors,
  onRemove,
}: CorrespondenceListProps) {
  return (
    <section className="correspondence-list">
      <h3>2D-3D Correspondences</h3>

      {correspondences.length === 0 ? (
        <p className="empty-result">No correspondences yet.</p>
      ) : (
        <div className="correspondence-table-scroll">
          <table className="correspondence-table">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Image point (px)</th>
                <th scope="col">Object point</th>
                <th scope="col">Error (px)</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {correspondences.map((correspondence, index) => (
                <tr key={correspondence.id}>
                  <th scope="row">{index + 1}</th>
                  <td>
                    ({correspondence.imagePoint.x.toFixed(1)},{" "}
                    {correspondence.imagePoint.y.toFixed(1)})
                  </td>
                  <td>
                    ({correspondence.objectPoint.x.toFixed(4)},{" "}
                    {correspondence.objectPoint.y.toFixed(4)},{" "}
                    {correspondence.objectPoint.z.toFixed(4)})
                  </td>
                  <td>
                    {perPointErrors?.[index] === undefined
                      ? "—"
                      : perPointErrors[index].toFixed(3)}
                  </td>
                  <td>
                    <button
                      type="button"
                      onClick={() => onRemove(correspondence.id)}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default CorrespondenceList;
