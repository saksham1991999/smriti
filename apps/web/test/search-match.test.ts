import { describe, expect, it } from "vitest";
import { matches } from "../src/screens/home/Search";

describe("search matching (HOME-05)", () => {
  it("keeps distinct Hindi words apart, because vowel signs are not accents", () => {
    expect(matches("राम", "रम")).toBe(false);
    expect(matches("राम", "राम")).toBe(true);
  });

  it("still ignores Latin accents and case", () => {
    expect(matches("Café", "cafe")).toBe(true);
  });
});
