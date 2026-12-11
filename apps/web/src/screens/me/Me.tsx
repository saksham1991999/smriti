/**
 * ME-01: who you are (or "Guest"), the save-your-progress card for guests, stats from the synced
 * state, the pet and plant, the Pro card, and links to memory, Your plan and Settings.
 */
import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useAppStore } from "@smriti/app-core/react";
import {
  Button,
  Card,
  Icon,
  IconButton,
  PetAvatar,
  PetLine,
  PlantView,
  SaveStateChip,
  SettingsGroup,
  SettingsRow,
  StatTile,
  Text,
  TrustLine,
  cx,
} from "@smriti/ui-web";
import { SoftPromptSheet } from "../../components/SignIn";
import { LocaleThemeToggles } from "../../shell/AppShell";
import { savedEmail } from "../../lib/auth";
import { useReviewQueue } from "../../lib/home";
import { formatDate, useI18n } from "../../lib/i18n";
import { useOnboarding } from "../../lib/onboarding";
import { usePriceValues } from "../../lib/pricing";
import { useIntroEligible, useIsPro } from "../../lib/pro";

const STAGE = {
  seed: "me_money:ME-07.stage_seed",
  sprout: "me_money:ME-07.stage_sprout",
  sapling: "me_money:ME-07.stage_sapling",
  flowering: "me_money:ME-07.stage_flowering",
  tree: "me_money:ME-07.stage_tree",
} as const;

