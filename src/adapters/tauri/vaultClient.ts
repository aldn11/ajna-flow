import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import {
  type AssetDescriptor,
  type CreateDocumentRequest,
  type DocumentKind,
  type DocumentPayload,
  type ImportAssetRequest,
  type PdfAnnotationOverlay,
  type VaultDocumentEntry,
  type VaultErrorCode,
  type VaultErrorPayload,
  type VaultFolderEntry,
  type VaultTreeEntry,
  bundleDirName,
  bundleExtensionForKind,
  createEmptyCanvasDocument,
  createEmptyNotebookDocument,
  createEmptyPdfAnnotationOverlay,
} from "../../domain";
import { isTauriRuntime } from "./settingsClient";

export interface VaultClient {
  openVault(path: string, createIfMissing?: boolean): Promise<string>;
  listTree(): Promise<VaultTreeEntry[]>;
  createFolder(parentRelPath: string, name: string): Promise<VaultTreeEntry>;
  createDocument(request: CreateDocumentRequest): Promise<VaultTreeEntry>;
  renameEntry(relPath: string, newName: string): Promise<VaultTreeEntry>;
  moveEntry(relPath: string, targetFolderRelPath: string): Promise<VaultTreeEntry>;
  deleteEntry(relPath: string): Promise<void>;
  loadDocument(bundleRelPath: string): Promise<DocumentPayload>;
  saveDocument(bundleRelPath: string, payload: DocumentPayload): Promise<void>;
  importAsset(bundleRelPath: string, request: ImportAssetRequest): Promise<AssetDescriptor>;
  resolveAssetPath(bundleRelPath: string, assetRelPath: string): Promise<string>;
  resolveAssetUrl(bundleRelPath: string, assetRelPath: string): Promise<string>;
  loadPdfAnnotations(bundleRelPath: string, assetId: string): Promise<PdfAnnotationOverlay>;
  savePdfAnnotations(
    bundleRelPath: string,
    assetId: string,
    overlay: PdfAnnotationOverlay,
  ): Promise<void>;
}

export class TauriVaultClient implements VaultClient {
  async openVault(path: string, createIfMissing = false): Promise<string> {
    return invoke<string>("vault_open", { path, createIfMissing });
  }

  async listTree(): Promise<VaultTreeEntry[]> {
    return invoke<VaultTreeEntry[]>("vault_list_tree");
  }

  async createFolder(parentRelPath: string, name: string): Promise<VaultTreeEntry> {
    return invoke<VaultTreeEntry>("vault_create_folder", { parentRelPath, name });
  }

  async createDocument(request: CreateDocumentRequest): Promise<VaultTreeEntry> {
    return invoke<VaultTreeEntry>("vault_create_document", { request });
  }

  async renameEntry(relPath: string, newName: string): Promise<VaultTreeEntry> {
    return invoke<VaultTreeEntry>("vault_rename_entry", { relPath, newName });
  }

  async moveEntry(relPath: string, targetFolderRelPath: string): Promise<VaultTreeEntry> {
    return invoke<VaultTreeEntry>("vault_move_entry", { relPath, targetFolderRelPath });
  }

  async deleteEntry(relPath: string): Promise<void> {
    await invoke("vault_delete_entry", { relPath });
  }

  async loadDocument(bundleRelPath: string): Promise<DocumentPayload> {
    return invoke<DocumentPayload>("vault_load_document", { bundleRelPath });
  }

  async saveDocument(bundleRelPath: string, payload: DocumentPayload): Promise<void> {
    await invoke("vault_save_document", { bundleRelPath, payload });
  }

  async importAsset(bundleRelPath: string, request: ImportAssetRequest): Promise<AssetDescriptor> {
    return invoke<AssetDescriptor>("vault_import_asset", { bundleRelPath, request });
  }

  async resolveAssetPath(bundleRelPath: string, assetRelPath: string): Promise<string> {
    return invoke<string>("vault_resolve_asset_path", { bundleRelPath, assetRelPath });
  }

  async resolveAssetUrl(bundleRelPath: string, assetRelPath: string): Promise<string> {
    const resolved = await this.resolveAssetPath(bundleRelPath, assetRelPath);
    return convertFileSrc(resolved);
  }

  async loadPdfAnnotations(bundleRelPath: string, assetId: string): Promise<PdfAnnotationOverlay> {
    return invoke<PdfAnnotationOverlay>("vault_load_pdf_annotations", { bundleRelPath, assetId });
  }

  async savePdfAnnotations(
    bundleRelPath: string,
    assetId: string,
    overlay: PdfAnnotationOverlay,
  ): Promise<void> {
    await invoke("vault_save_pdf_annotations", { bundleRelPath, assetId, overlay });
  }
}

