/**
 * PAY-17 Pay for a child, the web link page (me-money PAY-17, §5.12). A parent opens the link that a
 * 13 to 17 year old made in PAY-03 [Send to my parent] and pays for the child's Pro with no sign-in.
 * It shows only what the API returns (first name, pet, price, link status); prices are never typed in.
 * No analytics here: the payer has no account on this page and the account is a minor's (AGENTS.md 8).
 */
import { useEffect, useState, type ReactNode } from "react";
import { useParams } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Icon, PetView, Sheet, Spinner, Text, cx, PageMain } from "@smriti/ui-web";
// Below 48 px the mark drops its rays: the favicon version (DESIGN.md §12, brand/logo/README.md).
import faviconMark from "../../../../../brand/logo/svg/smriti-favicon.svg?url";
import { useServices } from "../../boot/context";
import { devApprovePayLink, isMissing, payLinkKey, payWithRazorpay, startPayLink, usePayLink, w4Text, type W4Key } from "../../lib/childPay";
import { formatDate, rupees, useI18n } from "../../lib/i18n";
import { useOnline } from "../../lib/network";
import { toast } from "../../lib/toast";
import { errorCode } from "../phase2/shared/errors";

type Mood = "curious" | "excited" | "proud" | "sadButHopeful";
type Phase = "idle" | "starting" | "approve" | "confirming" | "pending" | "done";

/** The first three PAY-01 benefits (PAY-17 layout 3), with their PAY-01 Phosphor icons. */
const BENEFITS = [
  ["BookBookmark", "me_money:PAY-01.benefit_deep_dives"],
  ["Barbell", "me_money:PAY-01.benefit_practice"],
  ["Exam", "me_money:PAY-01.benefit_mocks"],
] as const;

/** Sentence case after the "your child" fallback ("Done! Your child has Pro."); Hindi has no case. */
const cap = (s: string) => s.replace(/(^|[.!?] )(\p{Ll})/gu, (_, a: string, b: string) => a + b.toUpperCase());
function nextMonth(): Date {
  const d = new Date();
  d.setMonth(d.getMonth() + 1);
  return d;
}

/** The centred 560 px card (PAY-17 "Web"), the pet band on top, and a language switch for the parent. */
function Frame({ pet, header, state, live, children }: { pet: { species: "cat" | "dog"; mood: Mood; alt?: string }; header?: string; state: string; live?: string; children: ReactNode }) {
  const s = useServices();
  const { locale, setLocale } = useI18n();
  const other = locale === "hi" ? "en" : "hi";
  const latinName = !/[\u0900-\u097F]/.test(s.variant.appName[locale]);
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[560px] flex-col gap-4 px-4 py-6 md:justify-center" data-testid="pay-17" data-state={state}>
      <header className="flex min-h-12 items-center gap-2">
        <img src={faviconMark} width={28} height={28} alt="" aria-hidden className="shrink-0" />
        {/* A Latin wordmark keeps its Latin font and line box on the Hindi page, so it lines up with the language button (DESIGN.md §12). */}
        <span lang={latinName ? "en" : undefined} className={cx("flex-1 text-label text-ink", latinName && "font-sans leading-5")}>
          {s.variant.appName[locale]}
        </span>
        <Button variant="ghost" size="sm" label={w4Text(locale, "PAY-17.language")} onPress={() => setLocale(other)} buttonProps={{ lang: other }} testID="pay-17-language" />
      </header>
      <PageMain id="main" className="overflow-hidden rounded-card-large bg-surface shadow-card">
        <div className="flex items-end gap-3 bg-primary-tint px-5 pt-4">
          <PetView species={pet.species} mood={pet.mood} size={112} alt={pet.alt} decorative={!pet.alt} />
          {header && (
            <Text variant="label" className="min-w-0 pb-5">
              {header}
            </Text>
          )}
        </div>
        <div className="flex flex-col gap-4 p-5">{children}</div>
        {/* Kept mounted across states, so "confirming" and "done" are read out when they happen. */}
        <p className="sr-only" aria-live="polite">
          {live}
        </p>
      </PageMain>
    </div>
  );
}