export function Me() {
  const { t, locale } = useI18n();
  const pv = usePriceValues();
  const navigate = useNavigate();
  const guest = useAppStore((x) => x.session.isGuest);
  const profile = useAppStore((x) => x.profile);
  const streak = useAppStore((x) => x.streak);
  const wallet = useAppStore((x) => x.wallet);
  const pet = useAppStore((x) => x.pet);
  const plant = useAppStore((x) => x.plant);
  const ent = useAppStore((x) => x.entitlement);
  const lessons = useOnboarding((x) => x.lessonsCompleted);
  const pro = useIsPro();
  const introEligible = useIntroEligible();
  const queue = useReviewQueue();
  const [prompt, setPrompt] = useState(false);
  const email = guest ? null : savedEmail.get();
  const name = guest ? t("me_money:ME-01.guest_name") : (profile?.display_name ?? email ?? "");
  const revive = plant?.health === "wilted" || plant?.health === "dormant";

  return (
    <div className="flex flex-col gap-4 px-4 pt-3 pb-6 md:px-8 md:pt-6" data-testid="me-01">
      <header className="flex items-center gap-3">
        <Text variant="title" heading as="h1" className="flex-1">
          {t("me_money:ME-01.title")}
        </Text>
        <span className="md:hidden">
          <LocaleThemeToggles />
        </span>
        <IconButton
          icon="Gear"
          label={t("me_money:SET-01.title")}
          onPress={() => void navigate({ to: "/me/settings" })}
          testID="open-settings"
        />
      </header>

      <Card testID="me-profile">
        <span className="flex items-center gap-4">
          {pet ? (
            <PetAvatar species={pet.species as "cat" | "dog"} size={72} alt={pet.name} />
          ) : (
            <Icon name="UserCircle" size={32} color="inkMuted" />
          )}
          <span className="flex min-w-0 flex-1 flex-col items-start gap-2">
            <Text variant="heading" testID="me-name" className="max-w-full break-words">
              {name}
            </Text>
            {/* AUTH-33 save state: where this progress lives (a guest's is a warning, never green). */}
            <SaveStateChip
              state={guest ? "guest" : email ? "saved" : "saving"}
              email={email ?? undefined}
              testID="save-state"
            />
          </span>
        </span>
      </Card>

      {guest && (
        <Card tone="tint" testID="me-guest-card">
          <span className="flex flex-col gap-2">
            <Text variant="heading">{t("me_money:ME-01.guest_card_title")}</Text>
            <Text tone="muted">
              {t("me_money:ME-01.guest_card_body", { pet: pet?.name ?? "" })}
            </Text>
            <Button
              label={t("me_money:ME-01.guest_card_button")}
              onPress={() => setPrompt(true)}
              testID="me-sign-in"
            />
            <TrustLine />
          </span>
        </Card>
      )}

      <div className="grid grid-cols-3 gap-2">
        <StatTile
          value={String(streak?.current ?? 0)}
          label={t("me_money:ME-01.stat_streak")}
          icon="Plant"
          testID="me-streak"
        />
        <StatTile
          value={String(wallet?.xp_total ?? 0)}
          label={t("me_money:ME-01.stat_xp")}
          icon="Lightning"
        />
        <StatTile
          value={String(lessons)}
          label={t("me_money:ME-01.stat_lessons")}
          icon="BookBookmark"
        />
      </div>

      {pet && (
        <PetLine
          pet={{ species: pet.species as "cat" | "dog" }}
          petName={pet.name}
          text={
            guest
              ? t("me_money:ME-01.pet_line_guest")
              : t("me_money:ME-01.pet_line_default", { name: profile?.display_name ?? "" })
          }
        />
      )}

      {(pet || plant) && (
        <div className="grid grid-cols-2 gap-3">
          {pet && (
            <Card
              tone="tint"
              onPress={() => void navigate({ to: "/me/pet" })}
              accessibilityLabel={t("me_money:ME-04.title", { pet: pet.name })}
              testID="me-pet"
            >
              <span className="flex flex-col items-start gap-2">
                <PetAvatar species={pet.species as "cat" | "dog"} size={72} />
                <Text variant="heading">{pet.name}</Text>
              </span>
            </Card>
          )}
          {plant && (
            // Tappable (and warning-tinted) only when the plant needs reviving; otherwise a flat
            // streak-tint panel with no press, hover or shadow, so it never looks like a button.
            <Card
              className={cx("shadow-none!", revive ? "bg-warning-tint!" : "bg-streak-tint!")}
              onPress={revive ? () => void navigate({ to: "/me/revival" }) : undefined}
              testID="me-plant"
            >
              <span className="flex flex-col items-start gap-2">
                <PlantView stage={plant.stage} health={plant.health} size={72} decorative />
                <Text variant="heading">{t("me_money:ME-01.plant_card")}</Text>
                <Text variant="caption" tone="muted">
                  {t(STAGE[plant.stage])}
                </Text>
              </span>
            </Card>
          )}
        </div>
      )}

      <Card
        tone={pro ? "tint" : "surface"}
        onPress={() =>
          void navigate(pro ? { to: "/me/plan" } : { to: "/pro", search: { source: "me_card" } })
        }
        testID="me-pro-card"
      >
        <span className="flex items-center gap-3">
          <Icon name="Diamond" color="primary" weight="fill" />
          <Text variant="heading" className="flex-1">
            {pro && ent?.pro_until
              ? ent.cancel_at_period_end
                ? t("me_money:ME-01.pro_card_ending", { date: formatDate(ent.pro_until, locale) })
                : t("me_money:ME-01.pro_card_pro", { date: formatDate(ent.pro_until, locale) })
              : introEligible
                ? t("me_money:ME-01.pro_card_eligible", pv)
                : t("me_money:ME-01.pro_card_not_eligible", pv)}
          </Text>
          <Icon name="CaretRight" color="inkMuted" />
        </span>
      </Card>

      <SettingsGroup>
        <SettingsRow
          title={t("me_money:WEB-09.quests_row")}
          icon="Star"
          onPress={() => void navigate({ to: "/me/quests" })}
          testID="me-quests"
        />
        <SettingsRow
          title={t("me_money:WEB-09.shop_row")}
          icon="Diamond"
          value={wallet ? t("me_money:ME-17.balance", { n: wallet.gems }) : undefined}
          onPress={() => void navigate({ to: "/me/shop" })}
          testID="me-shop"
        />
      </SettingsGroup>

      <SettingsGroup title={t("me_money:ME-01.learning_group")}>
        <SettingsRow
          title={t("me_money:ME-01.my_memory")}
          icon="Brain"
          value={t("me_money:ME-01.my_memory_caption", { n: queue?.cards.length ?? 0 })}
          onPress={() => void navigate({ to: "/review" })}
          testID="me-memory"
        />
        <SettingsRow
          title={t("memory_labs:MEM-07.title")}
          icon="Cards"
          onPress={() => void navigate({ to: "/memory/decks" })}
          testID="me-decks"
        />
        <SettingsRow
          title={t("memory_labs:MEM-12.title")}
          icon="MapPin"
          onPress={() => void navigate({ to: "/memory/palaces" })}
          testID="me-palaces"
        />
        <SettingsRow
          title={t("memory_labs:MEM-25.title")}
          icon="Target"
          onPress={() => void navigate({ to: "/memory/insights" })}
          testID="me-insights"
        />
        <SettingsRow
          title={t("memory_labs:MEM-28.title")}
          icon="Timer"
          onPress={() => void navigate({ to: "/focus" })}
          testID="me-focus"
        />
        <SettingsRow
          title={t("me_money:SET-01.notifications")}
          icon="Bell"
          onPress={() => void navigate({ to: "/me/notifications" })}
        />
        <SettingsRow
          title={t("me_money:SET-01.title")}
          icon="Gear"
          onPress={() => void navigate({ to: "/me/settings" })}
          testID="me-settings"
        />
      </SettingsGroup>

      <SoftPromptSheet open={prompt} reason="save_progress" onClose={() => setPrompt(false)} />
    </div>
  );
}
