import type { ScreenFrameProps } from "@smriti/tokens/ui";
import type { ReactNode } from "react";
import { View } from "react-native";

/** Shared screen metadata wrapper. App shells add safe areas, tabs and responsive chrome around it. */
export function ScreenFrame({ descriptor, state = "ready", testID, children }: ScreenFrameProps & { children: ReactNode }) {
  // React Native exposes nativeID instead of DOM data-id. Gallery and Maestro use the same value.
  return (
    <View testID={testID ?? descriptor.id} nativeID={`${descriptor.id}-${state}`} accessible={false} style={{ flex: 1 }}>
      {children}
    </View>
  );
}
