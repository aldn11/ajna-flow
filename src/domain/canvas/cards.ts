import { type EntityMetadata, generateUuidV7 } from "../common";

export type CardKind = "text" | "image" | "pdf" | "audio";

export type TextFontSizePreset = "sm" | "md" | "lg";

export type CardResizeCorner = "nw" | "ne" | "se" | "sw";

export interface BaseCard extends EntityMetadata {
  kind: CardKind;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
}

export interface TextCard extends BaseCard {
  kind: "text";
  html: string;
  fontSize: TextFontSizePreset;
}

export interface ImageCard extends BaseCard {
  kind: "image";
  assetId: string;
  assetRelPath: string;
  originalName: string;
  mimeType: string;
  byteSize?: number;
  assetCreatedAt?: string;
  naturalWidth: number;
  naturalHeight: number;
}

export interface PdfCard extends BaseCard {
  kind: "pdf";
  assetId: string;
  assetRelPath: string;
  originalName: string;
  byteSize?: number;
  assetCreatedAt?: string;
  pageCount?: number;
}

export interface AudioCard extends BaseCard {
  kind: "audio";
  assetId: string;
  assetRelPath: string;
  originalName: string;
  mimeType: string;
  byteSize?: number;
  assetCreatedAt?: string;
  durationSec?: number;
}

export type CanvasCard = TextCard | ImageCard | PdfCard | AudioCard;

export type FilePayloadKind = "image" | "pdf" | "audio" | "unsupported-audio" | "unsupported";
export type TextPayloadKind = "url" | "text";

export const MIN_CARD_WIDTH = 120;
export const MIN_CARD_HEIGHT = 64;
export const DEFAULT_TEXT_CARD_WIDTH = 300;
export const DEFAULT_TEXT_CARD_HEIGHT = 160;
export const DEFAULT_AUDIO_CARD_WIDTH = 340;
export const DEFAULT_AUDIO_CARD_HEIGHT = 96;
export const DEFAULT_PDF_CARD_WIDTH = 240;
export const DEFAULT_PDF_CARD_HEIGHT = 310;
export const MAX_INITIAL_IMAGE_WIDTH = 480;
export const MAX_INITIAL_IMAGE_HEIGHT = 360;

const SUPPORTED_IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg"]);
const SUPPORTED_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
]);

