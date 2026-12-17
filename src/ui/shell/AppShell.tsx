import { type ReactNode, useCallback, useEffect, useMemo, useRef } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AlertCircle, PanelLeft, Settings, X } from "lucide-react";
import { type DialogClient, createDefaultDialogClient } from "../../adapters/tauri/dialogClient";
import { type SettingsClient, isTauriRuntime } from "../../adapters/tauri/settingsClient";
import { type TabletClient, createDefaultTabletClient } from "../../adapters/tauri/tabletClient";
import { type VaultClient, createDefaultVaultClient } from "../../adapters/tauri/vaultClient";
import { PinnedPdfView, useShortcutDispatcher } from "../../renderer";
import { CanvasDocumentHost } from "../canvas/CanvasDocumentHost";
import { InkDocumentHost } from "../ink/InkDocumentHost";
import { NotebookDocumentHost } from "../notebook/NotebookDocumentHost";
import { useInkToolStore } from "../stores/inkToolStore";
import { useSettingsStore } from "../stores/settingsStore";
import { useTabletStore } from "../stores/tabletStore";
import { useTabsStore } from "../stores/tabsStore";
import { useToastStore } from "../stores/toastStore";
import { useVaultStore } from "../stores/vaultStore";
import { VaultOnboarding } from "../vault/VaultOnboarding";
import { VaultSidebar } from "../vault/VaultSidebar";
import { AudioMiniPlayer } from "./AudioMiniPlayer";
import { DocumentErrorBoundary } from "./DocumentErrorBoundary";
import { SettingsModal } from "./SettingsModal";
import { SidebarFrame } from "./SidebarFrame";
import { TabBar } from "./TabBar";
import { ToastHost } from "./ToastHost";
import { useUiZoom } from "./useUiZoom";
import "./theme.css";

export interface AppShellProps {
  settingsClient: SettingsClient;
  vaultClient?: VaultClient;
  dialogClient?: DialogClient;
  tabletClient?: TabletClient;
  sidebarContent?: ReactNode;
  children?: ReactNode;
}

