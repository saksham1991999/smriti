/**
 * AUTH-01 (soft sign-in sheet) and the shared Google step. Locally (AUTH_MODE=dev) the Google
 * button opens a test-email form that stands in for Google (WEB-01 dev sign-in); the same
 * `connectGoogle` runs either way.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useAppStore } from "@smriti/app-core/react";
import { AuthError, type MergeOutcome } from "@smriti/app-core";
import { ApiError } from "@smriti/api-client";
import type { MessageKey } from "@smriti/i18n";
import {
  Button,
  GoogleButton,
  Icon,
  Illustration,
  PetLine,
  Sheet,
  StatTile,
  Text,
  TrustLine,
} from "@smriti/ui-web";
import { useServices } from "../boot/context";
import { connectGoogle, signInErrorCode, type ConnectOutcome } from "../lib/auth";
import { parts, useI18n } from "../lib/i18n";
import { useOnline } from "../lib/network";
import { ageBandFrom, useOnboarding } from "../lib/onboarding";
import { toast } from "../lib/toast";
import { mergeAddedSomething, mergeResult, useMergeNotice } from "../lib/merge";
import type { GoogleIdentity } from "../lib/googleIdentity";
import { TextField } from "./Field";
import { GoogleIdButton } from "./GoogleIdButton";

export type SoftReason =
  | "lesson_3"
  | "streak_day_2"
  | "web_storage_risk"
  | "save_progress"
  | "leaderboard";

/** The student's age band: the server's, else from onboarding answers. */
export function useAgeBand() {
  const server = useAppStore((s) => s.profile?.age_band ?? null);
  const d = useOnboarding();
  return server ?? ageBandFrom(d);
}

/** AUTH-30: what went wrong at sign-in, from the error (codes only; nothing else is shown or logged). */
export type SignInProblemKind = "offline" | "network" | "too_many" | "paused" | "our_side";

export function signInProblem(err: unknown): { kind: SignInProblemKind; trace: string | null } {
  if (typeof navigator !== "undefined" && !navigator.onLine)
    return { kind: "offline", trace: null };
  if (err instanceof AuthError) {
    if (err.code === "network") return { kind: "network", trace: null };
    if (err.code === "rate_limited") return { kind: "too_many", trace: null };
    if (err.code === "user_banned") return { kind: "paused", trace: null };
    return { kind: "our_side", trace: null };
  }
  if (err instanceof ApiError) {
    if (err.status === 429) return { kind: "too_many", trace: null };
    if (err.code === "account_paused" || err.code === "user_banned")
      return { kind: "paused", trace: null };
    const trace =
      typeof err.problem.trace_id === "string" ? err.problem.trace_id.slice(0, 8) : null;
    return { kind: "our_side", trace };
  }
  return { kind: "network", trace: null };
}

/** AUTH-30, in place of the Google button: one title, one line, one action and [Back]. */
export function SignInProblem({
  kind,
  trace,
  onRetry,
  onBack,
  guardian,
}: {
  kind: SignInProblemKind;
  trace?: string | null;
  onRetry: () => void;
  onBack?: () => void;
  guardian?: boolean;
}) {
  const { t } = useI18n();
  const pet = useAppStore((x) => x.pet);
  const titles: Record<SignInProblemKind, [string, string]> = {
    offline: ["offline_title", "offline_line"],
    network: ["network_title", "network_line"],
    too_many: ["too_many_title", "too_many_line"],
    paused: ["paused_title", "paused_line"],
    our_side: ["our_side_title", "our_side_line"],
  };
  const [title, line] = titles[kind];
  return (
    <div className="flex flex-col gap-3 text-start" data-testid="auth-30" data-kind={kind}>
      {guardian || !pet ? (
        <Icon name={kind === "offline" ? "WifiSlash" : "Warning"} size={32} color="inkMuted" />
      ) : (
        <PetLine
          pet={{ species: pet.species === "dog" ? "dog" : "cat", mood: "curious" }}
          petName={pet.name}
          text={t("auth:AUTH-30.pet_line")}
        />
      )}
      <div role="alert" className="flex flex-col gap-1">
        <Text variant="heading">{t(`auth:AUTH-30.${title}` as MessageKey)}</Text>
        <Text tone="muted">{t(`auth:AUTH-30.${line}` as MessageKey)}</Text>
      </div>
      {kind !== "paused" && (
        <Button
          label={t("auth:AUTH-30.try_again")}
          onPress={onRetry}
          disabled={kind === "offline"}
          testID="auth-30-retry"
        />
      )}
      {onBack && (
        <Button
          variant="ghost"
          label={t("auth:AUTH-30.back")}
          onPress={onBack}
          testID="auth-30-back"
        />
      )}
      {trace && (
        <Text variant="caption" tone="muted">
          {t("learn:LES-11.code", { trace_short: trace })}
        </Text>
      )}
    </div>
  );
}

