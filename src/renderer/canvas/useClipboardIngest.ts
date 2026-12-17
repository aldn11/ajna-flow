import { type DragEvent as ReactDragEvent, useCallback, useEffect, useState } from "react";
import { type VaultClient } from "../../adapters/tauri/vaultClient";
import {
  type CanvasCard,
  DEFAULT_AUDIO_CARD_HEIGHT,
  DEFAULT_AUDIO_CARD_WIDTH,
  DEFAULT_PDF_CARD_HEIGHT,
  DEFAULT_PDF_CARD_WIDTH,
  DEFAULT_TEXT_CARD_HEIGHT,
  DEFAULT_TEXT_CARD_WIDTH,
  type Point2D,
  classifyFilePayload,
  classifyTextPayload,
  computeInitialImageCardSize,
  createAudioCard,
  createImageCard,
  createPdfCard,
  createTextCard,
  plainTextToCardHtml,
} from "../../domain";
import { useToastStore } from "../../ui/stores/toastStore";
import { isEditableTarget } from "../dom/isEditableTarget";
import { inspectPdfBytes, loadPdfDocument } from "../pdf/pdfEngine";

const MAX_IN_MEMORY_IPC_FILE_BYTES = 12 * 1024 * 1024; // 12 MiB guard for JSON byte-array IPC

function guessMimeFromName(name: string, kind: "image" | "audio" | "pdf"): string {
  const lower = name.toLowerCase();
  if (kind === "pdf") return "application/pdf";
  if (kind === "audio") {
    if (lower.endsWith(".wav")) return "audio/wav";
    if (lower.endsWith(".ogg")) return "audio/ogg";
    if (lower.endsWith(".m4a")) return "audio/mp4";
    if (lower.endsWith(".webm")) return "audio/webm";
    return "audio/mpeg";
  }
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return "image/png";
}

function measureImageUrlDimensions(url: string): Promise<{ width: number; height: number }> {
  if (typeof Image === "undefined") {
    return Promise.resolve({ width: 400, height: 300 });
  }
  return new Promise((resolve) => {
    const img = new Image();
    const timeout = setTimeout(() => resolve({ width: 400, height: 300 }), 800);
    img.onload = () => {
      clearTimeout(timeout);
      resolve({
        width: img.naturalWidth > 0 ? img.naturalWidth : 400,
        height: img.naturalHeight > 0 ? img.naturalHeight : 300,
      });
    };
    img.onerror = () => {
      clearTimeout(timeout);
      resolve({ width: 400, height: 300 });
    };
    img.src = url;
  });
}

export interface UseClipboardIngestOptions {
  enabled: boolean;
  bundleRelPath: string;
  vaultClient: VaultClient;
  getInsertionWorldPoint: (clientPos?: { clientX: number; clientY: number }) => Point2D;
  getNextZIndex: () => number;
  onCreateCard: (card: CanvasCard) => void;
}

async function readFileBytes(file: File): Promise<number[]> {
  if (typeof file.arrayBuffer === "function") {
    const buf = await file.arrayBuffer();
    return Array.from(new Uint8Array(buf));
  }
  return new Promise<number[]>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(Array.from(new Uint8Array(reader.result)));
      } else {
        resolve([]);
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file bytes"));
    reader.readAsArrayBuffer(file);
  });
}

async function measureImageDimensions(file: File): Promise<{ width: number; height: number }> {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return { width: 400, height: 300 };
  }
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    const timeout = setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
      resolve({ width: 400, height: 300 });
    }, 800);

    img.onload = () => {
      clearTimeout(timeout);
      const width = img.naturalWidth > 0 ? img.naturalWidth : 400;
      const height = img.naturalHeight > 0 ? img.naturalHeight : 300;
      URL.revokeObjectURL(objectUrl);
      resolve({ width, height });
    };
    img.onerror = () => {
      clearTimeout(timeout);
      URL.revokeObjectURL(objectUrl);
      resolve({ width: 400, height: 300 });
    };
    img.src = objectUrl;
  });
}