const SUPPORTED_AUDIO_EXTENSIONS = new Set(["mp3", "wav", "ogg", "m4a", "webm"]);
const SUPPORTED_AUDIO_MIMES = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/ogg",
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "audio/webm",
]);
const UNSUPPORTED_AUDIO_EXTENSIONS = new Set(["flac", "aac", "wma", "aiff", "aif", "opus", "alac"]);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isOptionalFiniteNumber(value: unknown): value is number | undefined {
  return value === undefined || isFiniteNumber(value);
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

function isTextFontSizePreset(value: unknown): value is TextFontSizePreset {
  return value === "sm" || value === "md" || value === "lg";
}

export function isCanvasCard(value: unknown): value is CanvasCard {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const item = value as Record<string, unknown>;
  if (
    typeof item["id"] !== "string" ||
    typeof item["createdAt"] !== "string" ||
    typeof item["updatedAt"] !== "string" ||
    !isFiniteNumber(item["x"]) ||
    !isFiniteNumber(item["y"]) ||
    !isFiniteNumber(item["width"]) ||
    !isFiniteNumber(item["height"]) ||
    !isFiniteNumber(item["zIndex"])
  ) {
    return false;
  }

  switch (item["kind"]) {
    case "text":
      return typeof item["html"] === "string" && isTextFontSizePreset(item["fontSize"]);
    case "image":
      return (
        typeof item["assetId"] === "string" &&
        typeof item["assetRelPath"] === "string" &&
        typeof item["originalName"] === "string" &&
        typeof item["mimeType"] === "string" &&
        isOptionalFiniteNumber(item["byteSize"]) &&
        isOptionalString(item["assetCreatedAt"]) &&
        isFiniteNumber(item["naturalWidth"]) &&
        isFiniteNumber(item["naturalHeight"])
      );
    case "pdf":
      return (
        typeof item["assetId"] === "string" &&
        typeof item["assetRelPath"] === "string" &&
        typeof item["originalName"] === "string" &&
        isOptionalFiniteNumber(item["byteSize"]) &&
        isOptionalString(item["assetCreatedAt"]) &&
        isOptionalFiniteNumber(item["pageCount"])
      );
    case "audio":
      return (
        typeof item["assetId"] === "string" &&
        typeof item["assetRelPath"] === "string" &&
        typeof item["originalName"] === "string" &&
        typeof item["mimeType"] === "string" &&
        isOptionalFiniteNumber(item["byteSize"]) &&
        isOptionalString(item["assetCreatedAt"]) &&
        isOptionalFiniteNumber(item["durationSec"])
      );
    default:
      return false;
  }
}

export function parseStoredCards(raw: readonly unknown[]): CanvasCard[] {
  const valid: CanvasCard[] = [];
  for (const item of raw) {
    if (isCanvasCard(item)) {
      valid.push(item);
    }
  }
  return valid;
}

export function getNextZIndex(cards: readonly CanvasCard[]): number {
  let max = 0;
  for (const card of cards) {
    if (card.zIndex > max) {
      max = card.zIndex;
    }
  }
  return max + 1;
}

export interface CreateTextCardParams {
  x: number;
  y: number;
  html?: string;
  fontSize?: TextFontSizePreset;
  width?: number;
  height?: number;
  zIndex?: number;
  id?: string;
  timestamp?: string;
}

export function createTextCard(params: CreateTextCardParams): TextCard {
  const now = params.timestamp ?? new Date().toISOString();
  return {
    id: params.id ?? generateUuidV7(),
    createdAt: now,
    updatedAt: now,
    kind: "text",
    x: params.x,
    y: params.y,
    width: Math.max(MIN_CARD_WIDTH, params.width ?? DEFAULT_TEXT_CARD_WIDTH),
    height: Math.max(MIN_CARD_HEIGHT, params.height ?? DEFAULT_TEXT_CARD_HEIGHT),
    zIndex: params.zIndex ?? 1,
    html: params.html ?? "<p></p>",
    fontSize: params.fontSize ?? "md",
  };
}

export interface CreateImageCardParams {
  x: number;
  y: number;
  assetId: string;
  assetRelPath: string;
  originalName: string;
  mimeType: string;
  byteSize?: number;
  assetCreatedAt?: string;
  naturalWidth: number;
  naturalHeight: number;
  zIndex?: number;
  id?: string;
  timestamp?: string;
}

export function computeInitialImageCardSize(
  naturalWidth: number,
  naturalHeight: number,
): { width: number; height: number } {
  const safeW = naturalWidth > 0 && Number.isFinite(naturalWidth) ? naturalWidth : 400;
  const safeH = naturalHeight > 0 && Number.isFinite(naturalHeight) ? naturalHeight : 300;
  const scale = Math.min(
    1,
    MAX_INITIAL_IMAGE_WIDTH / safeW,
    MAX_INITIAL_IMAGE_HEIGHT / safeH,
  );
  const width = Math.max(MIN_CARD_WIDTH, Math.round(safeW * scale));
  const height = Math.max(MIN_CARD_HEIGHT, Math.round(safeH * scale));
  return { width, height };
}

export function createImageCard(params: CreateImageCardParams): ImageCard {
  const now = params.timestamp ?? new Date().toISOString();
  const safeNatW = params.naturalWidth > 0 ? params.naturalWidth : 400;
  const safeNatH = params.naturalHeight > 0 ? params.naturalHeight : 300;
  const { width, height } = computeInitialImageCardSize(safeNatW, safeNatH);

  const card: ImageCard = {
    id: params.id ?? generateUuidV7(),
    createdAt: now,
    updatedAt: now,
    kind: "image",
    x: params.x,
    y: params.y,
    width,
    height,
    zIndex: params.zIndex ?? 1,
    assetId: params.assetId,
    assetRelPath: params.assetRelPath,
    originalName: params.originalName,
    mimeType: params.mimeType,
    naturalWidth: safeNatW,
    naturalHeight: safeNatH,
  };
  if (params.byteSize !== undefined && Number.isFinite(params.byteSize)) {
    card.byteSize = params.byteSize;
  }
  if (params.assetCreatedAt !== undefined) {
    card.assetCreatedAt = params.assetCreatedAt;
  }
  return card;
}

export interface CreateAudioCardParams {
  x: number;
  y: number;
  assetId: string;
  assetRelPath: string;
  originalName: string;
  mimeType: string;
  byteSize?: number;
  assetCreatedAt?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  zIndex?: number;
  id?: string;
  timestamp?: string;
}

export function createAudioCard(params: CreateAudioCardParams): AudioCard {
  const now = params.timestamp ?? new Date().toISOString();
  const card: AudioCard = {
    id: params.id ?? generateUuidV7(),
    createdAt: now,
    updatedAt: now,
    kind: "audio",
    x: params.x,
    y: params.y,
    width: Math.max(MIN_CARD_WIDTH, params.width ?? DEFAULT_AUDIO_CARD_WIDTH),
    height: Math.max(MIN_CARD_HEIGHT, params.height ?? DEFAULT_AUDIO_CARD_HEIGHT),
    zIndex: params.zIndex ?? 1,
    assetId: params.assetId,
    assetRelPath: params.assetRelPath,
    originalName: params.originalName,
    mimeType: params.mimeType,
  };
  if (params.byteSize !== undefined && Number.isFinite(params.byteSize)) {
    card.byteSize = params.byteSize;
  }
  if (params.assetCreatedAt !== undefined) {
    card.assetCreatedAt = params.assetCreatedAt;
  }
  if (params.durationSec !== undefined && Number.isFinite(params.durationSec)) {
    card.durationSec = params.durationSec;
  }
  return card;
}

export interface CreatePdfCardParams {
  x: number;
  y: number;
  assetId: string;
  assetRelPath: string;
  originalName: string;
  byteSize?: number;
  assetCreatedAt?: string;
  pageCount?: number;
  width?: number;
  height?: number;
  zIndex?: number;
  id?: string;
  timestamp?: string;
}

export function createPdfCard(params: CreatePdfCardParams): PdfCard {
  const now = params.timestamp ?? new Date().toISOString();
  const card: PdfCard = {
    id: params.id ?? generateUuidV7(),
    createdAt: now,
    updatedAt: now,
    kind: "pdf",
    x: params.x,
    y: params.y,
    width: Math.max(MIN_CARD_WIDTH, params.width ?? DEFAULT_PDF_CARD_WIDTH),
    height: Math.max(MIN_CARD_HEIGHT, params.height ?? DEFAULT_PDF_CARD_HEIGHT),
    zIndex: params.zIndex ?? 1,
    assetId: params.assetId,
    assetRelPath: params.assetRelPath,
    originalName: params.originalName,
  };
  if (params.byteSize !== undefined && Number.isFinite(params.byteSize)) {
    card.byteSize = params.byteSize;
  }
  if (params.assetCreatedAt !== undefined) {
    card.assetCreatedAt = params.assetCreatedAt;
  }
  if (params.pageCount !== undefined && Number.isFinite(params.pageCount)) {
    card.pageCount = Math.max(1, Math.floor(params.pageCount));
  }
  return card;
}

export function formatAudioDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return "0:00";
  }
  const totalSec = Math.floor(seconds);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function addCard(cards: readonly CanvasCard[], card: CanvasCard): CanvasCard[] {
  return [...cards, card];
}