/**
 * Google, then (dev only) the test-email form that stands in for it. `onIdentity` does the
 * sign-in; an error it throws shows AUTH-30 in place of the buttons, an error string it returns
 * shows under the form (the guardian checks on AUTH-19/22).
 */
export function GoogleIdentityStep({
  onIdentity,
  onCancel,
  guardian,
  disabled,
}: {
  onIdentity: (identity: GoogleIdentity) => Promise<string | null | void>;
  onCancel?: () => void;
  guardian?: boolean;
  disabled?: boolean;
}) {
  const s = useServices();
  const { t, locale } = useI18n();
  const online = useOnline();
  const [form, setForm] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ kind: SignInProblemKind; trace: string | null } | null>(
    null,
  );
  const dev = s.env.AUTH_MODE === "dev";

  const deliver = async (identity: GoogleIdentity) => {
    setBusy(true);
    setError(null);
    try {
      const msg = await onIdentity(identity);
      if (msg) setError(msg);
    } catch (err) {
      s.logger.warn("auth.connect_failed", { code: signInErrorCode(err) });
      // Dev sign-in: a 422 is the typed email or name failing validation, so say so under the form.
      if (dev && (err instanceof AuthError || err instanceof ApiError) && err.status === 422) setError(t("learn:WEB-01.dev_email_error"));
      else setProblem(signInProblem(err));
    } finally {
      setBusy(false);
      setAttempt((n) => n + 1);
    }
  };
  const submit = async () => {
    // The API's own pattern (DevGoogleRequest), so a typo shows here instead of as a 422.
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) {
      setError(t("learn:WEB-01.dev_email_error"));
      return;
    }
    await deliver({ email: email.trim(), name: name.trim() || email.split("@")[0] || "Student" });
  };

  if (!online)
    return (
      <SignInProblem
        kind="offline"
        onRetry={() => undefined}
        onBack={onCancel}
        guardian={guardian}
      />
    );
  if (problem)
    return (
      <SignInProblem
        kind={problem.kind}
        trace={problem.trace}
        guardian={guardian}
        onRetry={() => {
          setProblem(null);
          if (dev) void submit();
        }}
        onBack={() => {
          setProblem(null);
          setForm(false);
        }}
      />
    );
  if (!form && !dev) {
    // No client id in this build: no Google button at all, rather than an error with a dead retry.
    if (!s.env.GOOGLE_WEB_CLIENT_ID) return null;
    return (
      <div className="flex flex-col gap-2">
        <GoogleIdButton
          key={attempt}
          clientId={s.env.GOOGLE_WEB_CLIENT_ID}
          locale={locale}
          disabled={Boolean(disabled || busy)}
          onClick={() => s.analytics.track("auth_provider_tapped", { provider: "google", flow: "button" })}
          onCredential={(credential) => void deliver({ email: "", name: "", credential })}
          onError={() => setProblem({ kind: "our_side", trace: null })}
        />
        {error && <p role="alert" className="m-0 text-body text-error-text">{error}</p>}
      </div>
    );
  }
  if (!form)
    return (
      <GoogleButton
        platform="web"
        disabled={disabled}
        onPress={() => {
          s.analytics.track("auth_provider_tapped", { provider: "google", flow: "button" });
          // Each opening starts empty, not with the last attempt's values.
          setEmail("");
          setName("");
          setError(null);
          setForm(true);
        }}
        testID="google-button"
      />
    );
  return (
    <form
      className="flex flex-col gap-3 rounded-card bg-surface-sunken p-4 text-start"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      data-testid="dev-sign-in"
      aria-labelledby="dev-sign-in-title"
    >
      <Text variant="heading" heading id="dev-sign-in-title">
        {t("learn:WEB-01.dev_sign_in_title")}
      </Text>
      <Text variant="caption" tone="muted">
        {t("learn:WEB-01.dev_sign_in_body")}
      </Text>
      <TextField
        label={t("learn:WEB-01.dev_email")}
        type="email"
        autoComplete="off"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        error={error}
        testID="dev-email"
      />
      <TextField
        label={t("learn:WEB-01.dev_name")}
        autoComplete="off"
        value={name}
        onChange={(e) => setName(e.target.value)}
        testID="dev-name"
      />
      <Button
        label={busy ? t("auth:AUTH-04.signing_in") : t("learn:WEB-01.dev_submit")}
        loading={busy}
        disabled={busy || disabled}
        onPress={() => void submit()}
        testID="dev-submit"
      />
      {onCancel && (
        <Button label={t("auth:AUTH-02.back")} variant="ghost" onPress={() => setForm(false)} />
      )}
    </form>
  );
}

