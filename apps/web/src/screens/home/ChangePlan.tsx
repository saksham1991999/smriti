/**
 * HOME-03 Change today's plan: the time the student has today (a radio group) and a swap per item.
 * A 60% sheet below 600 px, a centred 480 px dialog from 600 px. [Update plan] sends the time first,
 * then each swap (contract "POST /v1/plan/today/changes"); the store sends `plan_changed`.
 */
import { useId, useState } from "react";
import { PlanChangeError, alternativeToItem, planItemCopy, type Plan, type PlanItem } from "@smriti/app-core";
import { Button, Dialog, Icon, IconButton, Sheet, cx, focusRing } from "@smriti/ui-web";
import { useServices } from "../../boot/context";
import { useI18n } from "../../lib/i18n";
import { laterIds, pendingText, type PlanLookup } from "../../lib/plan";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plan: Plan;
  doneIds: ReadonlySet<string>;
  lookup: PlanLookup;
  wide: boolean;
  /** Where the dialog portals to (the HOME-02 right panel is a modal <dialog>). */
  portal?: HTMLElement | null;
}

/** A radio row: the native input gives arrow keys and the group semantics. */
function RadioRow({ name, checked, onChange, label, meta, testID }: { name: string; checked: boolean; onChange: () => void; label: string; meta: string; testID: string }) {
  return (
    <label
      className={cx(
        "flex min-h-12 cursor-pointer items-center gap-3 rounded-md px-3 py-2 ring-inset transition-colors duration-fast ease-standard",
        "has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary",
        checked ? "bg-primary-tint ring-2 ring-primary" : "bg-surface ring-1 ring-line hover:bg-surface-sunken",
      )}
      data-testid={testID}
    >
      <input type="radio" name={name} checked={checked} onChange={onChange} className="sr-only" />
      <Icon name={checked ? "CheckCircle" : "Circle"} size={20} weight={checked ? "fill" : "bold"} color={checked ? "primary" : "inkMuted"} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-label">{label}</span>
        <span className="text-caption text-ink-muted">{meta}</span>
      </span>
    </label>
  );
}

