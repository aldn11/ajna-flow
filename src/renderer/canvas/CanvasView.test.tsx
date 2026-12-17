import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InMemorySettingsClient } from "../../adapters/tauri/settingsClient";
import { InMemoryVaultClient } from "../../adapters/tauri/vaultClient";
import { setAudioElementFactoryForTests, useAudioPlayerStore } from "../../audio";
import { CanvasDocumentHost } from "../../ui/canvas/CanvasDocumentHost";
import { useCanvasHistoryStore } from "../../ui/stores/canvasHistoryStore";
import { useCanvasViewportStore } from "../../ui/stores/canvasViewportStore";
import { useInkToolStore } from "../../ui/stores/inkToolStore";
import { useSettingsStore } from "../../ui/stores/settingsStore";
import { useTabsStore } from "../../ui/stores/tabsStore";
import { useToastStore } from "../../ui/stores/toastStore";
import { useVaultStore } from "../../ui/stores/vaultStore";

async function setupOpenCanvas() {
  const vaultClient = new InMemoryVaultClient("/test-vault");
  const settingsClient = new InMemorySettingsClient();
  useVaultStore.getState().setAutoSaveDelayMs(0);

  const created = await useVaultStore
    .getState()
    .createDocument({ parentRelPath: "", name: "Spatial Notes", kind: "canvas" }, vaultClient);

  return { vaultClient, settingsClient, documentId: created.id, bundleRelPath: created.relPath };
}

