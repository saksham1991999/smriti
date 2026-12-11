import type { ScreenFrameProps } from "@smriti/tokens/ui";
import { createContext, useContext, type ComponentPropsWithoutRef, type ReactNode } from "react";

const InScreenFrame = createContext(false);

/** Shared screen metadata wrapper. App shells add the responsive sidebar or tab bar around it. It is the page's one main landmark. */
export function ScreenFrame({ descriptor, state = "ready", locale, testID, id, tabIndex, className, children }: ScreenFrameProps & { children: ReactNode; id?: string; tabIndex?: number; className?: string }) {
  return (
    <InScreenFrame value>
      <main id={id} tabIndex={tabIndex} className={className} data-testid={testID ?? descriptor.id} data-id={descriptor.id} data-state={state} lang={locale}>
        {children}
      </main>
    </InScreenFrame>
  );
}

/** A screen's own main element. Outside a ScreenFrame it is the page's main landmark. Inside one it is a plain container. */
export function PageMain({ id, ...rest }: ComponentPropsWithoutRef<"main">) {
  const inFrame = useContext(InScreenFrame);
  return inFrame ? <div {...rest} /> : <main id={id} {...rest} />;
}
