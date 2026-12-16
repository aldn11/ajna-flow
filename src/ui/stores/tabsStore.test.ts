import { beforeEach, describe, expect, it } from "vitest";
import { useTabsStore } from "./tabsStore";

describe("tabsStore", () => {
  beforeEach(() => {
    useTabsStore.getState().reset();
  });

  it("opens tabs, deduplicates existing tabs by id, and focuses them", () => {
    const store = useTabsStore.getState();

    store.openTab({
      id: "Physics.ajna-canvas",
      kind: "canvas",
      title: "Physics",
      documentPath: "Studies/Physics.ajna-canvas",
    });
    store.openTab({
      id: "Calculus.ajna-notebook",
      kind: "notebook",
      title: "Calculus",
      documentPath: "Studies/Calculus.ajna-notebook",
    });

    expect(useTabsStore.getState().tabs).toHaveLength(2);
    expect(useTabsStore.getState().activeTabId).toBe("Calculus.ajna-notebook");

    // Re-opening Physics focuses it without duplicating
    store.openTab({
      id: "Physics.ajna-canvas",
      kind: "canvas",
      title: "Physics",
      documentPath: "Studies/Physics.ajna-canvas",
    });
    expect(useTabsStore.getState().tabs).toHaveLength(2);
    expect(useTabsStore.getState().activeTabId).toBe("Physics.ajna-canvas");
  });

  it("cycles forward and backward across tabs with wrap-around", () => {
    const store = useTabsStore.getState();
    store.openTab({ id: "t1", kind: "canvas", title: "One", documentPath: "One.ajna-canvas" });
    store.openTab({ id: "t2", kind: "notebook", title: "Two", documentPath: "Two.ajna-notebook" });
    store.openTab({
      id: "t3",
      kind: "pinned-pdf",
      title: "paper.pdf",
      documentPath: "One.ajna-canvas/assets/paper.pdf",
      parentCanvasTitle: "One",
    });

    expect(useTabsStore.getState().activeTabId).toBe("t3");

    store.cycleTab(1);
    expect(useTabsStore.getState().activeTabId).toBe("t1");

    store.cycleTab(-1);
    expect(useTabsStore.getState().activeTabId).toBe("t3");

    store.cycleTab(-1);
    expect(useTabsStore.getState().activeTabId).toBe("t2");
  });

  it("closes active tab and selects neighbor or null when empty", () => {
    const store = useTabsStore.getState();
    store.openTab({ id: "t1", kind: "canvas", title: "One", documentPath: "One.ajna-canvas" });
    store.openTab({ id: "t2", kind: "notebook", title: "Two", documentPath: "Two.ajna-notebook" });
    store.openTab({ id: "t3", kind: "canvas", title: "Three", documentPath: "Three.ajna-canvas" });

    store.setActiveTab("t2");
    store.closeTab("t2");
    expect(useTabsStore.getState().activeTabId).toBe("t3");

    store.closeTab("t3");
    expect(useTabsStore.getState().activeTabId).toBe("t1");

    store.closeTab("t1");
    expect(useTabsStore.getState().tabs).toHaveLength(0);
    expect(useTabsStore.getState().activeTabId).toBeNull();
  });

  it("updates save status indicators and clears saveError when saved", () => {
    const store = useTabsStore.getState();
    store.openTab({ id: "t1", kind: "canvas", title: "One", documentPath: "One.ajna-canvas" });

    store.setTabSaveStatus("t1", "saving");
    expect(useTabsStore.getState().tabs[0]?.saveStatus).toBe("saving");

    store.setTabSaveStatus("t1", "error", "Disk full");
    expect(useTabsStore.getState().tabs[0]?.saveStatus).toBe("error");
    expect(useTabsStore.getState().tabs[0]?.saveError).toBe("Disk full");

    store.setTabSaveStatus("t1", "saved");
    expect(useTabsStore.getState().tabs[0]?.saveStatus).toBe("saved");
    expect(useTabsStore.getState().tabs[0]?.saveError).toBeUndefined();
  });

  it("toggles sidebar visibility", () => {
    expect(useTabsStore.getState().sidebarOpen).toBe(true);
    useTabsStore.getState().toggleSidebar();
    expect(useTabsStore.getState().sidebarOpen).toBe(false);
    useTabsStore.getState().setSidebarOpen(true);
    expect(useTabsStore.getState().sidebarOpen).toBe(true);
  });
});