function defaultImageFileName(mimeType: string): string {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes("jpeg") || normalized.includes("jpg")) return "pasted-image.jpg";
  if (normalized.includes("webp")) return "pasted-image.webp";
  if (normalized.includes("gif")) return "pasted-image.gif";
  if (normalized.includes("svg")) return "pasted-image.svg";
  return "pasted-image.png";
}

export function useClipboardIngest({
  enabled,
  bundleRelPath,
  vaultClient,
  getInsertionWorldPoint,
  getNextZIndex,
  onCreateCard,
}: UseClipboardIngestOptions) {
  const [isDragOver, setIsDragOver] = useState(false);
  const pushToast = useToastStore((s) => s.pushToast);

  const ingestFile = useCallback(
    async (file: File, centerWorld: Point2D, zIndex: number): Promise<void> => {
      const originalName =
        file.name && file.name.trim().length > 0
          ? file.name
          : defaultImageFileName(file.type || "image/png");
      const kind = classifyFilePayload(originalName, file.type);

      if (file.size > MAX_IN_MEMORY_IPC_FILE_BYTES) {
        pushToast(
          "warning",
          `"${originalName}" is too large for clipboard/drop transfer. Use the Image, PDF, or Audio button at the bottom-left of the Canvas for zero-copy import.`,
        );
        return;
      }

      if (kind === "image") {
        try {
          const [bytes, dims] = await Promise.all([
            readFileBytes(file),
            measureImageDimensions(file),
          ]);
          const mimeType = file.type || "image/png";
          const descriptor = await vaultClient.importAsset(bundleRelPath, {
            originalName,
            mimeType,
            source: { kind: "bytes", data: bytes },
          });
          const { width, height } = computeInitialImageCardSize(dims.width, dims.height);
          const card = createImageCard({
            x: centerWorld.x - width / 2,
            y: centerWorld.y - height / 2,
            assetId: descriptor.id,
            assetRelPath: descriptor.relativePath,
            originalName: descriptor.originalName,
            mimeType: descriptor.mimeType,
            byteSize: descriptor.byteSize,
            assetCreatedAt: descriptor.createdAt,
            naturalWidth: dims.width,
            naturalHeight: dims.height,
            zIndex,
          });
          onCreateCard(card);
        } catch {
          pushToast("error", `Failed to import image "${originalName}".`);
        }
        return;
      }

      if (kind === "unsupported-audio") {
        pushToast(
          "warning",
          `Unsupported audio format "${originalName}". Supported formats: .mp3, .wav, .ogg, .m4a, .webm.`,
        );
        return;
      }

      if (kind === "audio") {
        try {
          const bytes = await readFileBytes(file);
          const mimeType = file.type || "audio/mpeg";
          const descriptor = await vaultClient.importAsset(bundleRelPath, {
            originalName,
            mimeType,
            source: { kind: "bytes", data: bytes },
          });
          const card = createAudioCard({
            x: centerWorld.x - DEFAULT_AUDIO_CARD_WIDTH / 2,
            y: centerWorld.y - DEFAULT_AUDIO_CARD_HEIGHT / 2,
            assetId: descriptor.id,
            assetRelPath: descriptor.relativePath,
            originalName: descriptor.originalName,
            mimeType: descriptor.mimeType,
            byteSize: descriptor.byteSize,
            assetCreatedAt: descriptor.createdAt,
            zIndex,
          });
          onCreateCard(card);
        } catch {
          pushToast("error", `Failed to import audio "${originalName}".`);
        }
        return;
      }

      if (kind === "pdf") {
        try {
          const bytes = await readFileBytes(file);
          const [descriptor, pageSpecs] = await Promise.all([
            vaultClient.importAsset(bundleRelPath, {
              originalName,
              mimeType: "application/pdf",
              source: { kind: "bytes", data: bytes },
            }),
            inspectPdfBytes(new Uint8Array(bytes)),
          ]);
          const card = createPdfCard({
            x: centerWorld.x - DEFAULT_PDF_CARD_WIDTH / 2,
            y: centerWorld.y - DEFAULT_PDF_CARD_HEIGHT / 2,
            assetId: descriptor.id,
            assetRelPath: descriptor.relativePath,
            originalName: descriptor.originalName,
            byteSize: descriptor.byteSize,
            assetCreatedAt: descriptor.createdAt,
            pageCount: pageSpecs.length,
            zIndex,
          });
          onCreateCard(card);
        } catch {
          pushToast("error", `Failed to import PDF "${originalName}".`);
        }
        return;
      }

      pushToast("warning", `Unsupported file type: "${originalName}".`);
    },
    [bundleRelPath, onCreateCard, pushToast, vaultClient],
  );

  /**
   * Zero-copy OS file import via Rust `AssetImportSource::FilePath`.
   * Avoids allocating huge JS byte arrays over JSON IPC (preventing WebKitGTK OOM crashes
   * on large audio and PDF files).
   */
  const ingestFilePath = useCallback(
    async (sourcePath: string, centerWorld: Point2D, zIndex: number): Promise<void> => {
      const originalName = sourcePath.split(/[/\\]/).pop()?.trim() || "asset";
      const kind = classifyFilePayload(originalName, "");

      if (kind === "unsupported-audio") {
        pushToast(
          "warning",
          `Unsupported audio format "${originalName}". Supported formats: .mp3, .wav, .ogg, .m4a, .webm.`,
        );
        return;
      }

      if (kind === "image") {
        try {
          const descriptor = await vaultClient.importAsset(bundleRelPath, {
            originalName,
            mimeType: guessMimeFromName(originalName, "image"),
            source: { kind: "filePath", sourcePath },
          });
          const url = await vaultClient.resolveAssetUrl(bundleRelPath, descriptor.relativePath);
          const dims = await measureImageUrlDimensions(url);
          const { width, height } = computeInitialImageCardSize(dims.width, dims.height);
          const card = createImageCard({
            x: centerWorld.x - width / 2,
            y: centerWorld.y - height / 2,
            assetId: descriptor.id,
            assetRelPath: descriptor.relativePath,
            originalName: descriptor.originalName,
            mimeType: descriptor.mimeType,
            byteSize: descriptor.byteSize,
            assetCreatedAt: descriptor.createdAt,
            naturalWidth: dims.width,
            naturalHeight: dims.height,
            zIndex,
          });
          onCreateCard(card);
        } catch {
          pushToast("error", `Failed to import image "${originalName}".`);
        }
        return;
      }

      if (kind === "audio") {
        try {
          const descriptor = await vaultClient.importAsset(bundleRelPath, {
            originalName,
            mimeType: guessMimeFromName(originalName, "audio"),
            source: { kind: "filePath", sourcePath },
          });
          const card = createAudioCard({
            x: centerWorld.x - DEFAULT_AUDIO_CARD_WIDTH / 2,
            y: centerWorld.y - DEFAULT_AUDIO_CARD_HEIGHT / 2,
            assetId: descriptor.id,
            assetRelPath: descriptor.relativePath,
            originalName: descriptor.originalName,
            mimeType: descriptor.mimeType,
            byteSize: descriptor.byteSize,
            assetCreatedAt: descriptor.createdAt,
            zIndex,
          });
          onCreateCard(card);
        } catch {
          pushToast("error", `Failed to import audio "${originalName}".`);
        }
        return;
      }

      if (kind === "pdf") {
        try {
          const descriptor = await vaultClient.importAsset(bundleRelPath, {
            originalName,
            mimeType: "application/pdf",
            source: { kind: "filePath", sourcePath },
          });
          let pageCount: number | undefined;
          try {
            const url = await vaultClient.resolveAssetUrl(bundleRelPath, descriptor.relativePath);
            const handle = await loadPdfDocument({ kind: "url", url });
            try {
              pageCount = handle.numPages;
            } finally {
              await handle.destroy();
            }
          } catch {
            // Fallback: pageCount will be detected when opened
          }
          const card = createPdfCard({
            x: centerWorld.x - DEFAULT_PDF_CARD_WIDTH / 2,
            y: centerWorld.y - DEFAULT_PDF_CARD_HEIGHT / 2,
            assetId: descriptor.id,
            assetRelPath: descriptor.relativePath,
            originalName: descriptor.originalName,
            byteSize: descriptor.byteSize,
            assetCreatedAt: descriptor.createdAt,
            ...(pageCount !== undefined ? { pageCount } : {}),
            zIndex,
          });
          onCreateCard(card);
        } catch {
          pushToast("error", `Failed to import PDF "${originalName}".`);
        }
        return;
      }

      pushToast("warning", `Unsupported file type: "${originalName}".`);
    },
    [bundleRelPath, onCreateCard, pushToast, vaultClient],
  );

  const ingestText = useCallback(
    (text: string, centerWorld: Point2D) => {
      const kind = classifyTextPayload(text);
      if (!kind) return;
      const html = plainTextToCardHtml(text);
      const card = createTextCard({
        x: centerWorld.x - DEFAULT_TEXT_CARD_WIDTH / 2,
        y: centerWorld.y - DEFAULT_TEXT_CARD_HEIGHT / 2,
        html,
        zIndex: getNextZIndex(),
      });
      onCreateCard(card);
    },
    [getNextZIndex, onCreateCard],
  );

  // Global Ctrl+V paste listener when Canvas is active and not editing text.
  useEffect(() => {
    if (!enabled) return;

    const handlePaste = (event: ClipboardEvent) => {
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) {
        return;
      }

      const data = event.clipboardData;
      if (!data) return;

      const files: File[] = [];
      if (data.files && data.files.length > 0) {
        for (let i = 0; i < data.files.length; i += 1) {
          const f = data.files[i];
          if (f) files.push(f);
        }
      } else if (data.items && data.items.length > 0) {
        for (let i = 0; i < data.items.length; i += 1) {
          const item = data.items[i];
          if (item && item.kind === "file") {
            const f = item.getAsFile();
            if (f) files.push(f);
          }
        }
      }

      if (files.length > 0) {
        event.preventDefault();
        const anchor = getInsertionWorldPoint();
        const baseZ = getNextZIndex();
        files.forEach((file, idx) => {
          void ingestFile(file, { x: anchor.x + idx * 28, y: anchor.y + idx * 28 }, baseZ + idx);
        });
        return;
      }

      const plainText = data.getData("text/plain");
      if (plainText && plainText.trim().length > 0) {
        event.preventDefault();
        ingestText(plainText, getInsertionWorldPoint());
      }
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [enabled, getInsertionWorldPoint, getNextZIndex, ingestFile, ingestText]);

  const handleDragOver = useCallback((event: ReactDragEvent<HTMLElement>) => {
    const types = event.dataTransfer?.types;
    if (
      types &&
      (Array.from(types).includes("Files") || Array.from(types).includes("text/plain"))
    ) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setIsDragOver(true);
    }
  }, []);

  const handleDragLeave = useCallback((event: ReactDragEvent<HTMLElement>) => {
    if (event.currentTarget === event.target) {
      setIsDragOver(false);
    }
  }, []);

  const handleDrop = useCallback(
    (event: ReactDragEvent<HTMLElement>) => {
      event.preventDefault();
      setIsDragOver(false);

      const dt = event.dataTransfer;
      if (!dt) return;

      const dropWorld = getInsertionWorldPoint({
        clientX: event.clientX,
        clientY: event.clientY,
      });

      if (dt.files && dt.files.length > 0) {
        const baseZ = getNextZIndex();
        for (let i = 0; i < dt.files.length; i += 1) {
          const file = dt.files[i];
          if (file) {
            void ingestFile(file, { x: dropWorld.x + i * 28, y: dropWorld.y + i * 28 }, baseZ + i);
          }
        }
        return;
      }

      const droppedText = dt.getData("text/plain");
      if (droppedText && droppedText.trim().length > 0) {
        ingestText(droppedText, dropWorld);
      }
    },
    [getInsertionWorldPoint, getNextZIndex, ingestFile, ingestText],
  );

  return {
    isDragOver,
    ingestFile,
    ingestFilePath,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  };
}
