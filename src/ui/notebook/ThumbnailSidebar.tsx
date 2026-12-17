import { type DragEvent, useState } from "react";
import { Copy, FileText, PanelRightClose, PanelRightOpen, Plus, Trash2 } from "lucide-react";
import {
  PAPER_COLOR_PALETTES,
  type Page,
  type PageOrientation,
  type PageSize,
  type PaperColor,
  type PaperPattern,
  type PaperTemplate,
  getPageDimensions,
} from "../../domain";

export interface ThumbnailSidebarProps {
  open: boolean;
  pages: readonly Page[];
  activePageId: string | null;
  defaultTemplate: PaperTemplate;
  onToggleOpen: () => void;
  onSelectPage: (pageId: string) => void;
  onAddPage: (template: PaperTemplate) => void;
  onDuplicatePage: (pageId: string) => void;
  onDeletePage: (pageId: string) => void;
  onReorderPage: (fromIndex: number, toIndex: number) => void;
}

const PATTERNS: readonly { id: PaperPattern; label: string }[] = [
  { id: "blank", label: "Blank" },
  { id: "lined", label: "Lined" },
  { id: "grid", label: "Grid" },
  { id: "dotted", label: "Dotted" },
];

const SIZES: readonly { id: PageSize; label: string }[] = [
  { id: "a4", label: "A4" },
  { id: "letter", label: "Letter" },
];

const ORIENTATIONS: readonly { id: PageOrientation; label: string }[] = [
  { id: "portrait", label: "Portrait" },
  { id: "landscape", label: "Landscape" },
];

const COLORS: readonly { id: PaperColor; label: string }[] = [
  { id: "white", label: "White" },
  { id: "cream", label: "Cream" },
  { id: "dark", label: "Dark" },
];

const DRAG_INDEX_MIME = "application/x-ajna-page-index";

