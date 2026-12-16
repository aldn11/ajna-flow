import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { InMemorySettingsClient } from "../../adapters/tauri/settingsClient";
import { useSettingsStore } from "../stores/settingsStore";
import { useTabsStore } from "../stores/tabsStore";
import { useToastStore } from "../stores/toastStore";
import { AppShell } from "./AppShell";

describe("SettingsModal and Theme persistence", () => {
  beforeEach(() => {
    useSettingsStore.getState().reset();
    useTabsStore.getState().reset();
    useToastStore.getState().clearToasts();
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
});