interface StoredMemoryBundle {
  kind: DocumentKind;
  payload: DocumentPayload;
  assets: Map<string, { descriptor: AssetDescriptor; bytes: number[] }>;
  pdfAnnotations: Map<string, PdfAnnotationOverlay>;
}

function createVaultError(code: VaultErrorCode, message: string): VaultErrorPayload {
  return { code, message };
}

function validateRelPath(relPath: string): string[] {
  if (relPath === "") {
    return [];
  }
  if (relPath.includes("\0") || relPath.includes("\\") || relPath.startsWith("/")) {
    throw createVaultError("INVALID_PATH", `invalid vault path '${relPath}'`);
  }
  const segments = relPath.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") {
      throw createVaultError("INVALID_PATH", `invalid vault path '${relPath}'`);
    }
  }
  return segments;
}

const CANVAS_EXT = bundleExtensionForKind("canvas");
const NOTEBOOK_EXT = bundleExtensionForKind("notebook");

function validateEntryName(name: string): void {
  const trimmed = name.trim();
  if (
    trimmed.length === 0 ||
    trimmed !== name ||
    name === "." ||
    name === ".." ||
    name.startsWith(".") ||
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    name.endsWith(CANVAS_EXT) ||
    name.endsWith(NOTEBOOK_EXT)
  ) {
    throw createVaultError("INVALID_NAME", `invalid entry name '${name}'`);
  }
}

function joinRelPath(parent: string, child: string): string {
  return parent === "" ? child : `${parent}/${child}`;
}

function stripBundleExtension(
  fileName: string,
): { displayName: string; kind: DocumentKind } | null {
  if (fileName.endsWith(CANVAS_EXT) && fileName.length > CANVAS_EXT.length) {
    return { displayName: fileName.slice(0, -CANVAS_EXT.length), kind: "canvas" };
  }
  if (fileName.endsWith(NOTEBOOK_EXT) && fileName.length > NOTEBOOK_EXT.length) {
    return { displayName: fileName.slice(0, -NOTEBOOK_EXT.length), kind: "notebook" };
  }
  return null;
}

function sanitizeAssetName(originalName: string): string {
  const base = originalName.split(/[/\\]/).pop()?.trim() ?? originalName;
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+|\.+$/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 120) : "asset";
}

function sortTree(entries: VaultTreeEntry[]): VaultTreeEntry[] {
  return [...entries]
    .sort((a, b) => {
      const aFolder = a.kind === "folder" ? 0 : 1;
      const bFolder = b.kind === "folder" ? 0 : 1;
      if (aFolder !== bFolder) {
        return aFolder - bFolder;
      }
      const lowerCmp = a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      return lowerCmp !== 0 ? lowerCmp : a.name.localeCompare(b.name);
    })
    .map((entry) =>
      entry.kind === "folder" ? { ...entry, children: sortTree(entry.children) } : entry,
    );
}

export class InMemoryVaultClient implements VaultClient {
  private activePath: string | null;
  private readonly folders = new Set<string>();
  private readonly bundles = new Map<string, StoredMemoryBundle>();
  private idCounter = 0;

  constructor(initialVaultPath: string | null = "/memory-vault") {
    this.activePath = initialVaultPath;
  }

  getActiveVaultPath(): string | null {
    return this.activePath;
  }

  private ensureOpen(): void {
    if (this.activePath === null) {
      throw createVaultError("NO_ACTIVE_VAULT", "no active vault is currently open");
    }
  }

  private nextId(): string {
    this.idCounter += 1;
    const suffix = this.idCounter.toString(16).padStart(12, "0");
    return `019b8a1c-7e20-7000-8000-${suffix}`;
  }

  private ensureFolderExists(folderRelPath: string): void {
    validateRelPath(folderRelPath);
    if (folderRelPath === "") {
      return;
    }
    if (this.bundles.has(folderRelPath)) {
      throw createVaultError("NOT_A_FOLDER", `entry at '${folderRelPath}' is not a folder`);
    }
    if (!this.folders.has(folderRelPath)) {
      throw createVaultError("NOT_FOUND", `entry not found at '${folderRelPath}'`);
    }
  }

  private entryExists(relPath: string): boolean {
    return this.folders.has(relPath) || this.bundles.has(relPath);
  }

