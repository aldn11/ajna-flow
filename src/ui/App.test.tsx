import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { InMemorySettingsClient } from "../adapters/tauri/settingsClient";
import { App } from "./App";
import { useSettingsStore } from "./stores/settingsStore";
import { useTabsStore } from "./stores/tabsStore";
import { useVaultStore } from "./stores/vaultStore";

describe("App bootstrap", () => {
  beforeEach(() => {
    useSettingsStore.getState().reset();
    useTabsStore.getState().reset();
    useVaultStore.getState().reset();
  });

  it("renders the Ajna-Flow desktop shell", async () => {
    render(<App settingsClient={new InMemorySettingsClient()} />);
    await waitFor(() => {
      expect(useSettingsStore.getState().hydrated).toBe(true);
    });
    expect(screen.getByRole("heading", { name: "Ajna-Flow" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open Settings" })).toBeInTheDocument();
  });
});
