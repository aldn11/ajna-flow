import {
  PAPER_COLOR_PALETTES,
  type PaperTemplate,
  getTemplateDimensions,
} from "../../domain";

export interface RenderPaperTemplateOptions {
  /** Logical page width in CSS px (defaults to template width). */
  width?: number;
  /** Logical page height in CSS px (defaults to template height). */
  height?: number;
  /** Device pixel ratio or scale factor for crisp lines. */
  scale?: number;
}

const LINED_STEP_PX = 32;
const LINED_TOP_MARGIN_PX = 76;
const LINED_LEFT_MARGIN_PX = 72;
const GRID_STEP_PX = 28;
const DOTTED_STEP_PX = 28;
const DOT_RADIUS_PX = 1.35;

/**
 * Renders a Paper Template (blank, lined, grid, dotted) onto a Canvas 2D context
 * using paper colors completely independent of the app's Dark/Light UI theme.
 */
export function renderPaperTemplate(
  ctx: CanvasRenderingContext2D,
  template: PaperTemplate,
  options: RenderPaperTemplateOptions = {},
): void {
  const dims = getTemplateDimensions(template);
  const width = options.width ?? dims.width;
  const height = options.height ?? dims.height;
  const scale = Math.max(0.1, options.scale ?? 1);
  const palette = PAPER_COLOR_PALETTES[template.paperColor];

  ctx.save();
  ctx.scale(scale, scale);

  // Paper base fill
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);

  if (template.pattern === "lined") {
    ctx.strokeStyle = palette.lineColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = LINED_TOP_MARGIN_PX; y < height - 24; y += LINED_STEP_PX) {
      const crispY = Math.floor(y) + 0.5;
      ctx.moveTo(0, crispY);
      ctx.lineTo(width, crispY);
    }
    ctx.stroke();

    // Subtle vertical left margin rule
    ctx.strokeStyle = palette.marginLineColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const crispX = Math.floor(LINED_LEFT_MARGIN_PX) + 0.5;
    ctx.moveTo(crispX, 0);
    ctx.lineTo(crispX, height);
    ctx.stroke();
  } else if (template.pattern === "grid") {
    ctx.strokeStyle = palette.lineColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = GRID_STEP_PX; x < width; x += GRID_STEP_PX) {
      const crispX = Math.floor(x) + 0.5;
      ctx.moveTo(crispX, 0);
      ctx.lineTo(crispX, height);
    }
    for (let y = GRID_STEP_PX; y < height; y += GRID_STEP_PX) {
      const crispY = Math.floor(y) + 0.5;
      ctx.moveTo(0, crispY);
      ctx.lineTo(width, crispY);
    }
    ctx.stroke();
  } else if (template.pattern === "dotted") {
    ctx.fillStyle = palette.dotColor;
    for (let y = DOTTED_STEP_PX; y < height; y += DOTTED_STEP_PX) {
      for (let x = DOTTED_STEP_PX; x < width; x += DOTTED_STEP_PX) {
        ctx.beginPath();
        ctx.arc(x, y, DOT_RADIUS_PX, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  ctx.restore();
}
