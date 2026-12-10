import type { ScreenFrameProps } from "@smriti/tokens/ui";
import type { ReactNode } from "react";

/** Shared screen metadata wrapper. App shells add the responsive sidebar or tab bar around it. */
export function ScreenFrame({ descriptor, state = "ready", locale, testID, id, tabIndex, className, children }: ScreenFrameProps & { children: ReactNode; id?: string; tabIndex?: number; className?: string }) {
  return (
    <main id={id} tabIndex={tabIndex} className={className} data-testid={testID ?? descriptor.id} data-id={descriptor.id} data-state={state} lang={locale}>
      {children}
    </main>
  );
}
