import type { ReactNode } from "react";

export interface SidebarFrameProps {
  open: boolean;
  children?: ReactNode;
}

export function SidebarFrame({ open, children }: SidebarFrameProps) {
  if (!open) {
    return null;
  }

  return (
    <aside className="sidebar-frame" aria-label="Vault Explorer">
      <div className="sidebar-header">
        <span>Vault</span>
      </div>
      <div className="sidebar-content">
        {children ?? (
          <p className="settings-description">
            Select or create a Vault to browse Folders, Canvases, and Notebooks.
          </p>
        )}
      </div>
    </aside>
  );
}