/** The student's Google step: link, merge or sign in (`connectGoogle`), then `onDone`. */
export function GoogleStep({
  reason,
  onDone,
  onCancel,
}: {
  reason: string;
  onDone: (o: ConnectOutcome) => void;
  onCancel?: () => void;
}) {
  const s = useServices();
  const { t } = useI18n();
  const [identity, setIdentity] = useState<GoogleIdentity | null>(null);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [guardian, setGuardian] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const finishedMerge = useRef<string | null>(null);

  const finish = useCallback((result: Extract<MergeOutcome, { status: "done" }>) => {
    if (finishedMerge.current === result.mergeId) return;
    finishedMerge.current = result.mergeId;
    void s.merge.acknowledge(result.mergeId).catch(() => undefined);
    s.analytics.track("auth_linked", { provider: "google", path: "merge", reason });
    onDone({ path: "merge", merge: mergeResult(result.mergeId, { status: "done", stats: result.stats }) });
  }, [onDone, reason, s]);

  useEffect(() => {
    let active = true;
    const completed = (event: Event) => {
      const result = (event as CustomEvent<MergeOutcome>).detail;
      if (result?.status === "done") finish(result);
    };
    window.addEventListener("smriti:merge-completed", completed);
    void s.merge.hasPending().then(async (pending) => pending ? s.merge.recover() : s.merge.completed()).then((result) => {
      if (!active || !result) return;
      if (result.status === "done") finish(result);
      else if (result.status === "guardian") setGuardian(true);
      else if (result.status === "pending" || result.status === "failed") setWaiting(true);
    }).catch(() => undefined);
    const needsGuardian = () => { setWaiting(false); setGuardian(true); };
    window.addEventListener("smriti:merge-guardian", needsGuardian);
    return () => { active = false; window.removeEventListener("smriti:merge-guardian", needsGuardian); window.removeEventListener("smriti:merge-completed", completed); };
  }, [s, finish]);

  const beginMerge = async () => {
    if (!identity) return;
    setBusy(true);
    setError(null);
    try {
      const result = await s.merge.begin(identity);
      if (result.status === "done") finish(result);
      else if (result.status === "guardian") setGuardian(true);
      else setWaiting(true);
    } catch (err) {
      if (await s.merge.hasPending()) setWaiting(true);
      else setError(err instanceof AuthError && err.message === "browser lock unavailable"
        ? t("auth:AUTH-07.browser_unavailable") : t("learn:WEB-01.load_error"));
    } finally {
      setBusy(false);
    }
  };

  const guardianChoice = async (convert: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const result = convert ? await s.merge.confirmGuardian() : await s.merge.cancelGuardian();
      if (result.status === "done") finish(result);
      else if (result.status === "guardian") setGuardian(true);
      else if (result.status === "none") { setGuardian(false); setIdentity(null); setWaiting(false); }
      else { setGuardian(false); setWaiting(true); }
    } catch {
      setError(t("learn:WEB-01.load_error"));
    } finally {
      setBusy(false);
    }
  };

  if (identity || waiting || guardian) return (
    <div className="flex flex-col gap-3" data-testid={guardian ? "auth-09-guardian" : waiting ? "auth-08-pending" : "auth-07"}>
      <Text variant="heading">{t(guardian ? "auth:AUTH-09.parent_title" : waiting ? "auth:AUTH-08.pending_title" : "auth:AUTH-07.title")}</Text>
      <Text tone="muted">{t(guardian ? "auth:AUTH-09.parent_body_without_count" : waiting ? "auth:AUTH-08.pending_line" : "auth:AUTH-07.confirm_without_counts")}</Text>
      {error && <p role="alert" className="m-0 text-body text-error-text">{error}</p>}
      {guardian ? <>
        <Button label={t("auth:AUTH-09.parent_secondary")} loading={busy} disabled={busy} onPress={() => void guardianChoice(true)} testID="auth-09-learn" />
        <Button label={t("auth:AUTH-09.parent_primary")} variant="secondary" disabled={busy} onPress={() => void guardianChoice(false)} testID="auth-09-different" />
      </> : <>
        {!waiting && <Button label={t("auth:AUTH-07.yes")} loading={busy} disabled={busy} onPress={() => void beginMerge()} testID="auth-07-add" />}
        <Button label={t("auth:AUTH-02.back")} variant="ghost" disabled={busy} onPress={() => { setIdentity(null); setWaiting(false); if (waiting) onCancel?.(); }} />
      </>}
    </div>
  );
  return (
    <GoogleIdentityStep
      onCancel={onCancel}
      onIdentity={async (identity) => {
        try {
          const outcome = await connectGoogle(s, identity, reason);
          if (outcome.path !== "link" || !outcome.consentNeeded) onDone(outcome);
        }
        catch (err) {
          if (err instanceof AuthError && err.code === "identity_already_exists") { setIdentity(identity); return; }
          throw err;
        }
      }}
    />
  );
}

