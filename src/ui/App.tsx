import { useMemo } from "react";
import { type DialogClient, createDefaultDialogClient } from "../adapters/tauri/dialogClient";
import { type SettingsClient, createDefaultSettingsClient } from "../adapters/tauri/settingsClient";
import { type TabletClient, createDefaultTabletClient } from "../adapters/tauri/tabletClient";
import { type VaultClient, createDefaultVaultClient } from "../adapters/tauri/vaultClient";
import { AppShell } from "./shell/AppShell";

export interface AppProps {
  settingsClient?: SettingsClient;
  vaultClient?: VaultClient;
  dialogClient?: DialogClient;
  tabletClient?: TabletClient;
}

export function App({ settingsClient, vaultClient, dialogClient, tabletClient }: AppProps = {}) {
  const resolvedSettings = useMemo(
    () => settingsClient ?? createDefaultSettingsClient(),
    [settingsClient],
  );
  const resolvedVault = useMemo(() => vaultClient ?? createDefaultVaultClient(), [vaultClient]);
  const resolvedDialog = useMemo(() => dialogClient ?? createDefaultDialogClient(), [dialogClient]);
  const resolvedTablet = useMemo(() => tabletClient ?? createDefaultTabletClient(), [tabletClient]);

  return (
    <AppShell
      settingsClient={resolvedSettings}
      vaultClient={resolvedVault}
      dialogClient={resolvedDialog}
      tabletClient={resolvedTablet}
    />
  );
}
