import "@testing-library/jest-dom/vitest";

// Prevent jsdom "Not implemented: HTMLCanvasElement.prototype.getContext" stderr noise in UI tests.
if (typeof HTMLCanvasElement !== "undefined") {
  HTMLCanvasElement.prototype.getContext = (() =>
    null) as typeof HTMLCanvasElement.prototype.getContext;
}
