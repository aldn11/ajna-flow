import { type ReactNode, useEffect } from "react";
import { PanelLeft, Settings } from "lucide-react";
import { type SettingsClient } from "../../adapters/tauri/settingsClient";
import { useSettingsStore } from "../stores/settingsStore";
import { useTabsStore } from "../stores/tabsStore";
import { useToastStore } from "../stores/toastStore";
import { SettingsModal } from "./SettingsModal";
import { SidebarFrame } from "./SidebarFrame";
import { TabBar } from "./TabBar";
import { ToastHost } from "./ToastHost";
import "./theme.css";

export interface AppShellProps {
  settingsClient: SettingsClient;
  sidebarContent?: ReactNode;
  children?: ReactNode;
}

export function AppShell({ settingsClient, sidebarContent, children }: AppShellProps) {
  const sidebarOpen = useTabsStore((state) => state.sidebarOpen);
  const toggleSidebar = useTabsStore((state) => state.toggleSidebar);
  const tabs = useTabsStore((state) => state.tabs);
  const activeTabId = useTabsStore((state) => state.activeTabId);
  const closeTab = useTabsStore((state) => state.closeTab);
  const cycleTab = useTabsStore((state) => state.cycleTab);

  const hydrateSettings = useSettingsStore((state) => state.hydrate);
  const openSettingsModal = useSettingsStore((state) => state.openModal);
  const pushToast = useToastStore((state) => state.pushToast);

  useEffect(() => {
    void hydrateSettings(settingsClient).catch(() => {
      pushToast("warning", "Unable to load saved settings; using defaults.");
    });
  }, [hydrateSettings, settingsClient, pushToast]);

  useEffect(() => {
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
          closeTab(activeTabId);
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
  }, [activeTabId, closeTab, cycleTab, openSettingsModal, toggleSidebar]);

  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;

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

        <TabBar />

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
        <SidebarFrame open={sidebarOpen}>{sidebarContent}</SidebarFrame>

        <main className="document-surface" aria-label="Active Document Surface">
          {children ??
            (activeTab ? (
              <div className="surface-placeholder">
                <h2>{activeTab.title}</h2>
                <p>
                  Active {activeTab.kind === "pinned-pdf" ? "Pinned PDF" : activeTab.kind} surface
                  ready.
                </p>
              </div>
            ) : (
              <div className="surface-placeholder">
                <h2>Ajna-Flow</h2>
                <p>Open a Canvas or Notebook from your Vault to start writing and sketching.</p>
              </div>
            ))}
        </main>
      </div>

      <SettingsModal settingsClient={settingsClient} />
      <ToastHost />
    </div>
  );
}
