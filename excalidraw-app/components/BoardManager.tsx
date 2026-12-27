import React, { useRef, useState } from "react";

import type { OneBoardProjectSummary } from "../data/projectStorage";

import "./BoardManager.scss";

export type BoardManagerProps = {
  open: boolean;
  projects: OneBoardProjectSummary[];
  activeProjectId: string | null;
  isDark: boolean;
  onClose: () => void;
  onCreate: () => void;
  onOpen: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onExport: (id: string) => void;
  onImport: (file: File) => void;
};

const formatUpdatedAt = (timestamp: number) => {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(timestamp);
  } catch {
    return "Saved";
  }
};

export const BoardManager = ({
  open,
  projects,
  activeProjectId,
  isDark,
  onClose,
  onCreate,
  onOpen,
  onRename,
  onDuplicate,
  onDelete,
  onExport,
  onImport,
}: BoardManagerProps) => {
  const importInputRef = useRef<HTMLInputElement>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteId, setDeleteId] = useState<string | null>(null);

  if (!open) return null;

  const startRename = (project: OneBoardProjectSummary) => {
    setRenameId(project.id);
    setRenameValue(project.name);
    setDeleteId(null);
    setOpenMenuId(null);
  };

  const submitRename = (event: React.FormEvent, id: string) => {
    event.preventDefault();
    const nextName = renameValue.trim();
    if (!nextName) return;
    onRename(id, nextName);
    setRenameId(null);
    setRenameValue("");
  };

  return (
    <div
      className="oneboard-projects-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className={`oneboard-projects-dialog ${isDark ? "is-dark" : "is-light"}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="oneboard-projects-title"
      >
        <header className="oneboard-projects-header">
          <div>
            <p className="oneboard-projects-eyebrow">ONEBOARD WORKSPACE</p>
            <h2 id="oneboard-projects-title">Boards &amp; Projects</h2>
            <p className="oneboard-projects-subtitle">
              Each board keeps its own drawings and saved state.
            </p>
          </div>
          <button
            type="button"
            className="oneboard-projects-close"
            aria-label="Close boards"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="oneboard-projects-toolbar">
          <span>{projects.length} {projects.length === 1 ? "board" : "boards"}</span>
          <div className="oneboard-projects-toolbar-actions">
            <input
              ref={importInputRef}
              type="file"
              accept=".oneboard,application/vnd.oneboard.project+json"
              hidden
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                if (file) onImport(file);
                event.currentTarget.value = "";
              }}
            />
            <button
              type="button"
              className="oneboard-projects-import"
              onClick={() => importInputRef.current?.click()}
            >
              Import file
            </button>
            <button
              type="button"
              className="oneboard-projects-create"
              onClick={onCreate}
            >
              <span aria-hidden="true">＋</span> New board
            </button>
          </div>
        </div>

        {projects.length === 0 ? (
          <div className="oneboard-projects-empty">
            <div className="oneboard-projects-empty-icon">▦</div>
            <h3>No boards yet</h3>
            <p>Create your first board to start a project.</p>
            <button type="button" className="oneboard-projects-create" onClick={onCreate}>
              ＋ Create a board
            </button>
          </div>
        ) : (
          <div className="oneboard-projects-grid">
            {projects.map((project) => {
              const isActive = project.id === activeProjectId;
              const isRenaming = renameId === project.id;
              const isMenuOpen = openMenuId === project.id;
              const isConfirmingDelete = deleteId === project.id;

              return (
                <article
                  className={`oneboard-project-card${isActive ? " is-active" : ""}`}
                  key={project.id}
                >
                  <button
                    type="button"
                    className="oneboard-project-preview"
                    onClick={() => onOpen(project.id)}
                    aria-label={`Open ${project.name}`}
                  >
                    <span className="oneboard-project-preview-paper">
                      <span className="oneboard-project-preview-line line-one" />
                      <span className="oneboard-project-preview-line line-two" />
                      <span className="oneboard-project-preview-shape" />
                    </span>
                    {isActive && <span className="oneboard-project-active-tag">OPEN</span>}
                  </button>

                  <div className="oneboard-project-card-details">
                    <div className="oneboard-project-card-copy">
                      {isRenaming ? (
                        <form
                          className="oneboard-project-rename-form"
                          onSubmit={(event) => submitRename(event, project.id)}
                        >
                          <input
                            autoFocus
                            value={renameValue}
                            maxLength={80}
                            aria-label="Board name"
                            onChange={(event) => setRenameValue(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Escape") setRenameId(null);
                            }}
                          />
                          <div>
                            <button type="submit" disabled={!renameValue.trim()}>Save</button>
                            <button type="button" onClick={() => setRenameId(null)}>Cancel</button>
                          </div>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="oneboard-project-name"
                            onClick={() => onOpen(project.id)}
                          >
                            {project.name}
                          </button>
                          <p>Saved {formatUpdatedAt(project.updatedAt)}</p>
                        </>
                      )}
                    </div>

                    <div className="oneboard-project-menu-wrap">
                      <button
                        type="button"
                        className="oneboard-project-more"
                        aria-label={`Options for ${project.name}`}
                        aria-expanded={isMenuOpen}
                        onClick={() => {
                          setOpenMenuId(isMenuOpen ? null : project.id);
                          setDeleteId(null);
                        }}
                      >
                        ⋮
                      </button>
                      {isMenuOpen && (
                        <div className="oneboard-project-menu" role="menu">
                          <button type="button" role="menuitem" onClick={() => startRename(project)}>
                            <span>✎</span> Rename
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              onDuplicate(project.id);
                              setOpenMenuId(null);
                            }}
                          >
                            <span>▢</span> Duplicate
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              onExport(project.id);
                              setOpenMenuId(null);
                            }}
                          >
                            <span>⇩</span> Export project file
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="is-danger"
                            disabled={projects.length <= 1}
                            onClick={() => {
                              setDeleteId(project.id);
                              setOpenMenuId(null);
                            }}
                          >
                            <span>⌫</span> Delete
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {isConfirmingDelete && (
                    <div className="oneboard-project-delete-confirm">
                      <span>Delete “{project.name}”?</span>
                      <div>
                        <button type="button" onClick={() => setDeleteId(null)}>Cancel</button>
                        <button
                          type="button"
                          className="is-danger"
                          onClick={() => {
                            onDelete(project.id);
                            setDeleteId(null);
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        <footer className="oneboard-projects-footer">
Import or export a .oneboard project file to move the complete board, including embedded images, to another device. Choose an autosave folder from the main menu to keep a separate file for every board.
        </footer>
      </section>
    </div>
  );
};

export default BoardManager;
