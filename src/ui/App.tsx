import { useMemo } from "react";
import { type SettingsClient, createDefaultSettingsClient } from "../adapters/tauri/settingsClient";
import { AppShell } from "./shell/AppShell";

export interface AppProps {
  settingsClient?: SettingsClient;
}

export function App({ settingsClient }: AppProps = {}) {
  const client = useMemo(() => settingsClient ?? createDefaultSettingsClient(), [settingsClient]);

  return <AppShell settingsClient={client} />;
}
