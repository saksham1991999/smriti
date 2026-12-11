import { useState } from "react";
import { ImageBrokenIcon } from "@phosphor-icons/react";
import { Icon, Text, cx } from "@smriti/ui-web";
import { contentUrl, usePlayer } from "./context";

/**
 * A bundle image by media ref (bundle.media). Only published Agnes images are shown; a ref that is
 * not ready yet shows a neutral tile with a caption instead of any stand-in art (AGENTS.md rule 2).
 * An image that fails to load swaps to the same neutral tile with the bare Phosphor ImageBroken mark
 * and the image's alt text, so a card never shows a broken glyph or a blank box. A decorative image
 * that fails is simply left out.
 */
export function Media({ refId, className, fit = "contain" }: { refId: string | null | undefined; className?: string; fit?: "contain" | "cover" }) {
  const { bundle, contentBaseUrl, t } = usePlayer();
  const [failed, setFailed] = useState<string | null>(null);
  if (!refId) return null;
  const m = bundle.media[refId];
  if (m && m.status === "ready" && m.url && (m.kind === "image" || m.mime?.startsWith("image/"))) {
    const src = contentUrl(contentBaseUrl, m.url);
    if (failed === src) {
      if (m.decorative) return null;
      const label = m.alt || t("learn:WEB-02.media_missing");
      return (
        <div role="img" aria-label={label} className={cx("flex min-h-24 items-center justify-center gap-2 rounded-md bg-surface-sunken p-4", className)} data-testid="media-failed">
          <ImageBrokenIcon size={20} weight="bold" aria-hidden className="shrink-0 text-ink-muted" />
          <Text variant="caption" tone="muted">
            {label}
          </Text>
        </div>
      );
    }
    return (
      <div className={cx("overflow-hidden rounded-md bg-subject-tint", className)}>
        <img
          src={src}
          alt={m.decorative ? "" : (m.alt ?? "")}
          width={m.width ?? undefined}
          height={m.height ?? undefined}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(src)}
          className={cx("mx-auto block h-auto max-h-64 w-full", fit === "cover" ? "object-cover" : "object-contain")}
        />
      </div>
    );
  }
  return (
    <div className={cx("flex min-h-24 items-center justify-center gap-2 rounded-md bg-surface-sunken p-4", className)} data-testid="media-missing">
      <Icon name="Info" size={20} color="inkMuted" />
      <Text variant="caption" tone="muted">
        {t("learn:WEB-02.media_missing")}
      </Text>
    </div>
  );
}