  private buildChildren(parentRel: string): VaultTreeEntry[] {
    const entries: VaultTreeEntry[] = [];
    const expectedDepth = parentRel === "" ? 1 : parentRel.split("/").length + 1;

    for (const folderPath of this.folders) {
      const segments = folderPath.split("/");
      if (segments.length !== expectedDepth) {
        continue;
      }
      if (parentRel !== "" && !folderPath.startsWith(`${parentRel}/`)) {
        continue;
      }
      const name = segments[segments.length - 1] ?? folderPath;
      const folder: VaultFolderEntry = {
        kind: "folder",
        name,
        relPath: folderPath,
        children: this.buildChildren(folderPath),
      };
      entries.push(folder);
    }

    for (const [bundlePath, bundle] of this.bundles.entries()) {
      const segments = bundlePath.split("/");
      if (segments.length !== expectedDepth) {
        continue;
      }
      if (parentRel !== "" && !bundlePath.startsWith(`${parentRel}/`)) {
        continue;
      }
      const fileName = segments[segments.length - 1] ?? bundlePath;
      const parsed = stripBundleExtension(fileName);
      const docEntry: VaultDocumentEntry = {
        kind: "document",
        id: bundle.payload.id,
        name: parsed?.displayName ?? fileName,
        relPath: bundlePath,
        documentKind: bundle.kind,
        createdAt: bundle.payload.createdAt,
        updatedAt: bundle.payload.updatedAt,
        ...(bundle.payload.kind === "notebook"
          ? { cover: structuredClone(bundle.payload.cover) }
          : {}),
      };
      entries.push(docEntry);
    }

    return sortTree(entries);
  }

  private relocatePrefix(oldPrefix: string, newPrefix: string): void {
    const oldSlash = `${oldPrefix}/`;
    const movedFolders = [...this.folders].filter(
      (path) => path === oldPrefix || path.startsWith(oldSlash),
    );
    for (const oldPath of movedFolders) {
      this.folders.delete(oldPath);
      const next =
        oldPath === oldPrefix ? newPrefix : `${newPrefix}/${oldPath.slice(oldSlash.length)}`;
      this.folders.add(next);
    }

    const movedBundles = [...this.bundles.entries()].filter(
      ([path]) => path === oldPrefix || path.startsWith(oldSlash),
    );
    for (const [oldPath, bundle] of movedBundles) {
      this.bundles.delete(oldPath);
      const next =
        oldPath === oldPrefix ? newPrefix : `${newPrefix}/${oldPath.slice(oldSlash.length)}`;
      this.bundles.set(next, bundle);
    }
  }

  async openVault(path: string): Promise<string> {
    const resolved = path.trim();
    this.activePath = resolved;
    return resolved;
  }

  async listTree(): Promise<VaultTreeEntry[]> {
    this.ensureOpen();
    return this.buildChildren("");
  }

  async createFolder(parentRelPath: string, name: string): Promise<VaultTreeEntry> {
    this.ensureOpen();
    validateEntryName(name);
    this.ensureFolderExists(parentRelPath);
    const relPath = joinRelPath(parentRelPath, name);
    if (this.entryExists(relPath)) {
      throw createVaultError("ALREADY_EXISTS", `entry already exists at '${relPath}'`);
    }
    this.folders.add(relPath);
    return { kind: "folder", name, relPath, children: [] };
  }

  async createDocument(request: CreateDocumentRequest): Promise<VaultTreeEntry> {
    this.ensureOpen();
    validateEntryName(request.name);
    this.ensureFolderExists(request.parentRelPath);
    const dirName = bundleDirName(request.name, request.kind);
    const relPath = joinRelPath(request.parentRelPath, dirName);
    if (this.entryExists(relPath)) {
      throw createVaultError("ALREADY_EXISTS", `entry already exists at '${relPath}'`);
    }

    const id = this.nextId();
    const now = new Date().toISOString();
    const payload: DocumentPayload =
      request.kind === "canvas"
        ? createEmptyCanvasDocument(id, request.name, now)
        : createEmptyNotebookDocument(
            id,
            request.name,
            now,
            request.cover,
            request.defaultTemplate,
          );

    this.bundles.set(relPath, {
      kind: request.kind,
      payload,
      assets: new Map(),
      pdfAnnotations: new Map(),
    });

    return {
      kind: "document",
      id,
      name: request.name,
      relPath,
      documentKind: request.kind,
      createdAt: now,
      updatedAt: now,
      ...(payload.kind === "notebook" ? { cover: structuredClone(payload.cover) } : {}),
    };
  }