export function ChildPay() {
  const { token } = useParams({ strict: false }) as { token: string };
  const s = useServices();
  const qc = useQueryClient();
  const { t, locale } = useI18n();
  const online = useOnline();
  const [phase, setPhase] = useState<Phase>("idle");
  // The test checkout's subscription, for the local approve step.
  const [testSub, setTestSub] = useState<string | null>(null);
  const link = usePayLink(s.client, token, phase === "confirming");
  const v = link.data;
  // Pro follows Razorpay's webhook: while confirming, the link turns "already_pro" (test mode) or "paid".
  const landed = (phase === "confirming" || phase === "pending") && (v?.status === "paid" || v?.status === "already_pro");
  const w4 = (key: W4Key, values?: Record<string, string>) => w4Text(locale, key, values);
  const brand = s.variant.appName[locale];

  // PAY-08: the webhook usually lands in seconds; after a minute the parent can check again.
  useEffect(() => {
    if (phase !== "confirming") return;
    const id = setTimeout(() => setPhase("pending"), 60_000);
    return () => clearTimeout(id);
  }, [phase]);

  const pay = async () => {
    setPhase("starting");
    try {
      const co = await startPayLink(s.client, token);
      // The local FakeRazorpay: a test approve step instead of Razorpay's frame (as PAY-06).
      if (co.key_id === "rzp_test_fake") {
        setTestSub(co.subscription_id);
        return setPhase("approve");
      }
      const out = await payWithRazorpay(s.client, token, co, {
        name: brand,
        description: t("me_money:PAY-07.description_sent_to_razorpay"),
        color: getComputedStyle(document.documentElement).getPropertyValue("--sm-primary").trim(),
      });
      if (!out) {
        toast.show(t("me_money:PAY-07.closed_toast"));
        return setPhase("idle");
      }
      qc.setQueryData(payLinkKey(token), out);
      setPhase("done");
    } catch (e) {
      const code = errorCode(e);
      // Expired, used, or Pro already on: the page shows that state from the server.
      if (code === "link_expired" || code === "link_used" || code === "already_pro") void link.refetch();
      else toast.show(code === "invalid_signature" ? t("me_money:WEB-05.payment_failed") : t("learn:WEB-01.load_error"), { tone: "error" });
      setPhase("idle");
    }
  };

  // Test checkout only: the API plays the activation webhook, then the link shows Pro.
  const approve = async () => {
    setPhase("confirming");
    if (testSub) await devApprovePayLink(s.fetch, s.env.API_BASE_URL, token, testSub).catch(() => undefined);
    void link.refetch();
  };

  if (!v) {
    const missing = link.isError && isMissing(link.error);
    return (
      <Frame pet={{ species: "cat", mood: link.isError ? "sadButHopeful" : "curious" }} state={link.isError ? (missing ? "not_found" : "error") : "loading"}>
        {link.isError ? (
          <>
            <Text variant="heading" heading as="h1">
              {missing ? w4("PAY-17.not_found") : t("learn:WEB-01.load_error")}
            </Text>
            {!missing && <Button variant="secondary" label={t("learn:WEB-01.retry")} onPress={() => void link.refetch()} testID="pay-17-retry" />}
          </>
        ) : (
          <span className="grid place-items-center py-10">
            <Spinner label={t("learn:WEB-01.loading")} />
          </span>
        )}
      </Frame>
    );
  }

  const child = v.child_first_name || w4("PAY-17.your_child");
  const species = v.pet?.species ?? "cat";
  const pet = (mood: Mood) => ({ species, mood, alt: v.pet ? w4("PAY-17.pet_alt", { child, pet: v.pet.name }) : undefined });
  const header = cap(t("me_money:PAY-17.header", { child, brand }));
  const manage = (
    <Text variant="caption" tone="muted">
      {w4("PAY-17.manage_link", { child, brand })}
    </Text>
  );

  if (phase === "done" || landed || v.status === "paid")
    return (
      <Frame pet={pet("excited")} header={header} state="done" live={cap(t("me_money:PAY-17.parent_done", { child }))}>
        <Text variant="title" heading as="h1" testID="pay-17-done">
          {cap(t("me_money:PAY-17.parent_done", { child }))}
        </Text>
        {manage}
      </Frame>
    );

  if (v.status !== "open") {
    const line =
      v.status === "already_pro"
        ? cap(t("me_money:PAY-17.already_pro", { child }))
        : v.status === "expired"
          ? t("me_money:PAY-17.link_expired", { child })
          : w4("PAY-17.cancelled", { child });
    return (
      <Frame pet={pet(v.status === "already_pro" ? "proud" : "sadButHopeful")} header={header} state={v.status}>
        <Text variant="heading" heading as="h1">
          {line}
        </Text>
      </Frame>
    );
  }

  if (phase === "confirming" || phase === "pending")
    return (
      <Frame pet={pet("curious")} header={header} state={phase} live={t("me_money:PAY-08.title")}>
        <span className="flex items-center gap-3">
          {phase === "confirming" && <Spinner />}
          <Text variant="heading" heading as="h1">
            {t("me_money:PAY-08.title")}
          </Text>
        </span>
        <Text tone="muted">{t("me_money:PAY-08.pet_line")}</Text>
        {phase === "pending" && <Button variant="secondary" label={t("me_money:PAY-08.check_again")} onPress={() => setPhase("confirming")} testID="pay-17-check" />}
      </Frame>
    );

  const today = v.amount_today_paise;
  const then = v.then_paise;
  const pv = { intro_price: today === null ? "…" : rupees(today, locale), price: then === null ? "…" : rupees(then, locale) };
  const monthly = v.plan === "monthly";
  const price = !monthly ? w4("PAY-17.price_yearly", pv) : v.intro ? t("me_money:PAY-17.price_eligible", pv) : t("me_money:PAY-17.price_not_eligible", pv);
  // Price block (DESIGN.md §5): the price in `display`; with an intro offer, today's price, then the full line in `body`.
  const big = monthly && v.intro ? pv.intro_price : price;
  return (
    <Frame pet={pet("curious")} header={header} state="open">
      <span className="flex flex-col gap-1">
        <Text variant="title" heading as="h1">
          {t("me_money:PAY-17.title", { child })}
        </Text>
        <Text variant="display" as="p" className="tabular-nums" testID="pay-17-price">
          {big}
        </Text>
        {big !== price && <Text className="tabular-nums">{price}</Text>}
      </span>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {BENEFITS.map(([icon, key]) => (
          <li key={key} className="flex items-center gap-3">
            <Icon name={icon} color="primaryText" />
            <Text>{t(key)}</Text>
          </li>
        ))}
      </ul>
      {manage}
      {!online && (
        <Text variant="caption" tone="muted">
          {t("me_money:PAY-01.offline")}
        </Text>
      )}
      <Button label={t("me_money:PAY-17.continue")} onPress={() => void pay()} loading={phase === "starting"} disabled={!online || today === null || then === null} testID="pay-17-cta" />
      <Text variant="caption" tone="muted">
        {monthly && (v.intro ? t("me_money:PAY-01.fine_print_web", { ...pv, date: formatDate(nextMonth(), locale), brand }) : t("me_money:PAY-01.fine_print_not_eligible_web", { ...pv, brand }))} {t("me_money:PAY-01.gst_flagged")}
      </Text>
      <Text variant="caption" tone="muted" testID="pay-17-link-note">
        {t("me_money:PAY-17.link_note", { child, time: formatDate(v.expires_at, locale, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) })}
      </Text>
      <Sheet open={phase === "approve"} onOpenChange={(o) => !o && setPhase("idle")} title={t("learn:WEB-01.fake_pay_title")} description={t("learn:WEB-01.fake_pay_body")} testID="fake-pay">
        <div className="flex flex-col gap-3 pb-2">
          <Button label={t("learn:WEB-01.fake_pay_approve")} onPress={() => void approve()} testID="fake-pay-approve" />
          <Button
            variant="secondary"
            label={t("learn:WEB-01.fake_pay_decline")}
            onPress={() => {
              toast.show(t("me_money:WEB-05.payment_failed"), { tone: "error" });
              setPhase("idle");
            }}
            testID="fake-pay-decline"
          />
        </div>
      </Sheet>
    </Frame>
  );
}
