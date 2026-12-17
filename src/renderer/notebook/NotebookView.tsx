import {
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ImagePlus, Minus, Plus, RotateCcw, Trash2, Type } from "lucide-react";
import { type VaultClient } from "../../adapters/tauri/vaultClient";
import {
  type ImagePageBlock,
  type InkToolConfig,
  MIN_PAGE_BLOCK_HEIGHT,
  MIN_PAGE_BLOCK_WIDTH,
  PAPER_COLOR_PALETTES,
  type Page,
  type PageBlock,
  type PageOrientation,
  type PageSize,
  type PaperColor,
  type PaperPattern,
  type PaperTemplate,
  type Stroke,
  type TextFontSizePreset,
  type TextPageBlock,
  clamp,
  createImagePageBlock,
  createTextPageBlock,
  getPageDimensions,
  nextBlockZIndex,
  plainTextToCardHtml,
  sanitizeCardHtml,
} from "../../domain";
import { useAssetUrl } from "../canvas/useAssetUrl";
import { isEditableTarget } from "../dom/isEditableTarget";
import { InkSurface } from "../ink/InkSurface";
import { renderPaperTemplate } from "./paperTemplates";

export interface NotebookViewProps {
  bundleRelPath: string;
  vaultClient: VaultClient;
  pages: readonly Page[];
  activePageId: string | null;
  toolConfig: InkToolConfig;
  onActivePageChange: (pageId: string) => void;
  onUpdatePageStrokes: (pageId: string, nextStrokes: Stroke[]) => void;
  onUpdatePageTemplate: (pageId: string, nextTemplate: PaperTemplate) => void;
  onAddPageBlock: (pageId: string, block: PageBlock) => void;
  onUpdatePageBlock: (
    pageId: string,
    blockId: string,
    updater: (block: PageBlock) => PageBlock,
  ) => void;
  onRemovePageBlock: (pageId: string, blockId: string) => void;
  onRequestSelectTool?: () => void;
  scrollToPageRequest?: { pageId: string; nonce: number } | null;
  renderPdfBackground?: (page: Page, width: number, height: number, zoom: number) => ReactNode;
}

const MIN_NOTEBOOK_ZOOM = 0.5;
const MAX_NOTEBOOK_ZOOM = 2.5;
const ZOOM_STEP = 0.15;

interface PaperTemplateCanvasProps {
  template: PaperTemplate;
  width: number;
  height: number;
  zoom: number;
}

function PaperTemplateCanvas({ template, width, height, zoom }: PaperTemplateCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const pixelW = Math.max(1, Math.round(width * zoom * dpr));
    const pixelH = Math.max(1, Math.round(height * zoom * dpr));
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    renderPaperTemplate(ctx, template, { width, height, scale: zoom * dpr });
  }, [template, width, height, zoom]);

  return (
    <canvas
      ref={canvasRef}
      className="notebook-page-template-canvas"
      style={{ width: `${width * zoom}px`, height: `${height * zoom}px` }}
      aria-hidden="true"
    />
  );
}

interface ImageBlockItemProps {
  block: ImagePageBlock;
  bundleRelPath: string;
  vaultClient: VaultClient;
  selected: boolean;
  interactive: boolean;
  onSelect: () => void;
  onDragStart: (event: ReactPointerEvent<HTMLElement>) => void;
  onResizeStart: (event: ReactPointerEvent<HTMLElement>) => void;
  onDelete: () => void;
}

