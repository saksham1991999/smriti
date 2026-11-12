// <mascot-view> (brand/<Name>/web/mascot.js): the plush mascot web runtime.
// Attributes: src (pose folder under /mascots/), state (move), side, poke, shadow, lazy, poses.
import "react";

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "mascot-view": React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        src?: string;
        state?: string;
        side?: "left" | "right";
        poke?: "on" | "off";
        shadow?: "on" | "off";
        lazy?: boolean | "";
        poses?: string;
      };
    }
  }
}
