import { useEffect, useRef, useState } from "react";
import { type PdfDocumentHandle } from "./pdfEngine";

export interface PdfPageRendererProps {
  pdfDocument: PdfDocumentHandle | null;
  pageNumber: number;
  width: number;
  height: number;
  zoom: number;
  className?: string;
}

/**
 * Lazy PDF.js page canvas renderer.
 * Renders the target PDF page at DPR-adjusted resolution while mounted,
 * cancels in-flight renders on zoom/page change, and clears the canvas backing store
 * on unmount so far-away pages release offscreen RAM cleanly.
 */
export function PdfPageRenderer({
  pdfDocument,
  pageNumber,
  width,
  height,
  zoom,
  className,
}: PdfPageRendererProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [renderError, setRenderError] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !pdfDocument) {
      return;
    }

    setRenderError(false);
    const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const task = pdfDocument.renderPageToCanvas(pageNumber, canvas, zoom * dpr);
    void task.promise.catch(() => {
      setRenderError(true);
    });

    return () => {
      task.cancel();
      // Release offscreen canvas memory when evicted from visible window
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [pdfDocument, pageNumber, zoom]);

  const displayW = Math.max(1, Math.round(width * zoom));
  const displayH = Math.max(1, Math.round(height * zoom));

  if (!pdfDocument || renderError) {
    return (
      <div
        className={className ?? "notebook-pdf-placeholder"}
        style={{ width: `${displayW}px`, height: `${displayH}px` }}
      >
        <span>PDF Page {pageNumber}</span>
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      className={className ?? "notebook-page-template-canvas"}
      style={{ width: `${displayW}px`, height: `${displayH}px` }}
      aria-label={`PDF Page ${pageNumber}`}
    />
  );
}
