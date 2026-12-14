import { AlertTriangle, FileUp, LampCeiling, PencilRuler } from "lucide-react";

import { DEMO } from "./demo";
import type { Project, WorkspaceMode } from "./types";

export function AppTopBar({
  project,
  workspace,
  onWorkspaceChange,
  onReplaceIfc,
}: {
  readonly project: Project;
  readonly workspace: WorkspaceMode;
  readonly onWorkspaceChange: (workspace: WorkspaceMode) => void;
  readonly onReplaceIfc: () => void;
}) {
  return (
    <header className="topbar">
      <div className="brand-mark"><svg width="26" height="26" viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <path d="M3 28V12L16 4l13 8v16H3ZM16 4v10" stroke="currentColor" strokeWidth="2" />
        <path d="M16 12 9 23h14Z" fill="#efb978" />
      </svg><span>Home Twin</span></div>
      <div className="project-title">
        <span>{project.building.name}</span>
        <small>{project.building.schema} · {DEMO ? "sample model" : "local model"}</small>
      </div>
      <div className="segmented" role="group" aria-label="Workspace">
        <button
          type="button"
          className={workspace === "design" ? "segmented-option segmented-option--active" : "segmented-option"}
          aria-pressed={workspace === "design"}
          onClick={() => onWorkspaceChange("design")}
        >
          <LampCeiling size={15} /> Lighting
        </button>
        <button
          type="button"
          className={workspace === "trace" ? "segmented-option segmented-option--active" : "segmented-option"}
          aria-pressed={workspace === "trace"}
          onClick={() => onWorkspaceChange("trace")}
        >
          <PencilRuler size={15} /> Trace plan
        </button>
      </div>
      <div className="topbar-actions">
        <span className="revision-chip" title={project.building.revision}>Rev {project.building.revision.slice(7, 15)}</span>
        {project.server_stale ? (
          <span
            className="revision-chip revision-chip--stale"
            title="Python is loaded once, so a fix edited since then is not running. Stop the server and start it again."
          >
            <AlertTriangle size={13} /> Server needs restarting
          </span>
        ) : null}
        <button className="button button--quiet button--compact" type="button" onClick={onReplaceIfc}><FileUp size={15} /> <span>Replace IFC</span></button>
      </div>
    </header>
  );
}