describe("CanvasView & CanvasDocumentHost integration", () => {
  beforeEach(() => {
    useVaultStore.getState().reset();
    useTabsStore.getState().closeAllTabs();
    useCanvasHistoryStore.getState().reset();
    useCanvasViewportStore.getState().reset();
    useInkToolStore.getState().reset();
    useSettingsStore.getState().reset();
    useAudioPlayerStore.getState().reset();
  });

  afterEach(() => {
    setAudioElementFactoryForTests(null);
    cleanup();
  });

  it("zooms with Ctrl+Wheel and pans with plain wheel via focused viewport store and persists viewport", async () => {
    const { vaultClient, settingsClient, documentId } = await setupOpenCanvas();

    render(
      <CanvasDocumentHost
        documentId={documentId}
        vaultClient={vaultClient}
        settingsClient={settingsClient}
      />,
    );

    // Canvas starts in Select mode automatically without manual toolbar switching
    expect(useInkToolStore.getState().activeTool).toBe("select");

    const canvasEl = screen.getByLabelText("Infinite Canvas");
    fireEvent.wheel(canvasEl, { ctrlKey: true, deltaY: -120, clientX: 200, clientY: 150 });

    // Updates focused viewport store synchronously at 60fps
    const liveZoomed = useCanvasViewportStore.getState().viewports[documentId];
    expect(liveZoomed?.zoom).toBeGreaterThan(1);

    // Debounced persistence writes back to vaultStore
    await waitFor(() => {
      const zoomedDoc = useVaultStore.getState().openDocuments[documentId]?.payload;
      expect(zoomedDoc?.kind).toBe("canvas");
      if (zoomedDoc?.kind === "canvas") {
        expect(zoomedDoc.viewport.zoom).toBeGreaterThan(1);
      }
    });

    const beforePanX = useCanvasViewportStore.getState().viewports[documentId]?.x ?? 0;
    fireEvent.wheel(canvasEl, { deltaX: 60, deltaY: 40 });

    const livePanned = useCanvasViewportStore.getState().viewports[documentId];
    expect(livePanned?.x).toBeGreaterThan(beforePanX);

    await waitFor(() => {
      const pannedDoc = useVaultStore.getState().openDocuments[documentId]?.payload;
      expect(pannedDoc?.kind).toBe("canvas");
      if (pannedDoc?.kind === "canvas") {
        expect(pannedDoc.viewport.x).toBeGreaterThan(beforePanX);
      }
    });
  });

  it("creates Text Cards on Ctrl+V for plain text and bare URLs, and supports Undo/Redo", async () => {
    const { vaultClient, settingsClient, documentId } = await setupOpenCanvas();

    render(
      <CanvasDocumentHost
        documentId={documentId}
        vaultClient={vaultClient}
        settingsClient={settingsClient}
      />,
    );

    const pastePlain = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pastePlain, "clipboardData", {
      value: {
        files: [],
        items: [],
        getData: (type: string) => (type === "text/plain" ? "Concept map idea" : ""),
      },
    });
    window.dispatchEvent(pastePlain);

    await waitFor(() => {
      expect(screen.getByText("Concept map idea")).toBeTruthy();
    });

    const pasteUrl = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteUrl, "clipboardData", {
      value: {
        files: [],
        items: [],
        getData: (type: string) => (type === "text/plain" ? "https://tauri.app" : ""),
      },
    });
    window.dispatchEvent(pasteUrl);

    await waitFor(() => {
      const link = screen.getByRole("link", { name: "https://tauri.app" });
      expect(link.getAttribute("href")).toBe("https://tauri.app");
    });

    // Undo removes the URL card
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => {
      expect(screen.queryByRole("link", { name: "https://tauri.app" })).toBeNull();
    });
    expect(screen.getByText("Concept map idea")).toBeTruthy();

    // Redo restores the URL card
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(screen.getByRole("link", { name: "https://tauri.app" })).toBeTruthy();
    });
  });

  it("imports dropped image files into bundle assets/ and renders an Image Card", async () => {
    const { vaultClient, settingsClient, documentId, bundleRelPath } = await setupOpenCanvas();

    render(
      <CanvasDocumentHost
        documentId={documentId}
        vaultClient={vaultClient}
        settingsClient={settingsClient}
      />,
    );

    const canvasEl = screen.getByLabelText("Infinite Canvas");
    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], "diagram.png", {
      type: "image/png",
    });

    fireEvent.drop(canvasEl, {
      clientX: 300,
      clientY: 220,
      dataTransfer: {
        files: [pngFile],
        types: ["Files"],
        getData: () => "",
      },
    });

    await waitFor(() => {
      const img = screen.getByRole("img", { name: "diagram.png" });
      expect(img).toBeTruthy();
    });

    const doc = useVaultStore.getState().openDocuments[documentId]?.payload;
    expect(doc?.kind).toBe("canvas");
    if (doc?.kind === "canvas") {
      expect(doc.cards).toHaveLength(1);
      const card = doc.cards[0];
      expect(card?.kind).toBe("image");
      if (card?.kind === "image") {
        expect(card.assetRelPath).toMatch(/^assets\/.*-diagram\.png$/);
        const resolved = await vaultClient.resolveAssetPath(bundleRelPath, card.assetRelPath);
        expect(resolved).toContain(card.assetRelPath);
      }
    }
  });

  it("auto-anchors strokes drawn over a card, detaches via Ctrl+Shift+G, and deletes card + anchored strokes in one Undo step", async () => {
    const { vaultClient, settingsClient, documentId } = await setupOpenCanvas();

    render(
      <CanvasDocumentHost
        documentId={documentId}
        vaultClient={vaultClient}
        settingsClient={settingsClient}
      />,
    );

    // 1. Create a Text Card via the HUD button
    fireEvent.click(screen.getByLabelText("New Text Card"));
    await waitFor(() => {
      const doc = useVaultStore.getState().openDocuments[documentId]?.payload;
      expect(doc?.kind === "canvas" && doc.cards.length === 1).toBe(true);
    });

    const initialDoc = useVaultStore.getState().openDocuments[documentId]?.payload;
    expect(initialDoc?.kind).toBe("canvas");
    const card = initialDoc?.kind === "canvas" ? initialDoc.cards[0] : undefined;
    expect(card).toBeDefined();
    if (!card) return;

    // 2. Switch to Pen tool via toolbar and draw a stroke across the card
    fireEvent.click(screen.getByLabelText("Pen"));
    const inkCanvas = screen.getByLabelText("Ink Drawing Surface");
    fireEvent.pointerDown(inkCanvas, {
      pointerId: 1,
      button: 0,
      clientX: card.x + 20,
      clientY: card.y + 20,
    });
    fireEvent.pointerMove(inkCanvas, {
      pointerId: 1,
      button: 0,
      clientX: card.x + 120,
      clientY: card.y + 80,
    });
    fireEvent.pointerUp(inkCanvas, {
      pointerId: 1,
      button: 0,
      clientX: card.x + 120,
      clientY: card.y + 80,
    });

    await waitFor(() => {
      const doc = useVaultStore.getState().openDocuments[documentId]?.payload;
      expect(doc?.kind === "canvas" && doc.strokes.length === 1).toBe(true);
    });

    const afterDraw = useVaultStore.getState().openDocuments[documentId]?.payload;
    if (afterDraw?.kind === "canvas") {
      expect(afterDraw.strokes[0]?.anchor).toEqual({ kind: "card", cardId: card.id });
    }

    // 3. Switch back to Select via toolbar, select the card, and verify Detach (1) appears
    fireEvent.click(screen.getByLabelText("Select"));
    const cardEl = document.querySelector(`[data-card-id="${card.id}"]`) as HTMLElement;
    expect(cardEl).toBeTruthy();
    fireEvent.pointerDown(cardEl, {
      pointerId: 2,
      button: 0,
      clientX: card.x + 10,
      clientY: card.y + 10,
    });
    fireEvent.pointerUp(cardEl, {
      pointerId: 2,
      button: 0,
      clientX: card.x + 10,
      clientY: card.y + 10,
    });

    await waitFor(() => {
      expect(screen.getByLabelText("Ungroup / Detach Strokes")).toBeTruthy();
    });

    // 4. Detach via Ctrl+Shift+G
    fireEvent.keyDown(window, { key: "G", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      const doc = useVaultStore.getState().openDocuments[documentId]?.payload;
      expect(doc?.kind === "canvas" && doc.strokes[0]?.anchor.kind === "free").toBe(true);
    });

    // 5. Undo detach so the stroke is anchored again, then delete the card -> removes both in one step
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => {
      const doc = useVaultStore.getState().openDocuments[documentId]?.payload;
      expect(doc?.kind === "canvas" && doc.strokes[0]?.anchor.kind === "card").toBe(true);
    });

    fireEvent.click(screen.getByLabelText("Delete card"));
    await waitFor(() => {
      const doc = useVaultStore.getState().openDocuments[documentId]?.payload;
      expect(doc?.kind === "canvas" && doc.cards.length === 0 && doc.strokes.length === 0).toBe(
        true,
      );
    });

    // 6. Single Undo restores both the card and its anchored stroke atomically
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => {
      const doc = useVaultStore.getState().openDocuments[documentId]?.payload;
      expect(doc?.kind === "canvas" && doc.cards.length === 1 && doc.strokes.length === 1).toBe(
        true,
      );
    });
  });

  it("imports supported audio files into Audio Cards and warns on unsupported audio formats", async () => {
    const { vaultClient, settingsClient, documentId } = await setupOpenCanvas();
    useToastStore.getState().clearToasts();

    render(
      <CanvasDocumentHost
        documentId={documentId}
        vaultClient={vaultClient}
        settingsClient={settingsClient}
      />,
    );

    const canvasEl = screen.getByLabelText("Infinite Canvas");
    const mp3File = new File([new Uint8Array([73, 68, 51])], "lecture.mp3", {
      type: "audio/mpeg",
    });

    fireEvent.drop(canvasEl, {
      clientX: 280,
      clientY: 200,
      dataTransfer: {
        files: [mp3File],
        types: ["Files"],
        getData: () => "",
      },
    });

    await waitFor(() => {
      expect(screen.getByText("lecture.mp3")).toBeTruthy();
      expect(screen.getByLabelText("Play lecture.mp3")).toBeTruthy();
    });

    // Dropping an unsupported .flac file shows a warning toast instead of creating a card
    const flacFile = new File([new Uint8Array([102, 76, 97, 67])], "raw.flac", {
      type: "audio/flac",
    });
    fireEvent.drop(canvasEl, {
      clientX: 320,
      clientY: 240,
      dataTransfer: {
        files: [flacFile],
        types: ["Files"],
        getData: () => "",
      },
    });

    await waitFor(() => {
      const toasts = useToastStore.getState().toasts;
      expect(toasts.some((t) => t.tone === "warning" && t.message.includes("raw.flac"))).toBe(true);
    });
  });

  it("connects two cards via port drag, toggles style, and cascade-deletes connector with card in one Undo step", async () => {
    const { vaultClient, settingsClient, documentId } = await setupOpenCanvas();

    // Seed two Text Cards side by side directly in the open document
    useVaultStore.getState().mutateDocument(
      documentId,
      (doc) =>
        doc.kind === "canvas"
          ? {
              ...doc,
              cards: [
                {
                  id: "c1",
                  createdAt: "2026-01-01T00:00:00Z",
                  updatedAt: "2026-01-01T00:00:00Z",
                  kind: "text",
                  x: 50,
                  y: 100,
                  width: 200,
                  height: 100,
                  zIndex: 1,
                  html: "<p>Source</p>",
                  fontSize: "md",
                },
                {
                  id: "c2",
                  createdAt: "2026-01-01T00:00:00Z",
                  updatedAt: "2026-01-01T00:00:00Z",
                  kind: "text",
                  x: 380,
                  y: 100,
                  width: 200,
                  height: 100,
                  zIndex: 2,
                  html: "<p>Target</p>",
                  fontSize: "md",
                },
              ],
            }
          : doc,
      vaultClient,
    );

    render(
      <CanvasDocumentHost
        documentId={documentId}
        vaultClient={vaultClient}
        settingsClient={settingsClient}
      />,
    );

    fireEvent.click(screen.getByLabelText("Select"));

    const canvasEl = screen.getByLabelText("Infinite Canvas");
    const c1RightPort = document.querySelector(
      '[data-port-card="c1"][data-port-side="right"]',
    ) as HTMLElement;
    expect(c1RightPort).toBeTruthy();

    // Drag from c1's right port (250, 150) to c2's left port (380, 150)
    fireEvent.pointerDown(c1RightPort, { pointerId: 5, button: 0, clientX: 250, clientY: 150 });
    expect(document.querySelector(".connector-draft-group")).toBeTruthy();
    fireEvent.pointerMove(canvasEl, { pointerId: 5, button: 0, clientX: 380, clientY: 150 });
    fireEvent.pointerUp(canvasEl, { pointerId: 5, button: 0, clientX: 380, clientY: 150 });

    await waitFor(() => {
      const doc = useVaultStore.getState().openDocuments[documentId]?.payload;
      expect(doc?.kind === "canvas" && doc.connectors.length === 1).toBe(true);
    });

    // Toggle style from curved -> straight via selected connector action bar
    fireEvent.click(screen.getByLabelText("Toggle connector style"));
    await waitFor(() => {
      const doc = useVaultStore.getState().openDocuments[documentId]?.payload;
      expect(doc?.kind === "canvas" && doc.connectors[0]?.style === "straight").toBe(true);
    });

    // Select c1 and delete it -> removes c1 AND its attached connector atomically
    const c1El = document.querySelector('[data-card-id="c1"]') as HTMLElement;
    fireEvent.pointerDown(c1El, { pointerId: 6, button: 0, clientX: 100, clientY: 130 });
    fireEvent.pointerUp(c1El, { pointerId: 6, button: 0, clientX: 100, clientY: 130 });
    fireEvent.click(screen.getByLabelText("Delete card"));

    await waitFor(() => {
      const doc = useVaultStore.getState().openDocuments[documentId]?.payload;
      expect(doc?.kind === "canvas" && doc.cards.length === 1 && doc.connectors.length === 0).toBe(
        true,
      );
    });

    // Single Undo restores both c1 and the connector
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => {
      const doc = useVaultStore.getState().openDocuments[documentId]?.payload;
      expect(doc?.kind === "canvas" && doc.cards.length === 2 && doc.connectors.length === 1).toBe(
        true,
      );
    });
  });

  it("ingests multiple concurrently dropped files without overwriting cards, preserves asset metadata, and keeps Undo clean on select/link click", async () => {
    const { vaultClient, settingsClient, documentId } = await setupOpenCanvas();

    render(
      <CanvasDocumentHost
        documentId={documentId}
        vaultClient={vaultClient}
        settingsClient={settingsClient}
      />,
    );

    const canvasEl = screen.getByLabelText("Infinite Canvas");
    const img1 = new File([new Uint8Array([137, 80, 78, 71])], "one.png", { type: "image/png" });
    const img2 = new File([new Uint8Array([137, 80, 78, 71, 1, 2])], "two.png", {
      type: "image/png",
    });

    fireEvent.drop(canvasEl, {
      clientX: 220,
      clientY: 180,
      dataTransfer: {
        files: [img1, img2],
        types: ["Files"],
        getData: () => "",
      },
    });

    await waitFor(() => {
      const doc = useVaultStore.getState().openDocuments[documentId]?.payload;
      expect(doc?.kind === "canvas" && doc.cards.length === 2).toBe(true);
    });

    const afterDrop = useVaultStore.getState().openDocuments[documentId]?.payload;
    if (afterDrop?.kind === "canvas") {
      const names = afterDrop.cards.map((c) => (c.kind === "image" ? c.originalName : "")).sort();
      expect(names).toEqual(["one.png", "two.png"]);
      for (const c of afterDrop.cards) {
        if (c.kind === "image") {
          expect(c.byteSize).toBeGreaterThan(0);
          expect(typeof c.assetCreatedAt).toBe("string");
        }
      }
    }

    // Selecting the lower-zIndex card must NOT push an Undo entry
    const pastBeforeSelect = useCanvasHistoryStore.getState().stacks[documentId]?.past.length ?? 0;
    const firstCardEl = document.querySelectorAll(".canvas-card")[0] as HTMLElement;
    fireEvent.pointerDown(firstCardEl, { pointerId: 10, button: 0, clientX: 220, clientY: 180 });
    fireEvent.pointerUp(firstCardEl, { pointerId: 10, button: 0, clientX: 220, clientY: 180 });
    const pastAfterSelect = useCanvasHistoryStore.getState().stacks[documentId]?.past.length ?? 0;
    expect(pastAfterSelect).toBe(pastBeforeSelect);

    // Clicking a link inside a TextCard keeps the card selected instead of bubbling to canvas deselect
    const pasteUrl = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteUrl, "clipboardData", {
      value: {
        files: [],
        items: [],
        getData: (type: string) => (type === "text/plain" ? "https://ajna.dev" : ""),
      },
    });
    window.dispatchEvent(pasteUrl);

    const link = await screen.findByRole("link", { name: "https://ajna.dev" });
    const linkCard = link.closest(".canvas-card") as HTMLElement;
    fireEvent.pointerDown(link, { pointerId: 11, button: 0, clientX: 250, clientY: 200 });
    expect(linkCard.classList.contains("selected")).toBe(true);
  });

  it("stops audio playback when undoing Audio Card creation or closing the owning Canvas tab", async () => {
    const { vaultClient, settingsClient, documentId } = await setupOpenCanvas();
    setAudioElementFactoryForTests(() => ({
      src: "",
      currentTime: 0,
      duration: 60,
      playbackRate: 1,
      play: () => Promise.resolve(),
      pause: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

    render(
      <CanvasDocumentHost
        documentId={documentId}
        vaultClient={vaultClient}
        settingsClient={settingsClient}
      />,
    );

    const canvasEl = screen.getByLabelText("Infinite Canvas");
    const mp3File = new File([new Uint8Array([73, 68, 51])], "voice.mp3", { type: "audio/mpeg" });
    fireEvent.drop(canvasEl, {
      clientX: 260,
      clientY: 200,
      dataTransfer: {
        files: [mp3File],
        types: ["Files"],
        getData: () => "",
      },
    });

    const playBtn = await screen.findByLabelText("Play voice.mp3");
    await waitFor(() => {
      expect((playBtn as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(playBtn);

    await waitFor(() => {
      expect(useAudioPlayerStore.getState().isPlaying).toBe(true);
    });

    // Undoing AudioCard creation must cleanly tear down playback
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => {
      expect(useAudioPlayerStore.getState().track).toBeNull();
      expect(useAudioPlayerStore.getState().isPlaying).toBe(false);
    });

    // Redo restores AudioCard; start playback again and verify closing tab tears down audio
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    const playBtnAgain = await screen.findByLabelText("Play voice.mp3");
    await waitFor(() => {
      expect((playBtnAgain as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(playBtnAgain);
    await waitFor(() => {
      expect(useAudioPlayerStore.getState().isPlaying).toBe(true);
    });

    await useVaultStore.getState().closeDocumentTab(documentId, vaultClient);
    expect(useAudioPlayerStore.getState().track).toBeNull();
    expect(useAudioPlayerStore.getState().isPlaying).toBe(false);
  });

  it("exposes native Add Card dock, edits TextCard on double-click without duplicating, and supports click-to-connect arrows", async () => {
    const { vaultClient, settingsClient, documentId } = await setupOpenCanvas();

    useVaultStore.getState().mutateDocument(
      documentId,
      (doc) =>
        doc.kind === "canvas"
          ? {
              ...doc,
              cards: [
                {
                  id: "card-a",
                  createdAt: "2026-01-01T00:00:00Z",
                  updatedAt: "2026-01-01T00:00:00Z",
                  kind: "text",
                  x: 60,
                  y: 80,
                  width: 220,
                  height: 120,
                  zIndex: 1,
                  html: "<p>Card A</p>",
                  fontSize: "md",
                },
                {
                  id: "card-b",
                  createdAt: "2026-01-01T00:00:00Z",
                  updatedAt: "2026-01-01T00:00:00Z",
                  kind: "text",
                  x: 380,
                  y: 80,
                  width: 220,
                  height: 120,
                  zIndex: 2,
                  html: "<p>Card B</p>",
                  fontSize: "md",
                },
              ],
            }
          : doc,
      vaultClient,
    );

    render(
      <CanvasDocumentHost
        documentId={documentId}
        vaultClient={vaultClient}
        settingsClient={settingsClient}
      />,
    );

    // 1. Native Add Card dock buttons are visible
    expect(screen.getByRole("button", { name: "Add Text Card" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add Image Card" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add PDF Card" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add Audio Card" })).toBeTruthy();

    // 2. Double-clicking Card A enters edit mode on Card A and does NOT create a 3rd card
    const cardAEl = document.querySelector('[data-card-id="card-a"]') as HTMLElement;
    expect(cardAEl).toBeTruthy();
    fireEvent.pointerDown(cardAEl, { pointerId: 10, button: 0, clientX: 120, clientY: 120 });
    fireEvent.pointerUp(cardAEl, { pointerId: 10, button: 0, clientX: 120, clientY: 120 });
    fireEvent.doubleClick(cardAEl, { clientX: 120, clientY: 120 });

    await waitFor(() => {
      expect(cardAEl.classList.contains("editing")).toBe(true);
    });
    const docAfterDblClick = useVaultStore.getState().openDocuments[documentId]?.payload;
    expect(docAfterDblClick?.kind === "canvas" && docAfterDblClick.cards.length === 2).toBe(true);

    // Exit edit mode via Escape
    const editor = cardAEl.querySelector('[role="textbox"]') as HTMLElement;
    editor.innerHTML = "<p>Updated via Ctrl+Enter</p>";
    fireEvent.input(editor);
    fireEvent.keyDown(editor, { key: "Enter", ctrlKey: true });
    await waitFor(() => {
      expect(cardAEl.classList.contains("editing")).toBe(false);
    });
    const docAfterCtrlEnter = useVaultStore.getState().openDocuments[documentId]?.payload;
    expect(
      docAfterCtrlEnter?.kind === "canvas" &&
        docAfterCtrlEnter.cards.some(
          (c) =>
            c.id === "card-a" && c.kind === "text" && c.html.includes("Updated via Ctrl+Enter"),
        ),
    ).toBe(true);

    // Double-click again, type, and click empty canvas background -> must also save!
    fireEvent.doubleClick(cardAEl, { clientX: 120, clientY: 120 });
    await waitFor(() => {
      expect(cardAEl.classList.contains("editing")).toBe(true);
    });
    const editorAgain = cardAEl.querySelector('[role="textbox"]') as HTMLElement;
    editorAgain.innerHTML = "<p>Saved on click outside</p>";
    fireEvent.input(editorAgain);
    const canvasEl = screen.getByLabelText("Infinite Canvas");
    fireEvent.pointerDown(canvasEl, { pointerId: 13, button: 0, clientX: 10, clientY: 10 });
    await waitFor(() => {
      expect(cardAEl.classList.contains("editing")).toBe(false);
    });
    const docAfterOutsideClick = useVaultStore.getState().openDocuments[documentId]?.payload;
    expect(
      docAfterOutsideClick?.kind === "canvas" &&
        docAfterOutsideClick.cards.some(
          (c) =>
            c.id === "card-a" && c.kind === "text" && c.html.includes("Saved on click outside"),
        ),
    ).toBe(true);

    // 3. Click-to-connect: select Card A -> click Connect -> click Card B -> creates Connector
    fireEvent.pointerDown(cardAEl, { pointerId: 11, button: 0, clientX: 120, clientY: 120 });
    fireEvent.pointerUp(cardAEl, { pointerId: 11, button: 0, clientX: 120, clientY: 120 });
    fireEvent.click(screen.getByRole("button", { name: "Connect arrow to another Card" }));

    expect(screen.getByText(/Click another Card to connect an arrow/i)).toBeTruthy();

    const cardBEl = document.querySelector('[data-card-id="card-b"]') as HTMLElement;
    fireEvent.pointerDown(cardBEl, { pointerId: 12, button: 0, clientX: 450, clientY: 120 });
    fireEvent.pointerUp(cardBEl, { pointerId: 12, button: 0, clientX: 450, clientY: 120 });

    await waitFor(() => {
      const doc = useVaultStore.getState().openDocuments[documentId]?.payload;
      expect(doc?.kind === "canvas" && doc.connectors.length === 1).toBe(true);
    });
  });

  it("pans the Canvas viewport on right-mouse drag without blocking stylus side buttons", async () => {
    const { vaultClient, settingsClient, documentId } = await setupOpenCanvas();

    render(
      <CanvasDocumentHost
        documentId={documentId}
        vaultClient={vaultClient}
        settingsClient={settingsClient}
      />,
    );

    const canvasEl = screen.getByLabelText("Infinite Canvas");
    fireEvent.pointerDown(canvasEl, {
      pointerId: 20,
      button: 2,
      pointerType: "mouse",
      clientX: 200,
      clientY: 200,
    });
    fireEvent.pointerMove(canvasEl, {
      pointerId: 20,
      button: 2,
      pointerType: "mouse",
      clientX: 300,
      clientY: 250,
    });
    fireEvent.pointerUp(canvasEl, {
      pointerId: 20,
      button: 2,
      pointerType: "mouse",
      clientX: 300,
      clientY: 250,
    });

    await waitFor(() => {
      const vp = useCanvasViewportStore.getState().viewports[documentId];
      expect(vp).toBeDefined();
      expect(vp?.x).toBeLessThan(0);
      expect(vp?.y).toBeLessThan(0);
    });
  });
});
