import { open } from "@tauri-apps/plugin-dialog";
import { isTauriRuntime } from "./settingsClient";

export interface PickFilesOptions {
  title?: string;
  multiple?: boolean;
  filters?: Array<{ name: string; extensions: string[] }>;
}

export interface DialogClient {
  pickDirectory(title?: string): Promise<string | null>;
  pickFiles?(options?: PickFilesOptions): Promise<string[]>;
}

export class TauriDialogClient implements DialogClient {
  async pickDirectory(title = "Select Vault Folder"): Promise<string | null> {
    const selected = await open({
      directory: true,
      multiple: false,
      title,
    });
    if (typeof selected === "string" && selected.length > 0) {
      return selected;
    }
    return null;
  }

  async pickFiles(options: PickFilesOptions = {}): Promise<string[]> {
    const selected = await open({
      directory: false,
      multiple: options.multiple ?? false,
      ...(options.title ? { title: options.title } : {}),
      ...(options.filters ? { filters: options.filters } : {}),
    });
    if (typeof selected === "string" && selected.length > 0) {
      return [selected];
    }
    if (Array.isArray(selected)) {
      return selected.filter((p): p is string => typeof p === "string" && p.length > 0);
    }
    return [];
  }
}

export class StubDialogClient implements DialogClient {
  private readonly nextPath: string | null;
  private readonly nextFiles: string[];

  constructor(nextPath: string | null = null, nextFiles: string[] = []) {
    this.nextPath = nextPath;
    this.nextFiles = nextFiles;
  }

  async pickDirectory(): Promise<string | null> {
    return this.nextPath;
  }

  async pickFiles(): Promise<string[]> {
    return [...this.nextFiles];
  }
}

export function createDefaultDialogClient(): DialogClient {
  return isTauriRuntime() ? new TauriDialogClient() : new StubDialogClient(null);
}
