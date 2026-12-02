import { render, screen } from "@testing-library/react-native";
import { icon3dByIcon, icon3dLoops, type IconName } from "@smriti/tokens/ui";
import { Icon, UIProvider } from "../src";

const [phosphor, name] = Object.entries(icon3dByIcon)[0] as [IconName, keyof typeof icon3dLoops];
const ui = (reducedMotion: boolean, still?: boolean) => (
  <UIProvider mode="light" reducedMotion={reducedMotion} contentBaseUrl="https://cdn.example.test/c/" assetBaseUrl="https://cdn.example.test/assets/">
    <Icon name={phosphor} size={32} label="XP" still={still} testID="xp" />
  </UIProvider>
);

describe("3D icons", () => {
  it("plays the loop from the content CDN, labelled as one image", async () => {
    await render(ui(false));
    expect(screen.getByRole("image", { name: "XP" })).toBeTruthy();
    expect(screen.getByTestId("xp-image").props.source).toEqual([{ uri: `https://cdn.example.test/c/assets/${icon3dLoops[name]}.webp` }]);
  });

  it("shows the still with reduced motion or when still is set", async () => {
    for (const [reduced, still] of [[true, false], [false, true]] as const) {
      const r = await render(ui(reduced, still));
      expect(screen.getByTestId("xp-image").props.source).toEqual([{ uri: `https://cdn.example.test/assets/icon3d-${name}.webp` }]);
      r.unmount();
    }
  });
});
