import { describe, expect, it } from "vitest";
import { convertUnit } from "../src/units.js";

describe("money units", () => {
  it("converts crore to lakh", () => {
    expect(convertUnit(1, "Rs crore", "Rs lakh")).toBe(100);
  });
});