  async renameEntry(relPath: string, newName: string): Promise<VaultTreeEntry> {
    this.ensureOpen();
    if (relPath === "") {
      throw createVaultError("INVALID_PATH", "cannot rename vault root");
    }
    const segments = validateRelPath(relPath);
    validateEntryName(newName);
    const parentRel = segments.slice(0, -1).join("/");

    const bundle = this.bundles.get(relPath);
    if (bundle) {
      const nextRel = joinRelPath(parentRel, bundleDirName(newName, bundle.kind));
      if (this.entryExists(nextRel)) {
        throw createVaultError("ALREADY_EXISTS", `entry already exists at '${nextRel}'`);
      }
      this.bundles.delete(relPath);
      bundle.payload = {
        ...bundle.payload,
        title: newName,
        updatedAt: new Date().toISOString(),
      };
      this.bundles.set(nextRel, bundle);
      return {
        kind: "document",
        id: bundle.payload.id,
        name: newName,
        relPath: nextRel,
        documentKind: bundle.kind,
        createdAt: bundle.payload.createdAt,
        updatedAt: bundle.payload.updatedAt,
        ...(bundle.payload.kind === "notebook"
          ? { cover: structuredClone(bundle.payload.cover) }
          : {}),
      };
    }

    if (this.folders.has(relPath)) {
      const nextRel = joinRelPath(parentRel, newName);
      if (this.entryExists(nextRel)) {
        throw createVaultError("ALREADY_EXISTS", `entry already exists at '${nextRel}'`);
      }
      this.relocatePrefix(relPath, nextRel);
      return {
        kind: "folder",
        name: newName,
        relPath: nextRel,
        children: this.buildChildren(nextRel),
      };
    }

    throw createVaultError("NOT_FOUND", `entry not found at '${relPath}'`);
  }

  async moveEntry(relPath: string, targetFolderRelPath: string): Promise<VaultTreeEntry> {
    this.ensureOpen();
    if (relPath === "") {
      throw createVaultError("INVALID_PATH", "cannot move vault root");
    }
    const segments = validateRelPath(relPath);
    if (!this.entryExists(relPath)) {
      throw createVaultError("NOT_FOUND", `entry not found at '${relPath}'`);
    }
    this.ensureFolderExists(targetFolderRelPath);

    if (targetFolderRelPath === relPath || targetFolderRelPath.startsWith(`${relPath}/`)) {
      throw createVaultError(
        "CANNOT_MOVE_INTO_SELF",
        `cannot move folder '${relPath}' into '${targetFolderRelPath}'`,
      );
    }

    const fileName = segments[segments.length - 1] ?? relPath;
    const nextRel = joinRelPath(targetFolderRelPath, fileName);
    if (this.entryExists(nextRel)) {
      throw createVaultError("ALREADY_EXISTS", `entry already exists at '${nextRel}'`);
    }

    const isBundle = this.bundles.has(relPath);
    this.relocatePrefix(relPath, nextRel);

    if (isBundle) {
      const bundle = this.bundles.get(nextRel);
      if (!bundle) {
        throw createVaultError("NOT_FOUND", `entry not found at '${nextRel}'`);
      }
      const parsed = stripBundleExtension(fileName);
      return {
        kind: "document",
        id: bundle.payload.id,
        name: parsed?.displayName ?? fileName,
        relPath: nextRel,
        documentKind: bundle.kind,
        createdAt: bundle.payload.createdAt,
        updatedAt: bundle.payload.updatedAt,
        ...(bundle.payload.kind === "notebook"
          ? { cover: structuredClone(bundle.payload.cover) }
          : {}),
      };
    }

    return {
      kind: "folder",
      name: fileName,
      relPath: nextRel,
      children: this.buildChildren(nextRel),
    };
  }

  async deleteEntry(relPath: string): Promise<void> {
    this.ensureOpen();
    if (relPath === "") {
      throw createVaultError("INVALID_PATH", "cannot delete vault root");
    }
    validateRelPath(relPath);
    if (!this.entryExists(relPath)) {
      throw createVaultError("NOT_FOUND", `entry not found at '${relPath}'`);
    }
    const prefix = `${relPath}/`;
    for (const folder of [...this.folders]) {
      if (folder === relPath || folder.startsWith(prefix)) {
        this.folders.delete(folder);
      }
    }
    for (const bundle of [...this.bundles.keys()]) {
      if (bundle === relPath || bundle.startsWith(prefix)) {
        this.bundles.delete(bundle);
      }
    }
  }

  async loadDocument(bundleRelPath: string): Promise<DocumentPayload> {
    this.ensureOpen();
    validateRelPath(bundleRelPath);
    const bundle = this.bundles.get(bundleRelPath);
    if (!bundle) {
      throw createVaultError("NOT_FOUND", `document bundle not found at '${bundleRelPath}'`);
    }
    return structuredClone(bundle.payload);
  }

