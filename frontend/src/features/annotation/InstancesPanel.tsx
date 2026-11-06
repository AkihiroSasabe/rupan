export type InstanceListItem = {
  id: string;
  number: number;
  cadFileName: string;
  status: string;
  isActive: boolean;
};

type InstancesPanelProps = {
  instances: InstanceListItem[];
  showAllPoses: boolean;
  onShowAllPosesChange: (show: boolean) => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  canAdd?: boolean;
};

function InstancesPanel({
  instances,
  showAllPoses,
  onShowAllPosesChange,
  onSelect,
  onNew,
  onDelete,
  canAdd = true,
}: InstancesPanelProps) {
  return (
    <section className="instances-panel">
      <div className="instances-heading">
        <h3>Instances ({instances.length})</h3>
        <button type="button" onClick={onNew} disabled={!canAdd}>
          New Instance
        </button>
      </div>

      <label className="show-all-poses-toggle">
        <input
          type="checkbox"
          checked={showAllPoses}
          disabled={!canAdd}
          onChange={(event) => onShowAllPosesChange(event.target.checked)}
        />
        Show all poses
      </label>

      <div className="instances-table-scroll">
        {instances.length === 0 ? (
          <p className="empty-result">
            No instances. Select “New Instance” to begin.
          </p>
        ) : (
          <table className="instances-table">
            <thead>
              <tr>
                <th scope="col">Instance</th>
                <th scope="col">CAD</th>
                <th scope="col">Status</th>
                <th scope="col" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {instances.map((instance) => (
                <tr
                  key={instance.id}
                  className={instance.isActive ? "is-active" : undefined}
                  onClick={() => onSelect(instance.id)}
                >
                  <td>
                    <button
                      type="button"
                      className="instance-select-button"
                      aria-pressed={instance.isActive}
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelect(instance.id);
                      }}
                    >
                      <span className="instance-active-marker" aria-hidden>
                        {instance.isActive ? "●" : "○"}
                      </span>{" "}
                      #{instance.number}
                    </button>
                  </td>
                  <td
                    className="instance-cad-name"
                    title={instance.cadFileName}
                  >
                    {instance.cadFileName}
                  </td>
                  <td>{instance.status}</td>
                  <td>
                    <button
                      type="button"
                      className="instance-delete-button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onDelete(instance.id);
                      }}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

export default InstancesPanel;