export function AppShell({
  settingsClient,
  vaultClient: providedVaultClient,
  dialogClient: providedDialogClient,
  tabletClient: providedTabletClient,
  sidebarContent,
  children,
}: AppShellProps) {
  const vaultClient = useMemo(
    () => providedVaultClient ?? createDefaultVaultClient(),
    [providedVaultClient],
  );
  const dialogClient = useMemo(
    () => providedDialogClient ?? createDefaultDialogClient(),
    [providedDialogClient],
  );
  const tabletClient = useMemo(
    () => providedTabletClient ?? createDefaultTabletClient(),
    [providedTabletClient],
  );

  const sidebarOpen = useTabsStore((state) => state.sidebarOpen);
  const toggleSidebar = useTabsStore((state) => state.toggleSidebar);
  const tabs = useTabsStore((state) => state.tabs);
  const activeTabId = useTabsStore((state) => state.activeTabId);
  const cycleTab = useTabsStore((state) => state.cycleTab);

  const hydrated = useSettingsStore((state) => state.hydrated);
  const activeTheme = useSettingsStore((state) => state.settings.theme);
  const activeVaultPathSetting = useSettingsStore((state) => state.settings.activeVaultPath);
  const inkPresetsSetting = useSettingsStore((state) => state.settings.inkPresets);
  const hydrateSettings = useSettingsStore((state) => state.hydrate);
  const refreshOmarchyTheme = useSettingsStore((state) => state.refreshOmarchyTheme);
  const syncInkPresets = useInkToolStore((state) => state.syncFromAppSettings);
  const modalOpen = useSettingsStore((state) => state.modalOpen);
  const openSettingsModal = useSettingsStore((state) => state.openModal);
  const detectTablets = useTabletStore((state) => state.detect);
  const pushToast = useToastStore((state) => state.pushToast);

  const vaultStatus = useVaultStore((state) => state.status);
  const initializeFromSettings = useVaultStore((state) => state.initializeFromSettings);
  const closeDocumentTab = useVaultStore((state) => state.closeDocumentTab);
  const flushAllPendingSaves = useVaultStore((state) => state.flushAllPendingSaves);
  const flushDocument = useVaultStore((state) => state.flushDocument);
  const saveErrorBanner = useVaultStore((state) => state.saveErrorBanner);
  const clearSaveErrorBanner = useVaultStore((state) => state.clearSaveErrorBanner);

  const handleCloseTab = useCallback(
    (tabId: string) => {
      void closeDocumentTab(tabId, vaultClient);
    },
    [closeDocumentTab, vaultClient],
  );

  useEffect(() => {
    void hydrateSettings(settingsClient).catch(() => {
      pushToast("warning", "Unable to load saved settings; using defaults.");
    });
  }, [hydrateSettings, settingsClient, pushToast]);

  // Live-sync Omarchy system theme whenever the window regains focus
  useEffect(() => {
    if (activeTheme !== "omarchy") {
      return;
    }
    const handleFocus = () => {
      void refreshOmarchyTheme(settingsClient);
    };
    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, [activeTheme, refreshOmarchyTheme, settingsClient]);

  useEffect(() => {
    void detectTablets(tabletClient);
  }, [detectTablets, tabletClient]);

  useShortcutDispatcher({ enabled: !modalOpen });
  useUiZoom();

  const inkPresetsHydratedRef = useRef(false);

  useEffect(() => {
    if (!hydrated || inkPresetsHydratedRef.current) {
      return;
    }
    inkPresetsHydratedRef.current = true;
    syncInkPresets(inkPresetsSetting);
  }, [hydrated, inkPresetsSetting, syncInkPresets]);

  useEffect(() => {
    if (!hydrated) {
      return;
    }
    void initializeFromSettings(activeVaultPathSetting, vaultClient);
  }, [hydrated, activeVaultPathSetting, initializeFromSettings, vaultClient]);

  useEffect(() => {
    const handleBeforeUnload = () => {
      void flushAllPendingSaves(vaultClient);
    };
    window.addEventListener("beforeunload", handleBeforeUnload);

    let disposed = false;
    let unlistenClose: (() => void) | undefined;

    if (isTauriRuntime()) {
      const appWindow = getCurrentWindow();
      void appWindow
        .onCloseRequested(async (event) => {
          const hasDirty = Object.values(useVaultStore.getState().openDocuments).some(
            (record) => record.dirty,
          );
          if (!hasDirty) {
            return;
          }
          event.preventDefault();
          const flushed = await flushAllPendingSaves(vaultClient);
          if (flushed) {
            await appWindow.destroy();
          }
        })
        .then((unlisten) => {
          if (disposed) {
            unlisten();
          } else {
            unlistenClose = unlisten;
          }
        });
    }

    return () => {
      disposed = true;
      window.removeEventListener("beforeunload", handleBeforeUnload);
      unlistenClose?.();
    };
  }, [flushAllPendingSaves, vaultClient]);

  useEffect(() => {
    if (modalOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey) {
        return;
      }

      const key = event.key.toLowerCase();

      if (key === "b" && !event.shiftKey) {
        event.preventDefault();
        toggleSidebar();
        return;
      }

      if (key === "w" && !event.shiftKey) {
        if (activeTabId) {
          event.preventDefault();
          handleCloseTab(activeTabId);
        }
        return;
      }

      if (event.key === "Tab") {
        event.preventDefault();
        cycleTab(event.shiftKey ? -1 : 1);
        return;
      }

      if (event.key === "," && !event.shiftKey) {
        event.preventDefault();
        openSettingsModal();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeTabId, cycleTab, handleCloseTab, modalOpen, openSettingsModal, toggleSidebar]);

  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;

  const resolvedSidebar =
    sidebarContent ?? (vaultStatus === "ready" ? <VaultSidebar vaultClient={vaultClient} /> : null);

  return (
    <div className="app-shell">
      <header className="app-header">
        <button
          type="button"
          className="icon-button"
          aria-label={sidebarOpen ? "Collapse Sidebar" : "Expand Sidebar"}
          aria-expanded={sidebarOpen}
          title="Toggle Sidebar (Ctrl+B)"
          onClick={toggleSidebar}
        >
          <PanelLeft size={16} aria-hidden="true" />
        </button>

        <TabBar onCloseTab={handleCloseTab} />

        <button
          type="button"
          className="icon-button"
          aria-label="Open Settings"
          title="Settings (Ctrl+,)"
          onClick={() => openSettingsModal()}
        >
          <Settings size={16} aria-hidden="true" />
        </button>
      </header>

      <div className="app-body">
        <SidebarFrame open={sidebarOpen}>{resolvedSidebar}</SidebarFrame>

        <main className="document-surface" aria-label="Active Document Surface">
          {saveErrorBanner && (
            <div className="save-error-banner" role="alert">
              <AlertCircle size={15} aria-hidden="true" />
              <span className="save-error-banner-text">
                Failed to save <strong>{saveErrorBanner.title}</strong>: {saveErrorBanner.message}
              </span>
              <button
                type="button"
                className="vault-mini-button"
                onClick={() => void flushDocument(saveErrorBanner.documentId, vaultClient)}
              >
                Retry
              </button>
              <button
                type="button"
                className="dismiss-button"
                aria-label="Dismiss save error"
                onClick={clearSaveErrorBanner}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          )}

          {children ??
            (vaultStatus === "needs-onboarding" && !activeTab ? (
              <VaultOnboarding
                vaultClient={vaultClient}
                settingsClient={settingsClient}
                dialogClient={dialogClient}
              />
            ) : activeTab ? (
              <DocumentErrorBoundary
                key={activeTab.id}
                documentTitle={activeTab.title}
                onCloseTab={() => handleCloseTab(activeTab.id)}
              >
                {activeTab.kind === "canvas" ? (
                  <CanvasDocumentHost
                    documentId={activeTab.id}
                    vaultClient={vaultClient}
                    settingsClient={settingsClient}
                  />
                ) : activeTab.kind === "notebook" ? (
                  <NotebookDocumentHost
                    documentId={activeTab.id}
                    vaultClient={vaultClient}
                    settingsClient={settingsClient}
                  />
                ) : activeTab.kind === "pinned-pdf" && activeTab.pinnedPdf ? (
                  <PinnedPdfView
                    tabId={activeTab.id}
                    bundleRelPath={activeTab.pinnedPdf.bundleRelPath}
                    assetId={activeTab.pinnedPdf.assetId}
                    assetRelPath={activeTab.pinnedPdf.assetRelPath}
                    {...(activeTab.pinnedPdf.pageCount !== undefined
                      ? { pageCountHint: activeTab.pinnedPdf.pageCount }
                      : {})}
                    vaultClient={vaultClient}
                    settingsClient={settingsClient}
                  />
                ) : (
                  <InkDocumentHost
                    documentId={activeTab.id}
                    vaultClient={vaultClient}
                    settingsClient={settingsClient}
                  />
                )}
              </DocumentErrorBoundary>
            ) : (
              <div className="surface-placeholder">
                <h2>Ajna-Flow</h2>
                <p>Open a Canvas or Notebook from your Vault to start writing and sketching.</p>
              </div>
            ))}
        </main>
      </div>

      <AudioMiniPlayer />

      <SettingsModal
        settingsClient={settingsClient}
        vaultClient={vaultClient}
        dialogClient={dialogClient}
        tabletClient={tabletClient}
      />
      <ToastHost />
    </div>
  );
}