export function updateCard(
  cards: readonly CanvasCard[],
  cardId: string,
  updater: (card: CanvasCard) => CanvasCard,
  timestamp: string = new Date().toISOString(),
): CanvasCard[] {
  let changed = false;
  const next = cards.map((card) => {
    if (card.id !== cardId) {
      return card;
    }
    changed = true;
    return {
      ...updater(card),
      updatedAt: timestamp,
    };
  });
  return changed ? next : [...cards];
}

export function deleteCards(
  cards: readonly CanvasCard[],
  cardIds: ReadonlySet<string>,
): CanvasCard[] {
  return cards.filter((card) => !cardIds.has(card.id));
}

export function bringCardToFront(
  cards: readonly CanvasCard[],
  cardId: string,
  timestamp: string = new Date().toISOString(),
): CanvasCard[] {
  const target = cards.find((c) => c.id === cardId);
  if (!target) {
    return [...cards];
  }
  const maxZ = cards.reduce((acc, c) => (c.zIndex > acc ? c.zIndex : acc), 0);
  if (target.zIndex === maxZ && cards.filter((c) => c.zIndex === maxZ).length === 1) {
    return [...cards];
  }
  return cards.map((c) => (c.id === cardId ? { ...c, zIndex: maxZ + 1, updatedAt: timestamp } : c));
}

export interface ResizeCardOptions {
  lockAspectRatio?: boolean;
  minWidth?: number;
  minHeight?: number;
}

export interface CardRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Computes the next `{ x, y, width, height }` for a card being resized from one of its four
 * corners, keeping the opposite corner anchored and optionally locking the aspect ratio.
 */
