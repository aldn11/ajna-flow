import { open } from "@tauri-apps/plugin-dialog";
import { isTauriRuntime } from "./settingsClient";

export interface DialogClient {
  pickDirectory(title?: string): Promise<string | null>;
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
}

export class StubDialogClient implements DialogClient {
  private readonly nextPath: string | null;

  constructor(nextPath: string | null = null) {
    this.nextPath = nextPath;
  }

  async pickDirectory(): Promise<string | null> {
    return this.nextPath;
  }
}

export function createDefaultDialogClient(): DialogClient {
  return isTauriRuntime() ? new TauriDialogClient() : new StubDialogClient(null);
}
