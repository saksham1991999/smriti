import { useState } from "react";
import { icon3dLoopUrl, icon3dStill, type Icon3dName } from "@smriti/tokens/ui";
import { useUI } from "../provider";
import { cx } from "../util";

export interface Icon3DProps {
  name: Icon3dName;
  size?: number;
  /** First frame only (an inactive tab). Reduced motion always shows it. */
  still?: boolean;
  label?: string;
  className?: string;
  testID?: string;
}

/**
 * A 3D icon (tools/icon3d, Agnes art): the looping WebP from the content CDN, drawn over its still.
 * The still shows while the loop loads, if it fails, with reduced motion, and when `still` is set.
 */
export function Icon3D({ name, size = 24, still, label, className, testID }: Icon3DProps) {
  const { assetUrl, reducedMotion, contentBaseUrl } = useUI();
  const [failed, setFailed] = useState(false);
  const first = assetUrl(icon3dStill(name));
  const loop = still || reducedMotion || failed ? undefined : icon3dLoopUrl(name, contentBaseUrl);
  return (
    <span
      data-testid={testID}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cx("inline-block shrink-0 bg-contain bg-center bg-no-repeat", still && "opacity-70", className)}
      style={{ width: size, height: size, backgroundImage: `url("${first}")` }}
    >
      {loop && <img src={loop} alt="" width={size} height={size} decoding="async" onError={() => setFailed(true)} className="block h-full w-full object-contain" />}
    </span>
  );
}
