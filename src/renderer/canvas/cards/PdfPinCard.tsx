import { useEffect, useState } from "react";
import { ExternalLink, FileText } from "lucide-react";
import { type VaultClient } from "../../../adapters/tauri/vaultClient";
import { type PdfCard } from "../../../domain";
import { type PdfDocumentHandle, loadPdfDocument } from "../../pdf/pdfEngine";
import { PdfPageRenderer } from "../../pdf/PdfPageRenderer";
import { useAssetUrl } from "../useAssetUrl";
import { CardFrame, type CommonCardActionProps } from "./CardFrame";

export interface PdfPinCardViewProps extends CommonCardActionProps {
  card: PdfCard;
  bundleRelPath: string;
  vaultClient: VaultClient;
  onOpenPinnedPdf: (card: PdfCard) => void;
}

/**
 * Clickable Pinned PDF Card on an Infinite Canvas.
 * Reuses CardFrame + useAssetUrl, renders a real Page 1 PDF.js thumbnail,
 * and opens PinnedPdfView in an in-app tab on button click or double-click.
 */
export function PdfPinCardView({
  card,
  bundleRelPath,
  vaultClient,
  selected,
  interactive,
  anchoredStrokeCount = 0,
  onSelect,
  onDragStart,
  onResizeStart,
  onPortDragStart,
  onStartConnect,
  onDetachStrokes,
  onContextMenu,
  onDelete,
  onOpenPinnedPdf,
}: PdfPinCardViewProps) {
  const { srcUrl, loadError } = useAssetUrl(vaultClient, bundleRelPath, card.assetRelPath);
  const [pdfDoc, setPdfDoc] = useState<PdfDocumentHandle | null>(null);
  const [detectedPageCount, setDetectedPageCount] = useState<number | undefined>(card.pageCount);

  useEffect(() => {
    if (!srcUrl) {
      setPdfDoc(null);
      return;
    }
    let cancelled = false;
    let activeHandle: PdfDocumentHandle | null = null;

    void loadPdfDocument({ kind: "url", url: srcUrl })
      .then((handle) => {
        if (cancelled) {
          void handle.destroy();
          return;
        }
        activeHandle = handle;
        setPdfDoc(handle);
        if (handle.numPages > 0) {
          setDetectedPageCount(handle.numPages);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPdfDoc(null);
        }
      });

    return () => {
      cancelled = true;
      if (activeHandle) {
        void activeHandle.destroy();
      }
    };
  }, [srcUrl]);

  const pageCount = detectedPageCount ?? card.pageCount;
  const previewW = Math.max(120, Math.round(card.width - 16));
  const previewH = Math.max(100, Math.round(card.height - 64));

  return (
    <CardFrame
      card={card}
      className={`canvas-card canvas-pdf-card${selected ? " is-selected" : ""}`}
      selected={selected}
      interactive={interactive}
      anchoredStrokeCount={anchoredStrokeCount}
      onSelect={onSelect}
      onDragStart={onDragStart}
      onResizeStart={onResizeStart}
      onPortDragStart={onPortDragStart}
      onStartConnect={onStartConnect}
      onDetachStrokes={onDetachStrokes}
      onContextMenu={onContextMenu}
      onDelete={onDelete}
      onDoubleClick={(event) => {
        if (!interactive) return;
        event.stopPropagation();
        onOpenPinnedPdf(card);
      }}
    >
      <div className="pdf-card-body">
        <div className="pdf-card-thumb-area">
          {pdfDoc && !loadError ? (
            <PdfPageRenderer
              pdfDocument={pdfDoc}
              pageNumber={1}
              width={previewW}
              height={previewH}
              zoom={0.45}
              className="pdf-card-thumb-canvas"
            />
          ) : (
            <div className="pdf-card-thumb-fallback" aria-hidden="true">
              <FileText size={32} />
            </div>
          )}
        </div>

        <div className="pdf-card-footer">
          <div className="pdf-card-meta">
            <span className="pdf-card-name" title={card.originalName}>
              {card.originalName}
            </span>
            <span className="pdf-card-pages">
              {pageCount ? `${pageCount} ${pageCount === 1 ? "page" : "pages"}` : "PDF"}
            </span>
          </div>
          <button
            type="button"
            className="vault-mini-button pdf-card-open-btn"
            aria-label={`Open ${card.originalName}`}
            title="Open PDF in annotatable tab"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onOpenPinnedPdf(card);
            }}
          >
            <ExternalLink size={12} aria-hidden="true" />
            <span>Open</span>
          </button>
        </div>
      </div>
    </CardFrame>
  );
}
