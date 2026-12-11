import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { icon3dByIcon, icon3dLoops, type IconName } from "@smriti/tokens/ui";
import { Icon, UIProvider } from "../src";

const [phosphor, name] = Object.entries(icon3dByIcon)[0] as [IconName, keyof typeof icon3dLoops];
const ui = (reducedMotion: boolean, still?: boolean) => (
  <UIProvider reducedMotion={reducedMotion} contentBaseUrl="https://cdn.example/c/" assetBaseUrl="https://cdn.example/img/">
    <Icon name={phosphor} size={32} label="XP" still={still} />
  </UIProvider>
);

describe("3D icons", () => {
  it("plays the loop from the content CDN over the still, as one labelled image", () => {
    const { container } = render(ui(false));
    const icon = screen.getByRole("img", { name: "XP" });
    expect(icon.style.backgroundImage).toContain(`https://cdn.example/img/icon3d-${name}.webp`);
    expect(container.querySelector("img")?.getAttribute("src")).toBe(`https://cdn.example/c/assets/${icon3dLoops[name]}.webp`);
    expect(container.querySelector("svg")).toBeNull();
  });

  it("shows only the still with reduced motion or when still is set", () => {
    for (const [reduced, still] of [[true, false], [false, true]] as const) {
      const { container, unmount } = render(ui(reduced, still));
      expect(container.querySelector("img")).toBeNull();
      unmount();
    }
  });

  it("keeps Phosphor for controls and small sizes", () => {
    const { container } = render(
      <UIProvider>
        <Icon name="X" size={32} />
        <Icon name={phosphor} size={16} />
      </UIProvider>,
    );
    expect(container.querySelectorAll("svg")).toHaveLength(2);
  });
});
