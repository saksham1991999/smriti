import type { Locale } from "./strings";
import type { EventName } from "@smriti/analytics";

/** States a screen can render. Every screen descriptor must classify each state. */
export type ScreenState =
  | "ready"
  | "loading"
  | "empty"
  | "error"
  | "offline"
  | "proLocked"
  | "minorGuardianGate"
  | "permissionDenied"
  | "signedOut"
  | "notFound";

export type ScreenStateApplicability = "required" | "optional" | "not_applicable";

export type ScreenStates = Readonly<Record<ScreenState, ScreenStateApplicability>>;

export type ScreenPlatform = "mobile" | "web";

export interface ScreenDescriptor {
  id: string;
  area: string;
  phase: string;
  route: string;
  primaryAction: string;
  entryRoutes: readonly string[];
  exitRoutes: readonly string[];
  platforms: readonly ScreenPlatform[];
  locales: readonly Locale[];
  localeKeys: readonly string[];
  states: ScreenStates;
  deepLinks: readonly string[];
  analyticsEvents: readonly EventName[];
  assetSlots: readonly string[];
}

export interface ScreenFrameProps {
  descriptor: ScreenDescriptor;
  state?: ScreenState;
  locale?: Locale;
  testID?: string;
}