export function resizeCardFromCorner(
  initial: CardRect,
  corner: CardResizeCorner,
  deltaWorldX: number,
  deltaWorldY: number,
  options: ResizeCardOptions = {},
): CardRect {
  const minW = options.minWidth ?? MIN_CARD_WIDTH;
  const minH = options.minHeight ?? MIN_CARD_HEIGHT;
  const lockAspect = options.lockAspectRatio ?? false;

  const anchorX = corner === "nw" || corner === "sw" ? initial.x + initial.width : initial.x;
  const anchorY = corner === "nw" || corner === "ne" ? initial.y + initial.height : initial.y;

  const rawWidth =
    corner === "nw" || corner === "sw"
      ? initial.width - deltaWorldX
      : initial.width + deltaWorldX;
  const rawHeight =
    corner === "nw" || corner === "ne"
      ? initial.height - deltaWorldY
      : initial.height + deltaWorldY;

  let nextWidth = Math.max(minW, rawWidth);
  let nextHeight = Math.max(minH, rawHeight);

  if (lockAspect && initial.width > 0 && initial.height > 0) {
    const aspect = initial.width / initial.height;
    const widthRatio = Math.abs(rawWidth - initial.width) / initial.width;
    const heightRatio = Math.abs(rawHeight - initial.height) / initial.height;

    if (widthRatio >= heightRatio) {
      nextWidth = Math.max(minW, rawWidth);
      nextHeight = nextWidth / aspect;
      if (nextHeight < minH) {
        nextHeight = minH;
        nextWidth = nextHeight * aspect;
      }
    } else {
      nextHeight = Math.max(minH, rawHeight);
      nextWidth = nextHeight * aspect;
      if (nextWidth < minW) {
        nextWidth = minW;
        nextHeight = nextWidth / aspect;
      }
    }
  }

  const nextX = corner === "nw" || corner === "sw" ? anchorX - nextWidth : anchorX;
  const nextY = corner === "nw" || corner === "ne" ? anchorY - nextHeight : anchorY;

  return {
    x: nextX,
    y: nextY,
    width: nextWidth,
    height: nextHeight,
  };
}

function getFileExtension(name: string): string {
  const trimmed = name.trim();
  const dot = trimmed.lastIndexOf(".");
  if (dot <= 0 || dot === trimmed.length - 1) {
    return "";
  }
  return trimmed.slice(dot + 1).toLowerCase();
}

export function classifyFilePayload(name: string, mimeType: string): FilePayloadKind {
  const ext = getFileExtension(name);
  const mime = mimeType.trim().toLowerCase();

  if (SUPPORTED_IMAGE_EXTENSIONS.has(ext) || SUPPORTED_IMAGE_MIMES.has(mime)) {
    return "image";
  }
  if (ext === "pdf" || mime === "application/pdf") {
    return "pdf";
  }
  if (SUPPORTED_AUDIO_EXTENSIONS.has(ext) || SUPPORTED_AUDIO_MIMES.has(mime)) {
    return "audio";
  }
  if (UNSUPPORTED_AUDIO_EXTENSIONS.has(ext) || mime.startsWith("audio/")) {
    return "unsupported-audio";
  }
  return "unsupported";
}

const BARE_URL_PATTERN = /^https?:\/\/[^\s<>"]+$/i;

export function isBareUrl(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.includes("\n") || trimmed.includes("\r")) {
    return false;
  }
  return BARE_URL_PATTERN.test(trimmed);
}

export function classifyTextPayload(text: string): TextPayloadKind | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return isBareUrl(trimmed) ? "url" : "text";
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function plainTextToCardHtml(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return "<p></p>";
  }
  if (isBareUrl(trimmed)) {
    const escaped = escapeHtml(trimmed);
    return `<p><a href="${escaped}" target="_blank" rel="noopener noreferrer">${escaped}</a></p>`;
  }

  const lines = text.replace(/\r\n/g, "\n").split("\n");
  return lines.map((line) => `<p>${line.length > 0 ? escapeHtml(line) : "<br>"}</p>`).join("");
}

const ALLOWED_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "p",
  "div",
  "br",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "ul",
  "ol",
  "li",
  "a",
  "span",
]);

/**
 * Pure TypeScript sanitizer for light rich-text card HTML.
 * Strips script/style blocks, inline event handlers, and disallowed tags/attributes.
 */
export function sanitizeCardHtml(html: string): string {
  const withoutDangerousBlocks = html
    .replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");

  return withoutDangerousBlocks.replace(
    /<(\/?)([a-zA-Z0-9-]+)([^>]*)>/g,
    (_match, slash: string, rawTag: string, rawAttrs: string) => {
      const tag = rawTag.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) {
        return "";
      }
      if (slash === "/") {
        return tag === "br" ? "" : `</${tag}>`;
      }
      if (tag === "br") {
        return "<br>";
      }
      if (tag === "a") {
        const hrefMatch = /href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(rawAttrs);
        const rawHref = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? "").trim();
        if (/^https?:\/\//i.test(rawHref)) {
          const safeHref = rawHref.replace(/"/g, "&quot;");
          return `<a href="${safeHref}" target="_blank" rel="noopener noreferrer">`;
        }
        return "<a>";
      }
      return `<${tag}>`;
    },
  );
}
