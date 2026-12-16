import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { InMemorySettingsClient } from "../../adapters/tauri/settingsClient";
import { useSettingsStore } from "../stores/settingsStore";
import { useTabsStore } from "../stores/tabsStore";
import { useToastStore } from "../stores/toastStore";
import { useVaultStore } from "../stores/vaultStore";
import { AppShell } from "./AppShell";

describe("SettingsModal and Theme persistence", () => {
  beforeEach(() => {
    useSettingsStore.getState().reset();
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
});
