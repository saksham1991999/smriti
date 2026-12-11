import { useLayoutEffect, useRef, useState } from "react";
import katex from "katex";
import type { FormulaBoxContract } from "@smriti/tokens/ui";
import { useUI } from "../provider";
import { cx, subjectAttr } from "../util";
import { Button } from "./Button";
import { Chip } from "./Chips";

export interface FormulaBoxProps extends FormulaBoxContract {
  className?: string;
}

/**
 * Subject tint, the formula typeset with KaTeX from its LaTeX source (never faked as plain text, DESIGN.md §3), tappable
 * symbols and "Add to formula vault". KaTeX runs with trust off, so a formula cannot add a link or raw HTML. The bundle's
 * SVG is not drawn: inline SVG is markup this component does not run, and an image would show its currentColor fill as black.
 * Import "katex/dist/katex.min.css" once (styles.css does).
 */
export function FormulaBox({ latex, subject, label, symbols, onSymbolPress, inVault, onAddToVault, testID, className }: FormulaBoxProps) {
  const { t } = useUI();
  const math = useRef<HTMLSpanElement>(null);
  const [typeset, setTypeset] = useState(false);
  useLayoutEffect(() => {
    const el = math.current;
    if (!el) return;
    try {
      katex.render(latex, el, { displayMode: true, throwOnError: false, output: "htmlAndMathml", strict: "ignore", trust: false });
      setTypeset(el.childElementCount > 0);
    } catch {
      el.textContent = "";
      setTypeset(false);
    }
  }, [latex]);
  return (
    <figure data-testid={testID} {...subjectAttr(subject)} className={cx("m-0 flex flex-col gap-3 rounded-md bg-subject-tint p-[18px] text-ink", className)}>
      <div role="img" aria-label={label || latex || t("formula.loading")} className="overflow-x-auto text-center text-title font-normal">
        <span aria-hidden ref={math} />
        {!typeset && <span className="text-label text-ink-muted">{label || latex || t("formula.loading")}</span>}
      </div>
      {symbols && symbols.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-caption text-ink-muted">{t("formula.symbols")}</span>
          <div className="flex flex-wrap gap-2">
            {symbols.map((s) => (
              <Chip key={s.id} kind="filter" label={s.label} onPress={onSymbolPress ? () => onSymbolPress(s.id) : undefined} />
            ))}
          </div>
        </div>
      )}
      {onAddToVault && (
        <Button
          size="sm"
          variant={inVault ? "ghost" : "secondary"}
          icon={inVault ? "CheckCircle" : "Plus"}
          label={inVault ? t("formula.inVault") : t("formula.addToVault")}
          onPress={inVault ? undefined : onAddToVault}
          disabled={false}
          className="self-start"
        />
      )}
    </figure>
  );
}
