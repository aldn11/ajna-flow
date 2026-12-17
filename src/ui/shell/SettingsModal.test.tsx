import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { InMemorySettingsClient } from "../../adapters/tauri/settingsClient";
import { InMemoryTabletClient } from "../../adapters/tauri/tabletClient";
import { useSettingsStore } from "../stores/settingsStore";
import { useTabletStore } from "../stores/tabletStore";
import { useTabsStore } from "../stores/tabsStore";
import { useToastStore } from "../stores/toastStore";
import { useVaultStore } from "../stores/vaultStore";
import { AppShell } from "./AppShell";

describe("SettingsModal and Theme persistence", () => {
  beforeEach(() => {
    useSettingsStore.getState().reset();
    useTabletStore.getState().reset();
    useTabsStore.getState().reset();
    useToastStore.getState().clearToasts();
    useVaultStore.getState().reset();
  });

  it("boots in Dark Mode by default, switches to Light Mode immediately, and persists across re-hydration", async () => {
    const user = userEvent.setup();
    const client = new InMemorySettingsClient();

    const { unmount } = render(<AppShell settingsClient={client} />);

    await waitFor(() => {
      expect(document.documentElement.dataset["theme"]).toBe("dark");
    });

    await user.click(screen.getByRole("button", { name: "Open Settings" }));
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();

    const lightButton = screen.getByRole("button", { name: "Light Mode" });
    await user.click(lightButton);

    expect(document.documentElement.dataset["theme"]).toBe("light");
    expect(lightButton).toHaveAttribute("aria-pressed", "true");

    const persisted = await client.loadSettings();
    expect(persisted.theme).toBe("light");

    // Simulate app restart by resetting store and remounting with same persisted client
    unmount();
    useSettingsStore.getState().reset();
    expect(document.documentElement.dataset["theme"]).toBe("dark");

    render(<AppShell settingsClient={client} />);
    await waitFor(() => {
      expect(document.documentElement.dataset["theme"]).toBe("light");
    });
  });

  it("rolls back theme state and DOM attribute when saving fails", async () => {
    const user = userEvent.setup();
    const baseClient = new InMemorySettingsClient();
    const failingClient = {
      loadSettings: () => baseClient.loadSettings(),
      saveSettings: async () => {
        throw new Error("disk full");
      },
    };

    render(<AppShell settingsClient={failingClient} />);

    await waitFor(() => {
      expect(useSettingsStore.getState().hydrated).toBe(true);
    });
    expect(document.documentElement.dataset["theme"]).toBe("dark");

    await user.click(screen.getByRole("button", { name: "Open Settings" }));
    await user.click(screen.getByRole("button", { name: "Light Mode" }));

    await waitFor(() => {
      expect(screen.getByText("Failed to save theme preference.")).toBeInTheDocument();
    });

    expect(document.documentElement.dataset["theme"]).toBe("dark");
    expect(useSettingsStore.getState().settings.theme).toBe("dark");
    expect(screen.getByRole("button", { name: "Dark Mode" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Light Mode" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("detects connected Tablet Profile on startup and supports Rescan Devices in Settings", async () => {
    const user = userEvent.setup();
    const settingsClient = new InMemorySettingsClient();
    const tabletClient = new InMemoryTabletClient([
      {
        deviceId: "056a:0374",
        name: "Wacom Intuos S",
        vendor: "Wacom",
        stylusName: "Wacom Pen 4K",
        stylusButtonCount: 2,
        padButtonCount: 4,
        supportsPressure: true,
        supportsTilt: false,
        detectedVia: "libwacom",
      },
    ]);

    render(<AppShell settingsClient={settingsClient} tabletClient={tabletClient} />);

    await waitFor(() => {
      expect(useTabletStore.getState().profiles).toHaveLength(1);
    });

    await user.click(screen.getByRole("button", { name: "Open Settings" }));
    await user.click(screen.getByRole("button", { name: "Shortcuts & Tablet" }));

    expect(screen.getByText(/Connected: Wacom Intuos S/)).toBeInTheDocument();
    expect(screen.getByText(/2 stylus buttons, 4 pad buttons/)).toBeInTheDocument();

    tabletClient.setProfiles([]);
    await user.click(screen.getByRole("button", { name: "Rescan Devices" }));

    await waitFor(() => {
      expect(screen.getByText("No drawing tablet detected")).toBeInTheDocument();
    });
  });

  it("supports Matrix, Sakura, and live Omarchy System themes in Settings", async () => {
    const user = userEvent.setup();
    const client = new InMemorySettingsClient(
      {},
      {
        name: "Vantablack",
        mode: "dark",
        background: "#000000",
        darkBackground: "#090909",
        lighterBackground: "#1a1a1a",
        foreground: "#ffffff",
        muted: "#7a7a7a",
        accent: "#8d8d8d",
        selection: "#1a1a1a",
        red: "#a4a4a4",
        yellow: "#cecece",
      },
    );

    render(<AppShell settingsClient={client} />);

    await waitFor(() => {
      expect(useSettingsStore.getState().hydrated).toBe(true);
    });

    await user.click(screen.getByRole("button", { name: "Open Settings" }));

    // Select Matrix theme
    await user.click(screen.getByRole("button", { name: "Matrix" }));
    expect(document.documentElement.dataset["theme"]).toBe("matrix");

    // Select Sakura theme
    await user.click(screen.getByRole("button", { name: "Sakura" }));
    expect(document.documentElement.dataset["theme"]).toBe("sakura");

    // Select Omarchy System theme -> applies dynamic CSS custom properties from Omarchy palette
    await user.click(screen.getByRole("button", { name: "Omarchy System" }));
    expect(document.documentElement.dataset["theme"]).toBe("omarchy");
    expect(document.documentElement.style.getPropertyValue("--bg-app")).toBe("#000000");
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe("#8d8d8d");
    expect(screen.getByText(/Live: Vantablack/)).toBeInTheDocument();

    // Switching back to a built-in theme clears inline Omarchy CSS overrides
    await user.click(screen.getByRole("button", { name: "Dark Mode" }));
    expect(document.documentElement.dataset["theme"]).toBe("dark");
    expect(document.documentElement.style.getPropertyValue("--bg-app")).toBe("");
  });
});
