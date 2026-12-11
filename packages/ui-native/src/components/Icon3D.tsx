import { Image } from "expo-image";
import { View } from "react-native";
import { icon3dLoopUrl, icon3dStill, type Icon3dName } from "@smriti/tokens/ui";
import { useUI } from "../theme";

export interface Icon3DProps {
  name: Icon3dName;
  size?: number;
  /** First frame only (an inactive tab). Reduced motion always shows it. */
  still?: boolean;
  label?: string;
  testID?: string;
}

/**
 * A 3D icon (tools/icon3d, Agnes art): the looping WebP from the content CDN over its bundled still.
 * The still shows while the loop loads, offline, with reduced motion, and when `still` is set.
 */
export function Icon3D({ name, size = 24, still, label, testID }: Icon3DProps) {
  const { assetSource, reducedMotion, contentBaseUrl } = useUI();
  const first = assetSource(icon3dStill(name));
  const loop = still || reducedMotion ? undefined : icon3dLoopUrl(name, contentBaseUrl);
  return (
    <View
      testID={testID}
      accessible={Boolean(label)}
      accessibilityRole={label ? "image" : undefined}
      accessibilityLabel={label}
      importantForAccessibility={label ? "yes" : "no-hide-descendants"}
      style={{ width: size, height: size, opacity: still ? 0.72 : 1 }}
    >
      <Image
        testID={testID ? `${testID}-image` : undefined}
        source={loop ? { uri: loop } : first}
        placeholder={loop ? first : undefined}
        contentFit="contain"
        cachePolicy="disk"
        transition={0}
        accessibilityIgnoresInvertColors
        style={{ width: size, height: size }}
      />
    </View>
  );
}