  async saveDocument(bundleRelPath: string, payload: DocumentPayload): Promise<void> {
    this.ensureOpen();
    validateRelPath(bundleRelPath);
    const bundle = this.bundles.get(bundleRelPath);
    if (!bundle) {
      throw createVaultError("NOT_FOUND", `document bundle not found at '${bundleRelPath}'`);
    }
    if (payload.kind !== bundle.kind) {
      throw createVaultError("INVALID_DOCUMENT", "document kind does not match bundle extension");
    }
    bundle.payload = structuredClone(payload);
  }

  async importAsset(bundleRelPath: string, request: ImportAssetRequest): Promise<AssetDescriptor> {
    this.ensureOpen();
    validateRelPath(bundleRelPath);
    const bundle = this.bundles.get(bundleRelPath);
    if (!bundle) {
      throw createVaultError("NOT_FOUND", `document bundle not found at '${bundleRelPath}'`);
    }

    const bytes = request.source.kind === "bytes" ? [...request.source.data] : [];
    const id = this.nextId();
    const createdAt = new Date().toISOString();
    const sanitized = sanitizeAssetName(request.originalName);
    const relativePath = `assets/${id}-${sanitized}`;
    const descriptor: AssetDescriptor = {
      id,
      relativePath,
      mimeType: request.mimeType,
      originalName: request.originalName,
      byteSize: bytes.length,
      createdAt,
    };

    bundle.assets.set(relativePath, { descriptor, bytes });
    return { ...descriptor };
  }

  async resolveAssetPath(bundleRelPath: string, assetRelPath: string): Promise<string> {
    this.ensureOpen();
    validateRelPath(bundleRelPath);
    const segments = validateRelPath(assetRelPath);
    if (segments.length !== 2 || segments[0] !== "assets") {
      throw createVaultError("INVALID_PATH", `invalid asset path '${assetRelPath}'`);
    }
    const bundle = this.bundles.get(bundleRelPath);
    if (!bundle || !bundle.assets.has(assetRelPath)) {
      throw createVaultError("NOT_FOUND", `asset not found at '${bundleRelPath}/${assetRelPath}'`);
    }
    return `memory://${bundleRelPath}/${assetRelPath}`;
  }

  async resolveAssetUrl(bundleRelPath: string, assetRelPath: string): Promise<string> {
    const resolved = await this.resolveAssetPath(bundleRelPath, assetRelPath);
    return this.getAssetDataUrl(bundleRelPath, assetRelPath) ?? resolved;
  }

  getAssetDataUrl(bundleRelPath: string, assetRelPath: string): string | null {
    const bundle = this.bundles.get(bundleRelPath);
    const stored = bundle?.assets.get(assetRelPath);
    if (!stored) {
      return null;
    }
    let binary = "";
    const bytes = stored.bytes;
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i] ?? 0);
    }
    const base64 = typeof btoa === "function" ? btoa(binary) : "";
    return `data:${stored.descriptor.mimeType};base64,${base64}`;
  }

  async loadPdfAnnotations(bundleRelPath: string, assetId: string): Promise<PdfAnnotationOverlay> {
    this.ensureOpen();
    validateRelPath(bundleRelPath);
    const bundle = this.bundles.get(bundleRelPath);
    if (!bundle) {
      throw createVaultError("NOT_FOUND", `document bundle not found at '${bundleRelPath}'`);
    }
    const hasAsset = [...bundle.assets.values()].some((a) => a.descriptor.id === assetId);
    if (!hasAsset) {
      throw createVaultError("NOT_FOUND", `asset '${assetId}' not found`);
    }
    const existing = bundle.pdfAnnotations.get(assetId);
    return existing
      ? structuredClone(existing)
      : createEmptyPdfAnnotationOverlay(crypto.randomUUID(), assetId, new Date().toISOString());
  }

  async savePdfAnnotations(
    bundleRelPath: string,
    assetId: string,
    overlay: PdfAnnotationOverlay,
  ): Promise<void> {
    this.ensureOpen();
    validateRelPath(bundleRelPath);
    const bundle = this.bundles.get(bundleRelPath);
    if (!bundle) {
      throw createVaultError("NOT_FOUND", `document bundle not found at '${bundleRelPath}'`);
    }
    const hasAsset = [...bundle.assets.values()].some((a) => a.descriptor.id === assetId);
    if (!hasAsset) {
      throw createVaultError("NOT_FOUND", `asset '${assetId}' not found`);
    }
    bundle.pdfAnnotations.set(assetId, structuredClone(overlay));
  }
}

export function createDefaultVaultClient(): VaultClient {
  return isTauriRuntime() ? new TauriVaultClient() : new InMemoryVaultClient();
}
