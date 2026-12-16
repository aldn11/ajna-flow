import type { MouseEvent } from "react";
import { AlertCircle, BookOpen, FileText, Map, X } from "lucide-react";
import { type DocumentTab, type TabKind, useTabsStore } from "../stores/tabsStore";

export interface TabBarProps {
  onCloseTab?: (tabId: string) => void;
}

function TabIcon({ kind }: { kind: TabKind }) {
  switch (kind) {
    case "canvas":
      return <Map size={14} aria-hidden="true" />;
    case "notebook":
      return <BookOpen size={14} aria-hidden="true" />;
    case "pinned-pdf":
      return <FileText size={14} aria-hidden="true" />;
  }
}

export function TabBar({ onCloseTab }: TabBarProps = {}) {
  const tabs = useTabsStore((state) => state.tabs);
  const activeTabId = useTabsStore((state) => state.activeTabId);
  const setActiveTab = useTabsStore((state) => state.setActiveTab);
  const closeTab = useTabsStore((state) => state.closeTab);

  const handleClose = (tabId: string) => {
    if (onCloseTab) {
      onCloseTab(tabId);
    } else {
      closeTab(tabId);
    }
  };

  const handleMouseDown = (event: MouseEvent<HTMLDivElement>, tabId: string) => {
    if (event.button === 1) {
      event.preventDefault();
      handleClose(tabId);
    }
  };

  if (tabs.length === 0) {
    return (
      <div className="tab-bar" role="tablist" aria-label="Open Documents">
        <span className="tab-bar-empty">Ajna-Flow</span>
      </div>
    );
  }

  return (
    <div className="tab-bar" role="tablist" aria-label="Open Documents">
      {tabs.map((tab: DocumentTab) => {
        const isActive = tab.id === activeTabId;
        return (
          <div
            key={tab.id}
            role="tab"
            tabIndex={isActive ? 0 : -1}
            aria-selected={isActive}
            className="tab-item"
            onClick={() => setActiveTab(tab.id)}
            onMouseDown={(event) => handleMouseDown(event, tab.id)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                setActiveTab(tab.id);
              }
            }}
          >
            <TabIcon kind={tab.kind} />
            <span className="tab-title">{tab.title}</span>
            {tab.kind === "pinned-pdf" && tab.parentCanvasTitle && (
              <span className="tab-parent-badge" title={`Pinned in ${tab.parentCanvasTitle}`}>
                {tab.parentCanvasTitle}
              </span>
            )}
            {tab.saveStatus === "saving" && (
              <span
                className="tab-saving-dot"
                aria-label="Saving changes"
                title="Saving changes..."
              />
            )}
            {tab.saveStatus === "error" && (
              <span
                className="tab-error-indicator"
                aria-label="Save failed"
                title={tab.saveError ?? "Failed to save Document"}
              >
                <AlertCircle size={14} aria-hidden="true" />
              </span>
            )}
            <button
              type="button"
              className="dismiss-button"
              aria-label={`Close ${tab.title}`}
              onClick={(event) => {
                event.stopPropagation();
                handleClose(tab.id);
              }}
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
