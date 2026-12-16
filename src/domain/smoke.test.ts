import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION, bundleExtensionForKind } from "./index";

describe("domain bootstrap invariants", () => {
  it("uses schema version 1 for v1.0 documents", () => {
    expect(SCHEMA_VERSION).toBe(1);
  });

  it("maps document kinds to canonical Document Bundle extensions", () => {
    expect(bundleExtensionForKind("canvas")).toBe(".ajna-canvas");
    expect(bundleExtensionForKind("notebook")).toBe(".ajna-notebook");
  });
});
