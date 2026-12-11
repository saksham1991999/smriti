/**
 * AUTH-26 "Add a child", then the AUTH-20 child variant, in Parent mode: the signed-in parent makes a
 * managed account for a child under 13 (`POST /v1/guardian/children`). The API takes the first name,
 * an age group (class 1 to 5 is under 10, class 6 to 8 is 10 to 12) and the parent's consent: the
 * AUTH-20 declaration, the notice version and the scopes they allow (DPDP; method parent_created).
 * Nothing is kept on this device. The child uses it on their own phone (AUTH-25).
 */
import { useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { newIdempotencyKey, unwrap } from "@smriti/api-client";
import type { MessageKey } from "@smriti/i18n/core";
import { Button, ChoiceChips, Icon, Illustration, OptionCard, Sheet, Switch, Text, TextField, useUI } from "@smriti/ui-web";
import { useServices } from "../../../boot/context";
import { CONSENT_NOTICE_VERSION, SCOPES, bandForClass, createManagedChild, guardianProblem, type GuardianProblem, type Scope } from "../../../lib/guardian";
import { useI18n } from "../../../lib/i18n";
import { useOnline } from "../../../lib/network";
import { useParentLock, useW3 } from "../../../lib/parent";
import { useParentClient } from "../../../lib/parentSession";
import { toast } from "../../../lib/toast";
import { Page } from "../shared/Page";
import { Guarded } from "./Parent";

/** auth.md AUTH-26: the class picker offers class 1 to 8 (a managed account is for under-13s). */
const CLASSES = [1, 2, 3, 4, 5, 6, 7, 8] as const;
const NAME_MAX = 20;
const SCOPE_ICON = { account: "CloudCheck", social: "UsersThree", community: "Cards", voice: "SpeakerHigh", uploads: "CloudArrowUp" } as const;

const PROBLEM: Partial<Record<GuardianProblem, MessageKey>> = {
  is_learner: "auth:WEB-07.is_learner_no_name",
  is_minor: "auth:WEB-07.is_minor",
  identity_required: "auth:WEB-07.identity_required",
  notice_outdated: "auth:AUTH-20.notice_changed",
  rate_limited: "auth:AUTH-30.too_many_line",
  offline: "auth:AUTH-30.offline_line",
};

const httpsOnly = (u: string | null | undefined) => {
  try {
    return u && new URL(u).protocol === "https:" ? u : null;
  } catch {
    return null;
  }
};

export const AddChild = () => (
  <Guarded>
    <AddChildScreen />
  </Guarded>
);

function AddChildScreen() {
  const s = useServices();
  const pc = useParentClient();
  const { t, locale } = useI18n();
  const w3 = useW3();
  const { altFor } = useUI();
  const navigate = useNavigate();
  const online = useOnline();
  const queryClient = useQueryClient();
  const guardianName = useParentLock((x) => x.name);
  const [step, setStep] = useState<"details" | "consent">("details");
  const [name, setName] = useState("");
  const [classNo, setClassNo] = useState<number | null>(null);
  const [on, setOn] = useState<Set<Scope>>(() => new Set());
  const [declared, setDeclared] = useState(false);
  const [never, setNever] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<GuardianProblem | null>(null);
  const key = useRef<{ body: string; key: string } | null>(null);
  const notice = useQuery({
    queryKey: ["guardian", "consent-notice", locale],
    enabled: step === "consent",
    retry: false,
    queryFn: () => unwrap(pc.GET("/v1/guardian/consent-notice", { params: { query: { locale } } }), pc),
  });

  const first = name.trim();
  const band = classNo === null ? null : bandForClass(classNo);
  const back = () => void navigate({ to: "/parent" });
  // Voice is never on for little learners (auth flow §6.11), so its row is not offered to them.
  const rows = SCOPES.filter((x) => !(x === "voice" && band === "u10"));
  const noticeUrl = httpsOnly(notice.data?.url);
  const noticeReady = Boolean(notice.data && !notice.isFetching && !notice.isError && (!notice.data.version || (notice.data.published && noticeUrl)));

  const create = async () => {
    if (!band || !declared || !noticeReady || busy) return;
    const body = {
      first_name: first,
      age_band: band,
      scopes: ["account", ...rows.filter((x) => x !== "account" && on.has(x))] as Scope[],
      declaration: true as const,
      notice_version: notice.data?.version ?? CONSENT_NOTICE_VERSION,
      locale,
    };
    // One key per body: a retry of the same answer never makes a second child.
    const json = JSON.stringify(body);
    if (key.current?.body !== json) key.current = { body: json, key: newIdempotencyKey() };
    setBusy(true);
    setProblem(null);
    try {
      const child = await createManagedChild(pc, body, key.current.key);
      s.analytics.track("child_profile_created", { adopted_guest: false, class_band: band });
      toast.show(t("auth:AUTH-26.created_toast", { child_name: child.first_name }), { icon: "CheckCircle" });
      await queryClient.invalidateQueries({ queryKey: ["parent"] });
      back();
    } catch (err) {
      const p = guardianProblem(err);
      if (p === "notice_outdated") {
        setDeclared(false);
        void notice.refetch();
      }
      s.logger.warn("guardian.child_create_failed", { code: p });
      setProblem(p);
    } finally {
      setBusy(false);
    }
  };

  if (step === "details")
    return (
      <Page
        title={t("auth:AUTH-26.title")}
        onBack={back}
        testID="auth-26"
        footer={<Button label={t("auth:AUTH-26.create")} disabled={!first || classNo === null || !online} onPress={() => setStep("consent")} testID="auth-26-create" />}
      >
        <div className="flex overflow-hidden rounded-card-large bg-primary-tint">
          <Illustration name="scene-grown-up-first" alt={altFor("scene-grown-up-first")} fit="cover" className="h-[140px] w-full" />
        </div>
        {/* The bar carries the title; the heading names the audience change (AUTH-26 kicker), in full. */}
        <h1 className="m-0 text-title">{t("auth:AUTH-24.kicker")}</h1>
        <TextField label={t("auth:AUTH-26.name_label")} hint={t("auth:AUTH-26.name_hint")} value={name} maxLength={NAME_MAX} onChange={(v) => setName(v.replace(/\s{2,}/g, " "))} testID="auth-26-name" />
        <ChoiceChips
          label={t("auth:AUTH-26.class_label")}
          options={CLASSES.map((n) => ({ value: String(n), label: t("auth:AUTH-26.class_chip", { n }) }))}
          value={classNo === null ? [] : [String(classNo)]}
          onChange={([v]) => setClassNo(v ? Number(v) : null)}
          testID="auth-26-class"
        />
        <p className="m-0 flex items-start gap-2 text-caption text-ink-muted">
          <Icon name="LockSimple" size={16} className="mt-0.5 shrink-0" />
          {w3("AUTH-26.stored_band")}
        </p>
      </Page>
    );

  return (
    <Page title={t("auth:AUTH-26.title")} onBack={() => setStep("details")} testID="auth-20-child">
      <h1 className="m-0 text-title">{t("auth:AUTH-20.title", { first_name: first })}</h1>
      {guardianName && <Text tone="muted">{t("auth:AUTH-20.signed_in_as", { guardian_first_name: guardianName })}</Text>}
      <ul className="m-0 flex list-none flex-col rounded-card bg-surface p-0 shadow-card" aria-label={t("auth:AUTH-20.title", { first_name: first })}>
        {rows.map((x) => {
          const title = x === "social" ? w3("AUTH-26.social_managed") : t(`auth:AUTH-20.row_${x}.1` as MessageKey);
          const line = t(`auth:AUTH-20.row_${x}.2` as MessageKey);
          return (
            <li key={x} className="flex min-h-[72px] items-center gap-3 border-b border-line px-4 py-3 last:border-b-0" data-testid={`auth-20-child-${x}`}>
              <Icon name={SCOPE_ICON[x]} color="primary" />
              <span className="flex min-w-0 flex-1 flex-col">
                <Text variant="label">{title}</Text>
                <Text variant="label" tone="muted" className="font-medium">
                  {line}
                </Text>
              </span>
              {x === "account" ? (
                <span className="flex shrink-0 items-center gap-1 text-label font-bold text-primary-text">
                  <Icon name="Check" size={16} />
                  {t("auth:AUTH-20.needed_chip")}
                </span>
              ) : (
                <Switch
                  checked={on.has(x)}
                  hideLabel
                  label={`${title}. ${line}`}
                  disabled={busy}
                  onCheckedChange={(v) =>
                    setOn((prev) => {
                      const next = new Set(prev);
                      if (v) next.add(x);
                      else next.delete(x);
                      return next;
                    })
                  }
                  testID={`auth-20-child-switch-${x}`}
                />
              )}
            </li>
          );
        })}
      </ul>
      <OptionCard kind="choice" multiple label={t("auth:AUTH-20.declaration", { first_name: first })} state={declared ? "selected" : "idle"} onPress={() => setDeclared((v) => !v)} testID="auth-20-child-declaration" />
      <div className="flex flex-wrap gap-2">
        {notice.data?.published && noticeUrl && (
          <a href={noticeUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-touch items-center rounded-button px-2 text-label text-primary-text underline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-primary">
            {t("auth:AUTH-20.notice_link")}
          </a>
        )}
        <Button variant="ghost" size="sm" label={t("auth:AUTH-20.never_link")} onPress={() => setNever(true)} testID="auth-20-child-never" />
      </div>
      <Text variant="caption" tone="muted">
        {t("auth:AUTH-20.change_later")}
      </Text>
      {(notice.isError || (notice.data?.version && (!notice.data.published || !noticeUrl))) && (
        <div role="alert" className="flex flex-col items-start gap-2">
          <Text tone="error">{t("auth:AUTH-20.notice_unavailable")}</Text>
          <Button variant="ghost" size="sm" label={t("auth:AUTH-30.try_again")} onPress={() => void notice.refetch()} />
        </div>
      )}
      {problem && (
        <p role="alert" className="m-0 flex items-start gap-2 text-body text-error-text" data-testid="auth-20-child-problem">
          <Icon name="WarningCircle" size={20} className="mt-0.5 shrink-0" />
          {t(PROBLEM[problem] ?? "auth:AUTH-30.our_side_line")}
        </p>
      )}
      <div className="flex flex-col gap-2 min-[600px]:flex-row-reverse min-[600px]:justify-start">
        <Button label={t("auth:AUTH-20.agree")} loading={busy} disabled={!declared || !online || !noticeReady} onPress={() => void create()} className="min-[600px]:w-auto min-[600px]:px-8" testID="auth-20-child-agree" />
        <Button label={t("auth:AUTH-20.no_thanks")} variant="ghost" disabled={busy} onPress={back} className="min-[600px]:w-auto" testID="auth-20-child-decline" />
      </div>
      <Sheet open={never} onOpenChange={setNever} title={t("auth:AUTH-20.never_link")} height="40">
        <Text>{t("auth:AUTH-20.never_list_sheet")}</Text>
      </Sheet>
    </Page>
  );
}