function ImageBlockItem({
  block,
  bundleRelPath,
  vaultClient,
  selected,
  interactive,
  onSelect,
  onDragStart,
  onResizeStart,
  onDelete,
}: ImageBlockItemProps) {
  const { srcUrl, loadError, markLoadError } = useAssetUrl(
    vaultClient,
    bundleRelPath,
    block.assetRelPath,
  );

  return (
    <div
      className={`notebook-page-block notebook-image-block${selected ? " is-selected" : ""}`}
      data-block-id={block.id}
      style={{
        left: `${block.x}px`,
        top: `${block.y}px`,
        width: `${block.width}px`,
        height: `${block.height}px`,
        zIndex: block.zIndex,
      }}
      onPointerDown={(event) => {
        if (!interactive || (event.button ?? 0) !== 0) return;
        event.stopPropagation();
        onSelect();
        onDragStart(event);
      }}
    >
      {selected && interactive && (
        <div className="notebook-block-actions" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="card-delete-btn"
            aria-label="Delete image block"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
          >
            <Trash2 size={12} aria-hidden="true" />
          </button>
        </div>
      )}

      {loadError ? (
        <div className="notebook-image-fallback">{block.originalName}</div>
      ) : srcUrl ? (
        <img
          src={srcUrl}
          alt={block.originalName}
          className="notebook-image-content"
          draggable={false}
          onError={markLoadError}
        />
      ) : (
        <div className="notebook-image-fallback">Loading image...</div>
      )}

      {selected && interactive && (
        <div
          className="card-resize-handle card-resize-se"
          aria-label="Resize image block"
          onPointerDown={(event) => {
            event.stopPropagation();
            onResizeStart(event);
          }}
        />
      )}
    </div>
  );
}

interface TextBlockItemProps {
  block: TextPageBlock;
  selected: boolean;
  editing: boolean;
  interactive: boolean;
  textColor: string;
  onSelect: () => void;
  onStartEdit: () => void;
  onEndEdit: (nextHtml: string) => void;
  onChangeFontSize: (fontSize: TextFontSizePreset) => void;
  onDragStart: (event: ReactPointerEvent<HTMLElement>) => void;
  onResizeStart: (event: ReactPointerEvent<HTMLElement>) => void;
  onDelete: () => void;
}

function TextBlockItem({
  block,
  selected,
  editing,
  interactive,
  textColor,
  onSelect,
  onStartEdit,
  onEndEdit,
  onChangeFontSize,
  onDragStart,
  onResizeStart,
  onDelete,
}: TextBlockItemProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (!editing && el.innerHTML !== block.html) {
      el.innerHTML = block.html;
    }
  }, [block.html, editing]);

  useEffect(() => {
    if (!editing) return;
    const el = editorRef.current;
    if (!el) return;
    el.innerHTML = block.html;
    el.focus();
  }, [editing, block.html]);

  return (
    <div
      className={`notebook-page-block notebook-text-block${selected ? " is-selected" : ""}${editing ? " is-editing" : ""}`}
      data-block-id={block.id}
      data-font-size={block.fontSize}
      style={{
        left: `${block.x}px`,
        top: `${block.y}px`,
        width: `${block.width}px`,
        height: `${block.height}px`,
        zIndex: block.zIndex,
        color: textColor,
      }}
      onPointerDown={(event) => {
        if (!interactive || (event.button ?? 0) !== 0) return;
        event.stopPropagation();
        if (editing) return;
        onSelect();
        onDragStart(event);
      }}
      onDoubleClick={(event) => {
        if (!interactive) return;
        event.stopPropagation();
        onStartEdit();
      }}
    >
      {selected && interactive && (
        <div className="notebook-block-actions" onPointerDown={(e) => e.stopPropagation()}>
          {(["sm", "md", "lg"] as const).map((preset) => (
            <button
              key={preset}
              type="button"
              className="notebook-block-size-btn"
              aria-pressed={block.fontSize === preset}
              onClick={(e) => {
                e.stopPropagation();
                onChangeFontSize(preset);
              }}
            >
              {preset === "sm" ? "S" : preset === "md" ? "M" : "L"}
            </button>
          ))}
          <button
            type="button"
            className="card-delete-btn"
            aria-label="Delete text block"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
          >
            <Trash2 size={12} aria-hidden="true" />
          </button>
        </div>
      )}

      <div
        ref={editorRef}
        className="notebook-text-editor"
        contentEditable={editing}
        suppressContentEditableWarning
        role="textbox"
        aria-label="Page text block"
        aria-multiline="true"
        onBlur={() => {
          if (!editing) return;
          const raw = editorRef.current?.innerHTML ?? block.html;
          onEndEdit(sanitizeCardHtml(raw));
        }}
      />

      {selected && interactive && (
        <div
          className="card-resize-handle card-resize-se"
          aria-label="Resize text block"
          onPointerDown={(event) => {
            event.stopPropagation();
            onResizeStart(event);
          }}
        />
      )}
    </div>
  );
}

function readImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    if (typeof Image === "undefined" || typeof URL.createObjectURL !== "function") {
      resolve({ width: 320, height: 220 });
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const width = img.naturalWidth || 320;
      const height = img.naturalHeight || 220;
      URL.revokeObjectURL(url);
      resolve({ width, height });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ width: 320, height: 220 });
    };
    img.src = url;
  });
}

async function fileToBytes(file: File): Promise<number[]> {
  if (typeof file.arrayBuffer === "function") {
    const buf = await file.arrayBuffer();
    return Array.from(new Uint8Array(buf));
  }
  return [];
}

export function NotebookView({
  bundleRelPath,
  vaultClient,
  pages,
  activePageId,
  toolConfig,
  onActivePageChange,
  onUpdatePageStrokes,
  onUpdatePageTemplate,
  onAddPageBlock,
  onUpdatePageBlock,
  onRemovePageBlock,
  onRequestSelectTool,
  scrollToPageRequest,
  renderPdfBackground,
}: NotebookViewProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Map<string, HTMLElement>>(new Map());
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const pendingImagePageIdRef = useRef<string | null>(null);

  const [zoom, setZoom] = useState(1);
  const [selectedBlock, setSelectedBlock] = useState<{ pageId: string; blockId: string } | null>(
    null,
  );
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [blockPreview, setBlockPreview] = useState<{
    pageId: string;
    blockId: string;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [visiblePageIndices, setVisiblePageIndices] = useState<Set<number>>(
    () => new Set([0, 1, 2]),
  );

  const isSelectMode = toolConfig.tool === "select";
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const onActivePageChangeRef = useRef(onActivePageChange);
  onActivePageChangeRef.current = onActivePageChange;
  const pageIdsKey = useMemo(() => pages.map((p) => p.id).join("|"), [pages]);

  // Keep a bounded window in headless/test environments without IntersectionObserver
  useEffect(() => {
    if (typeof IntersectionObserver !== "undefined") {
      return;
    }
    const activeIdx = Math.max(0, activePageId ? pages.findIndex((p) => p.id === activePageId) : 0);
    const bounded = new Set<number>();
    for (
      let i = Math.max(0, activeIdx - 1);
      i <= Math.min(pages.length - 1, activeIdx + 1);
      i += 1
    ) {
      bounded.add(i);
    }
    setVisiblePageIndices(bounded);
  }, [pages, activePageId]);

  // Keep visible window updated via IntersectionObserver (recreated only when the page list changes)
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") {
      return;
    }
    const root = scrollContainerRef.current;
    if (!root) return;

    const intersecting = new Set<number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const idxAttr = entry.target.getAttribute("data-page-index");
          if (idxAttr === null) continue;
          const idx = Number.parseInt(idxAttr, 10);
          if (!Number.isInteger(idx)) continue;
          if (entry.isIntersecting) {
            intersecting.add(idx);
          } else {
            intersecting.delete(idx);
          }
        }
        if (intersecting.size > 0) {
          const currentPages = pagesRef.current;
          const sorted = [...intersecting].sort((a, b) => a - b);
          const firstVisible = sorted[0] ?? 0;
          // Hard cap mounted pages (at most 5 around the viewport) so a tall container or
          // rapid scroll on a 200+ page PDF can never mount hundreds of canvases at once.
          const MAX_MOUNTED_WINDOW = 5;
          const expanded = new Set<number>();
          const startIdx = Math.max(0, firstVisible - 1);
          const endIdx = Math.min(currentPages.length - 1, startIdx + MAX_MOUNTED_WINDOW - 1);
          for (let i = startIdx; i <= endIdx; i += 1) {
            expanded.add(i);
          }
          setVisiblePageIndices(expanded);
          const firstPage = currentPages[firstVisible];
          if (firstPage) {
            onActivePageChangeRef.current(firstPage.id);
          }
        }
      },
      { root, rootMargin: "200px 0px", threshold: 0.05 },
    );

    for (const el of pageRefs.current.values()) {
      observer.observe(el);
    }

    return () => observer.disconnect();
  }, [pageIdsKey]);

  // Jump to requested page from ThumbnailSidebar, replacing the mounted window so RAM stays bounded
  useEffect(() => {
    if (!scrollToPageRequest) return;
    const el = pageRefs.current.get(scrollToPageRequest.pageId);
    const idx = pages.findIndex((p) => p.id === scrollToPageRequest.pageId);
    if (idx >= 0) {
      const bounded = new Set<number>();
      bounded.add(idx);
      if (idx - 1 >= 0) bounded.add(idx - 1);
      if (idx + 1 < pages.length) bounded.add(idx + 1);
      setVisiblePageIndices(bounded);
    }
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [scrollToPageRequest, pages]);

  // Ctrl+Wheel zoom on the vertical scroll viewport
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const delta = event.deltaY < 0 ? 0.1 : -0.1;
      setZoom((prev) =>
        clamp(Number((prev + delta).toFixed(2)), MIN_NOTEBOOK_ZOOM, MAX_NOTEBOOK_ZOOM),
      );
    };

    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => container.removeEventListener("wheel", handleWheel);
  }, []);

  const targetPageId = useMemo(() => {
    if (activePageId && pages.some((p) => p.id === activePageId)) {
      return activePageId;
    }
    return pages[0]?.id ?? null;
  }, [activePageId, pages]);

  const handleInsertTextBlock = useCallback(
    (pageId: string, initialHtml = "") => {
      const page = pages.find((p) => p.id === pageId);
      if (!page) return;
      const block = createTextPageBlock({
        x: 72,
        y: 96 + (page.blocks.length % 5) * 24,
        html: initialHtml,
        zIndex: nextBlockZIndex(page.blocks),
      });
      onAddPageBlock(pageId, block);
      onRequestSelectTool?.();
      setSelectedBlock({ pageId, blockId: block.id });
      if (initialHtml.length === 0) {
        setEditingBlockId(block.id);
      }
    },
    [pages, onAddPageBlock, onRequestSelectTool],
  );

  const handleImportImageFile = useCallback(
    async (pageId: string, file: File) => {
      const page = pages.find((p) => p.id === pageId);
      if (!page || !bundleRelPath) return;
      const [bytes, dims] = await Promise.all([fileToBytes(file), readImageDimensions(file)]);
      const asset = await vaultClient.importAsset(bundleRelPath, {
        originalName: file.name || "pasted-image.png",
        mimeType: file.type || "image/png",
        source: { kind: "bytes", data: bytes },
      });
      const block = createImagePageBlock({
        x: 72,
        y: 96 + (page.blocks.length % 5) * 24,
        assetId: asset.id,
        assetRelPath: asset.relativePath,
        originalName: asset.originalName,
        naturalWidth: dims.width,
        naturalHeight: dims.height,
        zIndex: nextBlockZIndex(page.blocks),
      });
      onAddPageBlock(pageId, block);
      onRequestSelectTool?.();
      setSelectedBlock({ pageId, blockId: block.id });
    },
    [pages, bundleRelPath, vaultClient, onAddPageBlock, onRequestSelectTool],
  );

  // Ctrl+V paste of text or image onto active Notebook page
  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      if (isEditableTarget(event.target) || !targetPageId) {
        return;
      }
      const clipboard = event.clipboardData;
      if (!clipboard) return;

      const files = Array.from(clipboard.files ?? []);
      const imageFile = files.find((f) => f.type.startsWith("image/"));
      if (imageFile) {
        event.preventDefault();
        void handleImportImageFile(targetPageId, imageFile);
        return;
      }

      const text = clipboard.getData("text/plain").trim();
      if (text.length > 0) {
        event.preventDefault();
        handleInsertTextBlock(targetPageId, plainTextToCardHtml(text));
      }
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [targetPageId, handleImportImageFile, handleInsertTextBlock]);

  const handleImageFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    const pageId = pendingImagePageIdRef.current ?? targetPageId;
    event.target.value = "";
    if (file && pageId) {
      void handleImportImageFile(pageId, file);
    }
  };

  const startBlockDrag = useCallback(
    (pageId: string, block: PageBlock, event: ReactPointerEvent<HTMLElement>) => {
      const startX = event.clientX;
      const startY = event.clientY;
      const origX = block.x;
      const origY = block.y;
      let lastX = origX;
      let lastY = origY;

      const handleMove = (moveEvent: PointerEvent) => {
        const dx = (moveEvent.clientX - startX) / zoom;
        const dy = (moveEvent.clientY - startY) / zoom;
        lastX = Math.round(origX + dx);
        lastY = Math.round(origY + dy);
        setBlockPreview({
          pageId,
          blockId: block.id,
          x: lastX,
          y: lastY,
          width: block.width,
          height: block.height,
        });
      };

      const finish = () => {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        setBlockPreview(null);
        if (lastX !== origX || lastY !== origY) {
          onUpdatePageBlock(pageId, block.id, (current) => ({
            ...current,
            x: lastX,
            y: lastY,
          }));
        }
      };

      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    },
    [zoom, onUpdatePageBlock],
  );

  const startBlockResize = useCallback(
    (pageId: string, block: PageBlock, event: ReactPointerEvent<HTMLElement>) => {
      const startX = event.clientX;
      const startY = event.clientY;
      const origW = block.width;
      const origH = block.height;
      let lastW = origW;
      let lastH = origH;

      const handleMove = (moveEvent: PointerEvent) => {
        const dx = (moveEvent.clientX - startX) / zoom;
        const dy = (moveEvent.clientY - startY) / zoom;
        lastW = Math.max(MIN_PAGE_BLOCK_WIDTH, Math.round(origW + dx));
        lastH = Math.max(MIN_PAGE_BLOCK_HEIGHT, Math.round(origH + dy));
        setBlockPreview({
          pageId,
          blockId: block.id,
          x: block.x,
          y: block.y,
          width: lastW,
          height: lastH,
        });
      };

      const finish = () => {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        setBlockPreview(null);
        if (lastW !== origW || lastH !== origH) {
          onUpdatePageBlock(pageId, block.id, (current) => ({
            ...current,
            width: lastW,
            height: lastH,
          }));
        }
      };

      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    },
    [zoom, onUpdatePageBlock],
  );

  return (
    <div className="notebook-view">
      <div className="notebook-zoom-bar" role="toolbar" aria-label="Notebook Zoom Controls">
        <button
          type="button"
          className="icon-button"
          aria-label="Zoom out"
          onClick={() =>
            setZoom((prev) =>
              clamp(Number((prev - ZOOM_STEP).toFixed(2)), MIN_NOTEBOOK_ZOOM, MAX_NOTEBOOK_ZOOM),
            )
          }
        >
          <Minus size={14} aria-hidden="true" />
        </button>
        <span className="notebook-zoom-readout" data-testid="notebook-zoom-readout">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          className="icon-button"
          aria-label="Zoom in"
          onClick={() =>
            setZoom((prev) =>
              clamp(Number((prev + ZOOM_STEP).toFixed(2)), MIN_NOTEBOOK_ZOOM, MAX_NOTEBOOK_ZOOM),
            )
          }
        >
          <Plus size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Reset zoom"
          title="Reset to 100%"
          onClick={() => setZoom(1)}
        >
          <RotateCcw size={13} aria-hidden="true" />
        </button>
      </div>

      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        aria-label="Insert image onto Page"
        className="visually-hidden"
        onChange={handleImageFileChange}
      />

      <div
        ref={scrollContainerRef}
        className="notebook-scroll-container"
        data-testid="notebook-scroll-container"
        onPointerDown={() => {
          setSelectedBlock(null);
          setEditingBlockId(null);
        }}
      >
        <div className="notebook-pages-stack">
          {pages.map((page, index) => {
            const dims = getPageDimensions(page);
            const scaledW = Math.round(dims.width * zoom);
            const scaledH = Math.round(dims.height * zoom);
            const isMounted = visiblePageIndices.has(index) || pages.length <= 5;
            const template = page.background.kind === "template" ? page.background.template : null;
            const palette = template
              ? PAPER_COLOR_PALETTES[template.paperColor]
              : PAPER_COLOR_PALETTES.white;

            return (
              <section
                key={page.id}
                ref={(node) => {
                  if (node) {
                    pageRefs.current.set(page.id, node);
                  } else {
                    pageRefs.current.delete(page.id);
                  }
                }}
                className="notebook-page-wrapper"
                data-page-id={page.id}
                data-page-index={index}
                aria-label={`Page ${index + 1}`}
                onPointerDown={() => onActivePageChange(page.id)}
              >
                <div className="notebook-page-bar" style={{ width: `${scaledW}px` }}>
                  <span className="notebook-page-label">
                    Page {index + 1} / {pages.length}
                  </span>

                  <div className="notebook-page-controls">
                    {template && (
                      <>
                        <select
                          aria-label={`Page ${index + 1} Paper Pattern`}
                          className="notebook-inline-select"
                          value={template.pattern}
                          onChange={(e) =>
                            onUpdatePageTemplate(page.id, {
                              ...template,
                              pattern: e.target.value as PaperPattern,
                            })
                          }
                        >
                          <option value="blank">Blank</option>
                          <option value="lined">Lined</option>
                          <option value="grid">Grid</option>
                          <option value="dotted">Dotted</option>
                        </select>
                        <select
                          aria-label={`Page ${index + 1} Page Size`}
                          className="notebook-inline-select"
                          value={template.size}
                          onChange={(e) =>
                            onUpdatePageTemplate(page.id, {
                              ...template,
                              size: e.target.value as PageSize,
                            })
                          }
                        >
                          <option value="a4">A4</option>
                          <option value="letter">Letter</option>
                        </select>
                        <select
                          aria-label={`Page ${index + 1} Orientation`}
                          className="notebook-inline-select"
                          value={template.orientation}
                          onChange={(e) =>
                            onUpdatePageTemplate(page.id, {
                              ...template,
                              orientation: e.target.value as PageOrientation,
                            })
                          }
                        >
                          <option value="portrait">Portrait</option>
                          <option value="landscape">Landscape</option>
                        </select>
                        <select
                          aria-label={`Page ${index + 1} Paper Color`}
                          className="notebook-inline-select"
                          value={template.paperColor}
                          onChange={(e) =>
                            onUpdatePageTemplate(page.id, {
                              ...template,
                              paperColor: e.target.value as PaperColor,
                            })
                          }
                        >
                          <option value="white">White</option>
                          <option value="cream">Cream</option>
                          <option value="dark">Dark</option>
                        </select>
                      </>
                    )}

                    <button
                      type="button"
                      className="vault-mini-button"
                      aria-label={`Insert Text Box on Page ${index + 1}`}
                      title="Insert Text Box"
                      onClick={() => handleInsertTextBlock(page.id)}
                    >
                      <Type size={13} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="vault-mini-button"
                      aria-label={`Insert Image on Page ${index + 1}`}
                      title="Insert Image"
                      onClick={() => {
                        pendingImagePageIdRef.current = page.id;
                        imageInputRef.current?.click();
                      }}
                    >
                      <ImagePlus size={13} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div
                  className="notebook-page-surface"
                  data-paper-color={template ? template.paperColor : "white"}
                  data-paper-pattern={template ? template.pattern : "pdf"}
                  style={{
                    width: `${scaledW}px`,
                    height: `${scaledH}px`,
                    backgroundColor: palette.background,
                  }}
                >
                  {isMounted ? (
                    <>
                      {template ? (
                        <PaperTemplateCanvas
                          template={template}
                          width={dims.width}
                          height={dims.height}
                          zoom={zoom}
                        />
                      ) : renderPdfBackground ? (
                        renderPdfBackground(page, dims.width, dims.height, zoom)
                      ) : (
                        <div className="notebook-pdf-placeholder">
                          PDF Page{" "}
                          {page.background.kind === "pdf" ? page.background.pdfPageNumber : 1}
                        </div>
                      )}

                      {/* Blocks layer in logical page coordinates */}
                      <div
                        className="notebook-blocks-layer"
                        style={{
                          width: `${dims.width}px`,
                          height: `${dims.height}px`,
                          transform: `scale(${zoom})`,
                          transformOrigin: "0 0",
                          pointerEvents: isSelectMode ? "auto" : "none",
                        }}
                      >
                        {page.blocks.map((block) => {
                          const isSelected =
                            selectedBlock?.pageId === page.id && selectedBlock.blockId === block.id;
                          const displayBlock =
                            blockPreview &&
                            blockPreview.pageId === page.id &&
                            blockPreview.blockId === block.id
                              ? {
                                  ...block,
                                  x: blockPreview.x,
                                  y: blockPreview.y,
                                  width: blockPreview.width,
                                  height: blockPreview.height,
                                }
                              : block;
                          if (displayBlock.kind === "text") {
                            return (
                              <TextBlockItem
                                key={displayBlock.id}
                                block={displayBlock}
                                selected={isSelected}
                                editing={editingBlockId === block.id}
                                interactive={isSelectMode}
                                textColor={palette.textColor}
                                onSelect={() =>
                                  setSelectedBlock({ pageId: page.id, blockId: block.id })
                                }
                                onStartEdit={() => {
                                  setSelectedBlock({ pageId: page.id, blockId: block.id });
                                  setEditingBlockId(block.id);
                                }}
                                onEndEdit={(nextHtml) => {
                                  setEditingBlockId(null);
                                  if (nextHtml === displayBlock.html) return;
                                  onUpdatePageBlock(page.id, block.id, (curr) =>
                                    curr.kind === "text" ? { ...curr, html: nextHtml } : curr,
                                  );
                                }}
                                onChangeFontSize={(fontSize) =>
                                  onUpdatePageBlock(page.id, block.id, (curr) =>
                                    curr.kind === "text" ? { ...curr, fontSize } : curr,
                                  )
                                }
                                onDragStart={(e) => startBlockDrag(page.id, block, e)}
                                onResizeStart={(e) => startBlockResize(page.id, block, e)}
                                onDelete={() => {
                                  setSelectedBlock(null);
                                  setEditingBlockId(null);
                                  onRemovePageBlock(page.id, block.id);
                                }}
                              />
                            );
                          }
                          return (
                            <ImageBlockItem
                              key={displayBlock.id}
                              block={displayBlock}
                              bundleRelPath={bundleRelPath}
                              vaultClient={vaultClient}
                              selected={isSelected}
                              interactive={isSelectMode}
                              onSelect={() =>
                                setSelectedBlock({ pageId: page.id, blockId: block.id })
                              }
                              onDragStart={(e) => startBlockDrag(page.id, block, e)}
                              onResizeStart={(e) => startBlockResize(page.id, block, e)}
                              onDelete={() => {
                                setSelectedBlock(null);
                                onRemovePageBlock(page.id, block.id);
                              }}
                            />
                          );
                        })}
                      </div>

                      {/* Shared InkSurface layer */}
                      <div
                        className="notebook-ink-layer"
                        style={{ pointerEvents: isSelectMode ? "none" : "auto" }}
                      >
                        <InkSurface
                          strokes={page.strokes}
                          toolConfig={toolConfig}
                          viewport={{ x: 0, y: 0, zoom }}
                          surfaceTone={palette.surfaceTone}
                          width={scaledW}
                          height={scaledH}
                          onCommitStroke={(stroke) =>
                            onUpdatePageStrokes(page.id, [...page.strokes, stroke])
                          }
                          onCommitErase={(nextStrokes) => onUpdatePageStrokes(page.id, nextStrokes)}
                          onCommitLassoTransform={(nextStrokes) =>
                            onUpdatePageStrokes(page.id, nextStrokes)
                          }
                          onDeleteSelectedStrokes={(selectedIds) => {
                            const idSet = new Set(selectedIds);
                            onUpdatePageStrokes(
                              page.id,
                              page.strokes.filter((s) => !idSet.has(s.id)),
                            );
                          }}
                        />
                      </div>
                    </>
                  ) : (
                    <div className="notebook-page-placeholder" aria-hidden="true" />
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
