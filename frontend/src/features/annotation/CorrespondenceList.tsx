import type { Correspondence } from "./types";

type CorrespondenceListProps = {
  correspondences: Correspondence[];
};

function CorrespondenceList({
  correspondences,
}: CorrespondenceListProps) {
  return (
    <div className="correspondence-list">
      <h3>Correspondences</h3>

      {correspondences.length === 0 ? (
        <p>No correspondences yet.</p>
      ) : (
        <ol>
          {correspondences.map((correspondence, index) => (
            <li key={index}>
              <span>
                Image: (
                {correspondence.imagePoint.x.toFixed(1)},
                {" "}
                {correspondence.imagePoint.y.toFixed(1)}
                )
              </span>

              {" → "}

              <span>
                Object: (
                {correspondence.objectPoint.x.toFixed(4)},
                {" "}
                {correspondence.objectPoint.y.toFixed(4)},
                {" "}
                {correspondence.objectPoint.z.toFixed(4)}
                )
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export default CorrespondenceList;