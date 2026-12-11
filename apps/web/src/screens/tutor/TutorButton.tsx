/**
 * AI-01: the tutor one tap away on study screens, with the screen's context. A 56 px pet button
 * at the bottom right on phones; from 600 px an [Ask {pet_name}] button (Ctrl/⌘ + I opens the
 * panel). Never placed in the drill or mock runners (R24). Routes that use it load `tutor_social`.
 */
import { useEffect } from "react";
import { useAppStore } from "@smriti/app-core/react";
import { PetAvatar, cx, focusRing } from "@smriti/ui-web";
import { useI18n } from "../../lib/i18n";
import { useOnboarding } from "../../lib/onboarding";
import { aiText } from "../ai/pending";
import { useOnline } from "../../lib/network";
import { useTutorUI, type TutorContext } from "../../lib/tutor";

/** `docked`: sits in the screen's own action bar (labs), round at every width, instead of floating over the content. */
export function TutorButton({ context, raised = false, docked = false }: { context: TutorContext | null; raised?: boolean; docked?: boolean }) {
  const { t, locale } = useI18n();
  const onboardingName = useOnboarding((x) => x.petName);
  const online = useOnline();
  const pet = useAppStore((x) => x.pet);
  const open = useTutorUI((x) => x.open);
  const setAvailable = useTutorUI((x) => x.setAvailable);
  const openTutor = useTutorUI((x) => x.openTutor);
  const ref = context?.ref ?? null;
  const title = context?.title ?? null;
  const kind = context?.kind ?? null;
  useEffect(() => {
    setAvailable(ref && kind ? { ref, kind, title: title ?? "" } : null);
    return () => setAvailable(undefined);
  }, [ref, kind, title, setAvailable]);
  if (open) return null;
  // The pet named during onboarding counts too; with no name at all, a name-less label (no "Ask , the tutor").
  const petName = (pet?.name ?? onboardingName ?? "").trim();
  const label = petName ? t("tutor_social:AI-01.accessibility_label", { pet_name: petName }) : aiText(locale, "AI-01.no_name");
  const hint = context ? t("tutor_social:AI-01.accessibility_hint_with_context", { context_title: context.title }) : undefined;
  return (
    <button
      type="button"
      onClick={() => openTutor(context)}
      aria-label={label}
      title={hint}
      data-testid="ai-01"
      className={cx(
        "flex items-center gap-2 rounded-full bg-primary text-on-primary shadow-cta",
        "size-14 justify-center",
        // Docked beside the screen's main action, it stays the round pet at every width so that action leads.
        docked ? "shrink-0" : cx("fixed end-4 z-30 sm:size-auto sm:py-1.5 sm:ps-1.5 sm:pe-4", raised ? "bottom-[168px] md:bottom-24" : "bottom-[96px] md:bottom-6"),
        !online && "opacity-70",
        focusRing,
      )}
    >
      <PetAvatar species={pet?.species === "dog" ? "dog" : "cat"} mood="curious" size={40} />
      {!docked && <span className="hidden text-label font-bold sm:inline">{label}</span>}
    </button>
  );
}
