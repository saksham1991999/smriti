import { describe, expect, it } from "vitest";
import { searchElements } from "../src/elements.js";

describe("element search gate", () => {
  it("returns no elements until the licence review and Hindi names are signed off", () => {
    expect(searchElements).toEqual([]);
  });
});