export function ThumbnailSidebar({
  open,
  pages,
  activePageId,
  defaultTemplate,
  onToggleOpen,
  onSelectPage,
  onAddPage,
  onDuplicatePage,
  onDeletePage,
  onReorderPage,
}: ThumbnailSidebarProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [draftTemplate, setDraftTemplate] = useState<PaperTemplate>(() => ({ ...defaultTemplate }));
  const [dragFromIndex, setDragFromIndex] = useState<number | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);

  if (!open) {
    return (
      <div className="notebook-thumb-rail-collapsed">
        <button
          type="button"
          className="icon-button"
          aria-label="Expand Page Thumbnails"
          title="Show Page Thumbnails"
          onClick={onToggleOpen}
        >
          <PanelRightOpen size={16} aria-hidden="true" />
        </button>
      </div>
    );
  }

  const handleDragStart = (event: DragEvent, index: number) => {
    setDragFromIndex(index);
    event.dataTransfer.setData(DRAG_INDEX_MIME, String(index));
    event.dataTransfer.setData("text/plain", String(index));
    event.dataTransfer.effectAllowed = "move";
  };

  const handleDrop = (event: DragEvent, toIndex: number) => {
    event.preventDefault();
    const raw =
      event.dataTransfer.getData(DRAG_INDEX_MIME) || event.dataTransfer.getData("text/plain");
    const parsed = raw !== "" ? Number.parseInt(raw, 10) : dragFromIndex;
    setDragFromIndex(null);
    setDropTargetIndex(null);
    if (parsed !== null && Number.isInteger(parsed) && parsed !== toIndex) {
      onReorderPage(parsed, toIndex);
    }
  };

  return (
    <aside className="notebook-thumb-sidebar" aria-label="Page Thumbnails">
      <div className="notebook-thumb-header">
        <span className="notebook-thumb-title">Pages ({pages.length})</span>
        <div className="notebook-thumb-header-actions">
          <button
            type="button"
            className="vault-mini-button"
            aria-label="Add Page"
            title="Add new Page"
            onClick={() => {
              setDraftTemplate({ ...defaultTemplate });
              setPickerOpen((prev) => !prev);
            }}
          >
            <Plus size={13} aria-hidden="true" />
            <span>Page</span>
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Collapse Page Thumbnails"
            title="Hide Page Thumbnails"
            onClick={onToggleOpen}
          >
            <PanelRightClose size={15} aria-hidden="true" />
          </button>
        </div>
      </div>

      {pickerOpen && (
        <div className="notebook-add-page-picker" role="region" aria-label="New Page Template">
          <div className="notebook-picker-row">
            <label htmlFor="thumb-pattern-select">Pattern</label>
            <select
              id="thumb-pattern-select"
              value={draftTemplate.pattern}
              onChange={(e) =>
                setDraftTemplate((prev) => ({
                  ...prev,
                  pattern: e.target.value as PaperPattern,
                }))
              }
            >
              {PATTERNS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <div className="notebook-picker-row">
            <label htmlFor="thumb-size-select">Size</label>
            <select
              id="thumb-size-select"
              value={draftTemplate.size}
              onChange={(e) =>
                setDraftTemplate((prev) => ({
                  ...prev,
                  size: e.target.value as PageSize,
                }))
              }
            >
              {SIZES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <div className="notebook-picker-row">
            <label htmlFor="thumb-orientation-select">Orient.</label>
            <select
              id="thumb-orientation-select"
              value={draftTemplate.orientation}
              onChange={(e) =>
                setDraftTemplate((prev) => ({
                  ...prev,
                  orientation: e.target.value as PageOrientation,
                }))
              }
            >
              {ORIENTATIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="notebook-picker-row">
            <label htmlFor="thumb-color-select">Paper</label>
            <select
              id="thumb-color-select"
              value={draftTemplate.paperColor}
              onChange={(e) =>
                setDraftTemplate((prev) => ({
                  ...prev,
                  paperColor: e.target.value as PaperColor,
                }))
              }
            >
              {COLORS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div className="notebook-picker-actions">
            <button
              type="button"
              className="vault-secondary-button"
              onClick={() => setPickerOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="vault-primary-button"
              onClick={() => {
                onAddPage(draftTemplate);
                setPickerOpen(false);
              }}
            >
              Insert Page
            </button>
          </div>
        </div>
      )}

      <ul className="notebook-thumb-list" role="list">
        {pages.map((page, index) => {
          const isActive = page.id === activePageId;
          const dims = getPageDimensions(page);
          const isLandscape = dims.width > dims.height;
          const isPdf = page.background.kind === "pdf";
          const palette =
            page.background.kind === "template"
              ? PAPER_COLOR_PALETTES[page.background.template.paperColor]
              : PAPER_COLOR_PALETTES.white;

          return (
            <li
              key={page.id}
              className="notebook-thumb-item"
              data-active={isActive ? "true" : undefined}
              data-drop-target={dropTargetIndex === index ? "true" : undefined}
              draggable
              onDragStart={(event) => handleDragStart(event, index)}
              onDragOver={(event) => {
                event.preventDefault();
                if (dropTargetIndex !== index) {
                  setDropTargetIndex(index);
                }
              }}
              onDragLeave={() => {
                if (dropTargetIndex === index) {
                  setDropTargetIndex(null);
                }
              }}
              onDrop={(event) => handleDrop(event, index)}
              onDragEnd={() => {
                setDragFromIndex(null);
                setDropTargetIndex(null);
              }}
            >
              <button
                type="button"
                className="notebook-thumb-preview-btn"
                aria-label={`Jump to Page ${index + 1}`}
                aria-current={isActive ? "page" : undefined}
                onClick={() => onSelectPage(page.id)}
              >
                <span
                  className="notebook-thumb-preview"
                  data-landscape={isLandscape ? "true" : undefined}
                  data-pattern={
                    page.background.kind === "template" ? page.background.template.pattern : "pdf"
                  }
                  style={{
                    backgroundColor: palette.background,
                    color: palette.textColor,
                  }}
                >
                  {isPdf ? (
                    <span className="notebook-thumb-pdf-badge">
                      <FileText size={14} aria-hidden="true" />
                      <span>
                        PDF {page.background.kind === "pdf" ? page.background.pdfPageNumber : ""}
                      </span>
                    </span>
                  ) : (
                    <span className="notebook-thumb-pattern-label">
                      {page.background.kind === "template" ? page.background.template.pattern : ""}
                    </span>
                  )}
                </span>
              </button>

              <div className="notebook-thumb-footer">
                <span className="notebook-thumb-number">Page {index + 1}</span>
                <div className="notebook-thumb-actions">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Duplicate Page ${index + 1}`}
                    title="Duplicate Page"
                    onClick={() => onDuplicatePage(page.id)}
                  >
                    <Copy size={12} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Delete Page ${index + 1}`}
                    title={pages.length <= 1 ? "Cannot delete the last Page" : "Delete Page"}
                    disabled={pages.length <= 1}
                    onClick={() => onDeletePage(page.id)}
                  >
                    <Trash2 size={12} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
