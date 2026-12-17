import {
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  FilePlus,
  FileUp,
  Folder,
  FolderOpen,
  FolderPlus,
  Map,
  MoreHorizontal,
  Pencil,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { createDefaultDialogClient } from "../../adapters/tauri/dialogClient";
import { isTauriRuntime } from "../../adapters/tauri/settingsClient";
import { type VaultClient } from "../../adapters/tauri/vaultClient";
import {
  DEFAULT_NOTEBOOK_COVER,
  DEFAULT_PAPER_TEMPLATE,
  type NotebookCover,
  type VaultDocumentEntry,
  type VaultTreeEntry,
  collectFolderRelPaths,
  createPdfNotebookPages,
  filterVaultTree,
  getCoverPresetById,
} from "../../domain";
import { useAssetUrl } from "../../renderer/canvas/useAssetUrl";
import { inspectPdfBytes, loadPdfDocument } from "../../renderer/pdf/pdfEngine";
import { CreateNotebookDialog } from "../notebook/CreateNotebookDialog";
import { useTabsStore } from "../stores/tabsStore";
import { useToastStore } from "../stores/toastStore";
import { formatVaultError, useVaultStore } from "../stores/vaultStore";
import { NewDocumentDialog } from "./NewDocumentDialog";

const DRAG_MIME_TYPE = "application/x-ajna-vault-entry";

export interface VaultSidebarProps {
  vaultClient: VaultClient;
}

interface PendingDelete {
  entry: VaultTreeEntry;
}

function NotebookCoverPreview({
  bundleRelPath,
  cover,
  vaultClient,
}: {
  bundleRelPath: string;
  cover?: NotebookCover;
  vaultClient: VaultClient;
}) {
  const imageAssetPath =
    cover && cover.kind === "image" && cover.assetRelPath ? cover.assetRelPath : "";
  const { srcUrl } = useAssetUrl(vaultClient, bundleRelPath, imageAssetPath);

  if (cover?.kind === "image" && imageAssetPath && srcUrl) {
    return (
      <span className="vault-notebook-cover-preview" aria-hidden="true">
        <img src={srcUrl} alt="" />
      </span>
    );
  }

  const preset = getCoverPresetById(cover?.kind === "preset" ? cover.presetId : "slate-minimal");
  return (
    <span
      className="vault-notebook-cover-preview"
      aria-hidden="true"
      style={{
        background: `linear-gradient(135deg, ${preset.primaryColor} 0%, ${preset.accentColor} 100%)`,
      }}
    />
  );
}

export function VaultSidebar({ vaultClient }: VaultSidebarProps) {
  const tree = useVaultStore((state) => state.tree);
  const searchQuery = useVaultStore((state) => state.searchQuery);
  const selectedFolderRelPath = useVaultStore((state) => state.selectedFolderRelPath);
  const setSearchQuery = useVaultStore((state) => state.setSearchQuery);
  const setSelectedFolderRelPath = useVaultStore((state) => state.setSelectedFolderRelPath);
  const createFolder = useVaultStore((state) => state.createFolder);
  const renameEntry = useVaultStore((state) => state.renameEntry);
  const moveEntry = useVaultStore((state) => state.moveEntry);
  const deleteEntry = useVaultStore((state) => state.deleteEntry);
  const openDocument = useVaultStore((state) => state.openDocument);
  const refreshTree = useVaultStore((state) => state.refreshTree);
  const activeTabId = useTabsStore((state) => state.activeTabId);
  const pushToast = useToastStore((state) => state.pushToast);

  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set());
  const [newDocDialogTarget, setNewDocDialogTarget] = useState<string | null>(null);
  const [newNotebookDialogTarget, setNewNotebookDialogTarget] = useState<string | null>(null);
  const pdfImportInputRef = useRef<HTMLInputElement | null>(null);
  const pdfImportTargetRef = useRef<string>("");
  const [creatingFolderParent, setCreatingFolderParent] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState("");
  const [renamingRelPath, setRenamingRelPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [menuEntryRelPath, setMenuEntryRelPath] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [dropTargetRelPath, setDropTargetRelPath] = useState<string | null>(null);

  const filteredTree = useMemo(() => filterVaultTree(tree, searchQuery), [tree, searchQuery]);

  const effectiveExpanded = useMemo(() => {
    if (searchQuery.trim().length > 0) {
      return new Set(collectFolderRelPaths(filteredTree));
    }
    return expandedFolders;
  }, [expandedFolders, filteredTree, searchQuery]);

  useEffect(() => {
    if (!menuEntryRelPath) {
      return;
    }
    const handleGlobalClick = () => setMenuEntryRelPath(null);
    window.addEventListener("click", handleGlobalClick);
    return () => window.removeEventListener("click", handleGlobalClick);
  }, [menuEntryRelPath]);

  const toggleFolderExpanded = (relPath: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(relPath)) {
        next.delete(relPath);
      } else {
        next.add(relPath);
      }
      return next;
    });
  };

  const expandFolder = (relPath: string) => {
    if (!relPath) {
      return;
    }
    setExpandedFolders((prev) => {
      if (prev.has(relPath)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(relPath);
      return next;
    });
  };

  const handleStartCreateFolder = (parentRelPath: string) => {
    expandFolder(parentRelPath);
    setCreatingFolderParent(parentRelPath);
    setNewFolderName("");
    setMenuEntryRelPath(null);
  };

  const handleCommitCreateFolder = async (event: FormEvent) => {
    event.preventDefault();
    if (creatingFolderParent === null) {
      return;
    }
    const trimmed = newFolderName.trim();
    if (trimmed.length === 0) {
      setCreatingFolderParent(null);
      return;
    }

    try {
      await createFolder(creatingFolderParent, trimmed, vaultClient);
      setCreatingFolderParent(null);
      setNewFolderName("");
    } catch (error) {
      pushToast("error", formatVaultError(error, "Failed to create Folder."));
    }
  };

  const handleStartRename = (entry: VaultTreeEntry) => {
    setRenamingRelPath(entry.relPath);
    setRenameDraft(entry.name);
    setMenuEntryRelPath(null);
  };

  const handleCommitRename = async (entry: VaultTreeEntry) => {
    const trimmed = renameDraft.trim();
    setRenamingRelPath(null);
    if (trimmed.length === 0 || trimmed === entry.name) {
      return;
    }
    try {
      await renameEntry(entry.relPath, trimmed, vaultClient);
    } catch (error) {
      pushToast("error", formatVaultError(error, "Failed to rename entry."));
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) {
      return;
    }
    const target = pendingDelete.entry;
    setPendingDelete(null);
    try {
      await deleteEntry(target.relPath, vaultClient);
    } catch (error) {
      pushToast("error", formatVaultError(error, "Failed to delete entry."));
    }
  };

  const handleOpenDocument = async (entry: VaultDocumentEntry) => {
    try {
      await openDocument(entry, vaultClient);
    } catch (error) {
      pushToast("error", formatVaultError(error, `Failed to open "${entry.name}".`));
    }
  };

  const triggerImportPdfAsNotebook = (parentRelPath: string) => {
    pdfImportTargetRef.current = parentRelPath;
    if (isTauriRuntime()) {
      void (async () => {
        const dialog = createDefaultDialogClient();
        const paths = dialog.pickFiles
          ? await dialog.pickFiles({
              title: "Import PDF as Notebook",
              multiple: false,
              filters: [{ name: "PDF Documents", extensions: ["pdf"] }],
            })
          : [];
        const sourcePath = paths[0];
        if (!sourcePath) return;

        const fileName = sourcePath.split(/[/\\]/).pop()?.trim() || "Imported.pdf";
        const baseName = fileName.replace(/\.pdf$/i, "").trim() || "Imported PDF";

        try {
          const created = await vaultClient.createDocument({
            parentRelPath,
            name: baseName,
            kind: "notebook",
            cover: DEFAULT_NOTEBOOK_COVER,
            defaultTemplate: DEFAULT_PAPER_TEMPLATE,
          });
          if (created.kind !== "document") {
            throw new Error("Expected created Notebook entry.");
          }

          const asset = await vaultClient.importAsset(created.relPath, {
            originalName: fileName,
            mimeType: "application/pdf",
            source: { kind: "filePath", sourcePath },
          });

          const url = await vaultClient.resolveAssetUrl(created.relPath, asset.relativePath);
          let pageSpecs = [{ pageNumber: 1, width: 794, height: 1123 }];
          try {
            const handle = await loadPdfDocument({ kind: "url", url });
            try {
              pageSpecs = await handle.getPageSpecs();
            } finally {
              await handle.destroy();
            }
          } catch {
            // Fallback single page spec
          }

          const loaded = await vaultClient.loadDocument(created.relPath);
          if (loaded.kind === "notebook") {
            const pdfPages = createPdfNotebookPages(asset.id, asset.relativePath, pageSpecs);
            await vaultClient.saveDocument(created.relPath, {
              ...loaded,
              pages: pdfPages,
              updatedAt: new Date().toISOString(),
            });
          }

          await refreshTree(vaultClient);
          await openDocument(created, vaultClient);
          pushToast("info", `Imported "${baseName}" (${pageSpecs.length} pages).`);
        } catch (error) {
          pushToast("error", formatVaultError(error, `Failed to import PDF "${fileName}".`));
        }
      })();
      return;
    }
    pdfImportInputRef.current?.click();
  };

  const handleImportPdfFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }

    const parentRelPath = pdfImportTargetRef.current;
    const baseName = file.name.replace(/\.pdf$/i, "").trim() || "Imported PDF";

    try {
      const buffer =
        typeof file.arrayBuffer === "function" ? await file.arrayBuffer() : new ArrayBuffer(0);
      const uint8 = new Uint8Array(buffer);
      const pageSpecs = await inspectPdfBytes(uint8);

      const created = await vaultClient.createDocument({
        parentRelPath,
        name: baseName,
        kind: "notebook",
        cover: DEFAULT_NOTEBOOK_COVER,
        defaultTemplate: DEFAULT_PAPER_TEMPLATE,
      });

      if (created.kind !== "document") {
        throw new Error("Expected created Notebook entry.");
      }

      const asset = await vaultClient.importAsset(created.relPath, {
        originalName: file.name || `${baseName}.pdf`,
        mimeType: "application/pdf",
        source: { kind: "bytes", data: Array.from(uint8) },
      });

      const loaded = await vaultClient.loadDocument(created.relPath);
      if (loaded.kind === "notebook") {
        const pdfPages = createPdfNotebookPages(asset.id, asset.relativePath, pageSpecs);
        await vaultClient.saveDocument(created.relPath, {
          ...loaded,
          pages: pdfPages,
          updatedAt: new Date().toISOString(),
        });
      }

      await refreshTree(vaultClient);
      await openDocument(created, vaultClient);
      pushToast("info", `Imported "${baseName}" (${pageSpecs.length} pages).`);
    } catch (error) {
      pushToast("error", formatVaultError(error, `Failed to import PDF "${file.name}".`));
    }
  };

  const handleDragStart = (event: DragEvent, relPath: string) => {
    event.dataTransfer.setData(DRAG_MIME_TYPE, relPath);
    event.dataTransfer.setData("text/plain", relPath);
    event.dataTransfer.effectAllowed = "move";
  };

  const readDraggedRelPath = (event: DragEvent): string => {
    return (
      event.dataTransfer.getData(DRAG_MIME_TYPE) || event.dataTransfer.getData("text/plain") || ""
    );
  };

  const handleDropOnFolder = async (event: DragEvent, targetFolderRelPath: string) => {
    event.preventDefault();
    event.stopPropagation();
    setDropTargetRelPath(null);

    const sourceRelPath = readDraggedRelPath(event);
    if (!sourceRelPath || sourceRelPath === targetFolderRelPath) {
      return;
    }

    try {
      await moveEntry(sourceRelPath, targetFolderRelPath, vaultClient);
      expandFolder(targetFolderRelPath);
    } catch (error) {
      pushToast("error", formatVaultError(error, "Failed to move entry."));
    }
  };

  const renderEntry = (entry: VaultTreeEntry, depth: number) => {
    const isFolder = entry.kind === "folder";
    const isExpanded = isFolder && effectiveExpanded.has(entry.relPath);
    const isSelected = isFolder
      ? selectedFolderRelPath === entry.relPath
      : activeTabId === entry.id;
    const isRenaming = renamingRelPath === entry.relPath;
    const isDropTarget = isFolder && dropTargetRelPath === entry.relPath;

    return (
      <li
        key={entry.relPath}
        className="vault-tree-node"
        role="treeitem"
        aria-expanded={isFolder ? isExpanded : undefined}
      >
        <div
          className="vault-tree-row"
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          data-selected={isSelected ? "true" : undefined}
          data-drop-target={isDropTarget ? "true" : undefined}
          data-entry-kind={entry.kind}
          data-document-kind={entry.kind === "document" ? entry.documentKind : undefined}
          draggable={!isRenaming}
          onDragStart={(event) => handleDragStart(event, entry.relPath)}
          onDragOver={(event) => {
            if (!isFolder) {
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            if (dropTargetRelPath !== entry.relPath) {
              setDropTargetRelPath(entry.relPath);
            }
          }}
          onDragLeave={(event) => {
            if (!isFolder) {
              return;
            }
            event.stopPropagation();
            if (dropTargetRelPath === entry.relPath) {
              setDropTargetRelPath(null);
            }
          }}
          onDrop={(event) => {
            if (isFolder) {
              void handleDropOnFolder(event, entry.relPath);
            }
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            setMenuEntryRelPath(entry.relPath);
          }}
        >
          {isRenaming ? (
            <form
              className="vault-rename-form"
              onSubmit={(event) => {
                event.preventDefault();
                void handleCommitRename(entry);
              }}
            >
              <input
                type="text"
                className="vault-inline-input"
                aria-label={`Rename ${entry.name}`}
                value={renameDraft}
                autoFocus
                onChange={(event) => setRenameDraft(event.target.value)}
                onBlur={() => void handleCommitRename(entry)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    setRenamingRelPath(null);
                  }
                }}
              />
            </form>
          ) : (
            <>
              <button
                type="button"
                className="vault-tree-button"
                onClick={() => {
                  if (isFolder) {
                    setSelectedFolderRelPath(entry.relPath);
                    toggleFolderExpanded(entry.relPath);
                  } else {
                    void handleOpenDocument(entry);
                  }
                }}
              >
                {isFolder ? (
                  <>
                    <span className="vault-chevron" aria-hidden="true">
                      {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </span>
                    {isExpanded ? (
                      <FolderOpen size={15} aria-hidden="true" />
                    ) : (
                      <Folder size={15} aria-hidden="true" />
                    )}
                  </>
                ) : entry.documentKind === "canvas" ? (
                  <>
                    <span className="vault-chevron-spacer" aria-hidden="true" />
                    <Map size={15} aria-hidden="true" />
                  </>
                ) : (
                  <>
                    <span className="vault-chevron-spacer" aria-hidden="true" />
                    <NotebookCoverPreview
                      bundleRelPath={entry.relPath}
                      {...(entry.cover !== undefined ? { cover: entry.cover } : {})}
                      vaultClient={vaultClient}
                    />
                  </>
                )}
                <span className="vault-tree-label">{entry.name}</span>
              </button>

              <button
                type="button"
                className="vault-row-menu-button"
                aria-label={`Actions for ${entry.name}`}
                onClick={(event) => {
                  event.stopPropagation();
                  setMenuEntryRelPath((prev) => (prev === entry.relPath ? null : entry.relPath));
                }}
              >
                <MoreHorizontal size={14} aria-hidden="true" />
              </button>
            </>
          )}

          {menuEntryRelPath === entry.relPath && (
            <div
              className="vault-context-menu"
              role="menu"
              aria-label={`Actions for ${entry.name}`}
              onClick={(event) => event.stopPropagation()}
            >
              {isFolder && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="vault-context-item"
                    onClick={() => handleStartCreateFolder(entry.relPath)}
                  >
                    <FolderPlus size={14} aria-hidden="true" />
                    <span>New Folder</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="vault-context-item"
                    onClick={() => {
                      setMenuEntryRelPath(null);
                      setNewDocDialogTarget(entry.relPath);
                    }}
                  >
                    <FilePlus size={14} aria-hidden="true" />
                    <span>New Document</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="vault-context-item"
                    onClick={() => {
                      setMenuEntryRelPath(null);
                      setNewNotebookDialogTarget(entry.relPath);
                    }}
                  >
                    <BookOpen size={14} aria-hidden="true" />
                    <span>New Notebook</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="vault-context-item"
                    onClick={() => {
                      setMenuEntryRelPath(null);
                      triggerImportPdfAsNotebook(entry.relPath);
                    }}
                  >
                    <FileUp size={14} aria-hidden="true" />
                    <span>Import PDF as Notebook</span>
                  </button>
                </>
              )}
              <button
                type="button"
                role="menuitem"
                className="vault-context-item"
                onClick={() => handleStartRename(entry)}
              >
                <Pencil size={14} aria-hidden="true" />
                <span>Rename</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="vault-context-item vault-context-danger"
                onClick={() => {
                  setMenuEntryRelPath(null);
                  setPendingDelete({ entry });
                }}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>Delete</span>
              </button>
            </div>
          )}
        </div>

        {isFolder && isExpanded && entry.children.length > 0 && (
          <ul className="vault-tree-list" role="group">
            {entry.children.map((child) => renderEntry(child, depth + 1))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <div className="vault-sidebar">
      <div className="vault-search-box">
        <Search size={14} className="vault-search-icon" aria-hidden="true" />
        <input
          type="search"
          className="vault-search-input"
          aria-label="Search Vault"
          placeholder="Search Folders & Documents..."
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
        />
        {searchQuery.length > 0 && (
          <button
            type="button"
            className="dismiss-button"
            aria-label="Clear search"
            onClick={() => setSearchQuery("")}
          >
            <X size={13} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="vault-toolbar">
        <button
          type="button"
          className="vault-toolbar-button"
          onClick={() => handleStartCreateFolder(selectedFolderRelPath)}
        >
          <FolderPlus size={14} aria-hidden="true" />
          <span>New Folder</span>
        </button>
        <button
          type="button"
          className="vault-toolbar-button"
          onClick={() => setNewDocDialogTarget(selectedFolderRelPath)}
        >
          <FilePlus size={14} aria-hidden="true" />
          <span>New Document</span>
        </button>
        <button
          type="button"
          className="vault-toolbar-button"
          onClick={() => setNewNotebookDialogTarget(selectedFolderRelPath)}
        >
          <BookOpen size={14} aria-hidden="true" />
          <span>New Notebook</span>
        </button>
        <button
          type="button"
          className="vault-toolbar-button"
          onClick={() => triggerImportPdfAsNotebook(selectedFolderRelPath)}
        >
          <FileUp size={14} aria-hidden="true" />
          <span>Import PDF as Notebook</span>
        </button>
      </div>

      <input
        ref={pdfImportInputRef}
        type="file"
        accept=".pdf,application/pdf"
        aria-label="Import PDF as Notebook file"
        className="visually-hidden"
        onChange={(event) => void handleImportPdfFileChange(event)}
      />

      {creatingFolderParent !== null && (
        <form
          className="vault-new-folder-form"
          onSubmit={(event) => void handleCommitCreateFolder(event)}
        >
          <input
            type="text"
            className="vault-inline-input"
            aria-label="New Folder name"
            placeholder={
              creatingFolderParent ? `New Folder in ${creatingFolderParent}` : "New Folder name"
            }
            value={newFolderName}
            autoFocus
            onChange={(event) => setNewFolderName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setCreatingFolderParent(null);
              }
            }}
          />
          <button type="submit" className="vault-mini-button">
            Add
          </button>
        </form>
      )}

      <div
        className="vault-tree-container"
        data-testid="vault-root-dropzone"
        data-drop-target={dropTargetRelPath === "" ? "true" : undefined}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            setSelectedFolderRelPath("");
          }
        }}
        onDragOver={(event) => {
          event.preventDefault();
          if (dropTargetRelPath !== "") {
            setDropTargetRelPath("");
          }
        }}
        onDragLeave={() => {
          if (dropTargetRelPath === "") {
            setDropTargetRelPath(null);
          }
        }}
        onDrop={(event) => void handleDropOnFolder(event, "")}
      >
        {filteredTree.length === 0 ? (
          <p className="vault-empty-hint">
            {searchQuery.trim().length > 0
              ? "No matching Folders or Documents."
              : "This Vault is empty. Create a Folder, Canvas, or Notebook to begin."}
          </p>
        ) : (
          <ul className="vault-tree-list" role="tree" aria-label="Vault Folders and Documents">
            {filteredTree.map((entry) => renderEntry(entry, 0))}
          </ul>
        )}
      </div>

      <NewDocumentDialog
        open={newDocDialogTarget !== null}
        targetFolderRelPath={newDocDialogTarget ?? ""}
        vaultClient={vaultClient}
        onClose={() => setNewDocDialogTarget(null)}
        onRequestCreateNotebook={(target) => {
          setNewDocDialogTarget(null);
          setNewNotebookDialogTarget(target);
        }}
      />

      <CreateNotebookDialog
        open={newNotebookDialogTarget !== null}
        targetFolderRelPath={newNotebookDialogTarget ?? ""}
        vaultClient={vaultClient}
        onClose={() => setNewNotebookDialogTarget(null)}
      />

      {pendingDelete && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setPendingDelete(null);
            }
          }}
        >
          <div
            className="vault-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Delete confirmation"
          >
            <div className="settings-modal-header">
              <h2>Delete {pendingDelete.entry.kind === "folder" ? "Folder" : "Document"}</h2>
              <button
                type="button"
                className="icon-button"
                aria-label="Cancel delete"
                onClick={() => setPendingDelete(null)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="vault-dialog-body">
              <p className="settings-description">
                Permanently delete <strong>{pendingDelete.entry.name}</strong>?
                {pendingDelete.entry.kind === "folder"
                  ? " All nested Folders and Documents inside it will be removed from disk."
                  : " Its Document Bundle and internal Assets will be removed from disk."}
              </p>
              <div className="vault-form-buttons">
                <button
                  type="button"
                  className="vault-secondary-button"
                  onClick={() => setPendingDelete(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="vault-danger-button"
                  onClick={() => void handleConfirmDelete()}
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
