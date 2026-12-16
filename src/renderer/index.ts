export { CanvasView, type CanvasViewProps } from "./canvas/CanvasView";
export { asHtmlElement, isEditableTarget } from "./dom/isEditableTarget";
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
