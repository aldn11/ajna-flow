export {
  InMemorySettingsClient,
  TauriSettingsClient,
  createDefaultSettingsClient,
  isTauriRuntime,
  type SettingsClient,
} from "./tauri/settingsClient";

export {
  InMemoryVaultClient,
  TauriVaultClient,
  createDefaultVaultClient,
  type VaultClient,
} from "./tauri/vaultClient";

export {
  StubDialogClient,
  TauriDialogClient,
  createDefaultDialogClient,
  type DialogClient,
} from "./tauri/dialogClient";