export function ChangePlan({ open, onOpenChange, plan, doneIds, lookup, wide, portal }: Props) {
  const s = useServices();
  const { t, locale } = useI18n();
  const id = useId();
  const options = plan.timeOptions ?? s.flags.get("plan.time_options");
  const fitted = plan.minutes ?? plan.goalMinutes;
  // The plan's time preselected; none when it is not an option (contract: never the nearest one).
  const [minutes, setMinutes] = useState<number | null>(options.includes(fitted) ? fitted : null);
  const [swaps, setSwaps] = useState<Record<string, string>>({});
  const [openSwap, setOpenSwap] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const later = minutes === null ? new Set<string>() : laterIds(plan, minutes, doneIds);

  const titleOf = (item: PlanItem) => {
    const copy = planItemCopy(item, locale, lookup.nameOf);
    return copy ? t(copy.key, copy.vars) : "";
  };
  const metaOf = (item: PlanItem) => {
    const subject = lookup.subjectOf(item);
    return subject ? t("learn:HOME-02.meta", { minutes: item.minutes, subject_name: subject.name }) : t("learn:HOME-02.meta.1", { minutes: item.minutes });
  };

  const update = async () => {
    setBusy(true);
    try {
      if (minutes !== null && minutes !== fitted) await s.planStore.getState().changeTime(minutes);
      for (const [itemId, altId] of Object.entries(swaps)) {
        try {
          await s.planStore.getState().swap(itemId, altId);
        } catch (err) {
          // The item left the plan with the new time, or the plan changed: nothing to show the student.
          if (!(err instanceof PlanChangeError)) throw err;
        }
      }
    } catch {
      s.logger.warn("plan.update_failed", { code: "unexpected" });
    } finally {
      setBusy(false);
      onOpenChange(false);
    }
  };

  const body = (
    <div className="flex flex-col gap-4" data-testid="home-03">
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="mb-2 p-0 text-label text-ink">{t("learn:HOME-03.time_label")}</legend>
        <div className="flex gap-1 rounded-full bg-surface-sunken p-1" role="radiogroup" aria-label={t("learn:HOME-03.time_label")}>
          {options.map((n) => {
            const on = minutes === n;
            return (
              <label
                key={n}
                data-testid={`plan-time-${n}`}
                className={cx(
                  "flex h-10 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1 rounded-full px-1 text-label font-bold transition-colors duration-fast ease-standard",
                  "has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary",
                  on ? "bg-primary-tint text-primary-text ring-2 ring-inset ring-primary" : "text-ink hover:bg-surface",
                )}
              >
                <input type="radio" name={`${id}-time`} checked={on} onChange={() => setMinutes(n)} aria-label={pendingText(locale, "HOME-03.minutes_a11y", n)} className="sr-only" />
                {on && <Icon name="Check" size={16} color="primaryText" />}
                <span className="whitespace-nowrap">{t("learn:HOME-03.minutes", { n })}</span>
              </label>
            );
          })}
        </div>
        <p className="m-0 text-caption text-ink-muted">{t("learn:HOME-03.note")}</p>
      </fieldset>

      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {plan.items.map((item) => {
          const title = titleOf(item);
          if (!title) return null;
          const isLater = later.has(item.id);
          const alts = item.alternatives ?? [];
          const canSwap = alts.length > 0 && !doneIds.has(item.id) && !isLater;
          const expanded = openSwap === item.id && canSwap;
          const chosen = swaps[item.id];
          const chosenAlt = alts.find((a) => a.alternativeId === chosen);
          const groupId = `${id}-swap-${item.id}`;
          return (
            <li key={item.id} className="flex flex-col gap-2 rounded-md bg-surface p-3 shadow-card" data-testid={`plan-change-${item.id}`} data-later={isLater || undefined}>
              <div className="flex items-center gap-3">
                <span className={cx("flex min-w-0 flex-1 flex-col transition-opacity duration-base ease-standard", isLater && "opacity-40")}>
                  <span className="text-label">{chosenAlt ? titleOf(alternativeToItem(chosenAlt)) : title}</span>
                  <span className="text-caption text-ink-muted">{chosenAlt ? metaOf(alternativeToItem(chosenAlt)) : metaOf(item)}</span>
                </span>
                {isLater && (
                  <span className="shrink-0 text-caption text-ink-muted" data-testid="plan-later">
                    {pendingText(locale, "HOME-03.later")}
                  </span>
                )}
                {canSwap && (
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={groupId}
                    onClick={() => setOpenSwap(expanded ? null : item.id)}
                    data-testid={`plan-swap-${item.id}`}
                    className={cx("inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md px-3 text-label font-bold text-primary-text transition-colors duration-fast ease-standard hover:bg-primary-tint", focusRing)}
                  >
                    <Icon name="Shuffle" size={20} />
                    {t("learn:HOME-03.swap")}
                  </button>
                )}
              </div>
              {expanded && (
                <div id={groupId} role="radiogroup" aria-label={`${title}: ${pendingText(locale, "HOME-03.options_a11y", alts.length)}`} className="flex flex-col gap-2">
                  <RadioRow
                    name={groupId}
                    checked={!chosen}
                    onChange={() => setSwaps(({ [item.id]: _drop, ...rest }) => rest)}
                    label={title}
                    meta={metaOf(item)}
                    testID={`plan-alt-keep-${item.id}`}
                  />
                  {alts.map((alt) => {
                    const asItem = alternativeToItem(alt);
                    return (
                      <RadioRow
                        key={alt.alternativeId}
                        name={groupId}
                        checked={chosen === alt.alternativeId}
                        onChange={() => setSwaps((x) => ({ ...x, [item.id]: alt.alternativeId }))}
                        label={titleOf(asItem)}
                        meta={metaOf(asItem)}
                        testID={`plan-alt-${alt.alternativeId}`}
                      />
                    );
                  })}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );

  const action = <Button label={t("learn:HOME-03.update")} loading={busy} onPress={() => void update()} testID="plan-update" />;

  if (wide)
    return (
      <Dialog open={open} onOpenChange={onOpenChange} title={t("learn:HOME-03.title")} portalContainer={portal} testID="home-03-dialog" className="max-h-[calc(100dvh-32px)] w-[min(92vw,480px)]! overflow-y-auto">
        {/* The same close control as the phone sheet (ui-web's Dialog has none). */}
        <IconButton icon="X" label={t("ui:common.close")} onPress={() => onOpenChange(false)} size={48} className="absolute! end-3 top-3" testID="home-03-close" />
        {body}
        {action}
      </Dialog>
    );
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={t("learn:HOME-03.title")} height="60" footer={action} portalContainer={portal} testID="home-03-sheet">
      {body}
    </Sheet>
  );
}