/** The AUTH-06 toast after a link or merge. */
export function useSignedInToast() {
  const { t } = useI18n();
  const streak = useAppStore((s) => s.streak);
  const pet = useAppStore((s) => s.pet);
  return (o: ConnectOutcome, email: string | null) => {
    if (o.path === "merge" && mergeAddedSomething(o.merge)) {
      useMergeNotice.getState().show(o.merge);
      return;
    }
    const n = streak?.current ?? 0;
    const line1 =
      n > 1
        ? t("auth:AUTH-06.toast_line_1_link", { pet_name: pet?.name ?? "", n })
        : t("auth:AUTH-06.toast_line_1_link_first_day", { pet_name: pet?.name ?? "" });
    toast.show(
      o.path === "restore"
        ? t("auth:AUTH-06.title_restore_no_name")
        : `${line1} ${email ? t("auth:AUTH-06.toast_line_2", { email }) : ""}`.trim(),
      { icon: "CloudCheck" },
    );
  };
}

/** AUTH-01: the soft sign-in sheet for a guest at a value moment or a tap. */
export function SoftPromptSheet({
  open,
  reason,
  onClose,
}: {
  open: boolean;
  reason: SoftReason;
  onClose: (how: "later" | "done") => void;
}) {
  const s = useServices();
  const { t } = useI18n();
  const pet = useAppStore((x) => x.pet);
  const streak = useAppStore((x) => x.streak);
  const lessons = useOnboarding((x) => x.lessonsCompleted);
  const band = useAgeBand();
  const signedToast = useSignedInToast();
  const tiles = parts(t("auth:AUTH-01.stat_tiles", { n: streak?.current ?? 0 }));
  const kid = band === "u10" || band === "10_12";
  const later = async () => {
    const rec = await s.softPrompt.later(new Date().toISOString());
    s.analytics.track("auth_prompt_dismissed", {
      reason,
      variant: "soft",
      via: "later",
      later_count: rec.laterCount,
    });
    onClose("later");
  };
  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && void later()}
      title={kid ? t("learn:LRN-05.kid_title_10_12") : t(`auth:AUTH-01.title_${reason}`)}
      height="full"
      testID="auth-01"
    >
      <div className="flex flex-col gap-4 pb-2">
        <Illustration
          name={pet?.species === "dog" ? "dog-wave" : "cat-plant"}
          width={160}
          height={160}
          className="mx-auto"
        />
        {kid ? (
          <Text tone="muted" align="center">
            {t("learn:LRN-05.kid_body")}
          </Text>
        ) : (
          <>
            <Text tone="muted" align="center">
              {t(`auth:AUTH-01.reason_${reason}`, { pet_name: pet?.name ?? "" })}
            </Text>
            <div className="grid grid-cols-2 gap-3">
              <StatTile
                value={String(streak?.current ?? 0)}
                label={(tiles[0] ?? "").replace(/^\d+-?/, "").trim() || tiles[0] || ""}
                icon="Plant"
                tint
              />
              <StatTile
                value={String(lessons)}
                label={(tiles[1] ?? "").replace(/^\d+\s?/, "").trim() || tiles[1] || ""}
                icon="BookBookmark"
                tint
              />
            </div>
            <GoogleStep
              reason={reason}
              onCancel={() => undefined}
              onDone={(o) => {
                signedToast(o, null);
                onClose("done");
              }}
            />
          </>
        )}
        <Button
          label={t("auth:AUTH-01.later")}
          variant="secondary"
          onPress={() => void later()}
          testID="auth-later"
        />
        <TrustLine />
        <Text variant="caption" tone="muted" align="center">
          {t("auth:AUTH-01.legal_footer")}
        </Text>
      </div>
    </Sheet>
  );
}
