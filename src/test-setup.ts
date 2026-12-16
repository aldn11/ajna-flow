import "@testing-library/jest-dom/vitest";

// Polyfill PointerEvent for jsdom (which lacks PointerEvent and otherwise drops clientX/clientY/button/pointerId).
if (typeof window !== "undefined" && typeof window.PointerEvent === "undefined") {
  class JsdomPointerEvent extends MouseEvent {
    readonly pointerId: number;
    readonly pointerType: string;
    readonly pressure: number;
    readonly tiltX: number;
    readonly tiltY: number;

    constructor(type: string, params: PointerEventInit = {}) {
      super(type, params);
      this.pointerId = params.pointerId ?? 0;
      this.pointerType = params.pointerType ?? "mouse";
      this.pressure = params.pressure ?? 0;
      this.tiltX = params.tiltX ?? 0;
      this.tiltY = params.tiltY ?? 0;
    }
  }
  window.PointerEvent = JsdomPointerEvent as unknown as typeof PointerEvent;
}

// Prevent jsdom "Not implemented: HTMLCanvasElement.prototype.getContext" stderr noise in UI tests.
if (typeof HTMLCanvasElement !== "undefined") {
  HTMLCanvasElement.prototype.getContext = (() =>
    null) as typeof HTMLCanvasElement.prototype.getContext;
}
