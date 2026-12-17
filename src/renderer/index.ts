export { CanvasView, type CanvasViewProps } from "./canvas/CanvasView";
export { NotebookView, type NotebookViewProps } from "./notebook/NotebookView";
export { renderPaperTemplate, type RenderPaperTemplateOptions } from "./notebook/paperTemplates";
export {
  inspectPdfBytes,
  loadPdfDocument,
  setPdfLoaderOverride,
  type PdfDocumentHandle,
  type PdfLoaderFn,
  type PdfRenderTask,
  type PdfSource,
} from "./pdf/pdfEngine";
export { PdfPageRenderer, type PdfPageRendererProps } from "./pdf/PdfPageRenderer";
export { PinnedPdfView, type PinnedPdfViewProps } from "./pdf/PinnedPdfView";
export { asHtmlElement, isEditableTarget } from "./dom/isEditableTarget";
export {
  executeShortcutAction,
  useRegisterShortcutHandlers,
  useShortcutDispatcher,
  type DocumentShortcutHandlers,
  type UseShortcutDispatcherOptions,
} from "./input/useShortcutDispatcher";
export { InkSurface, type InkSurfaceProps } from "./ink/InkSurface";
export {
  clearPencilGrainCache,
  getPencilGrainCanvas,
  getPencilGrainPattern,
} from "./ink/pencilTexture";
export {
  LASER_FADE_MS,
  LASSO_HANDLE_RADIUS,
  drawCommittedStroke,
  drawHighlighterStroke,
  drawPenStroke,
  drawPencilStroke,
  renderCommittedLayer,
  renderEraserPreview,
  renderLaserTrails,
  renderLassoOverlay,
  type LaserTrail,
  type LaserTrailPoint,
  type SurfaceTone,
  type SurfaceViewport,
} from "./ink/strokeRenderer";
