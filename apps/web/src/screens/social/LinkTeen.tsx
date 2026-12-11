/**
 * SET-18 "Add a child", path 2 (AUTH-27, the grown-up's side), inside Parent mode: ask to link a
 * teen who already has their own sign-in, show the link and code to hand over, list the requests
 * and withdraw an open one. When the teen says yes, the grown-up finishes on AUTH-20
 * (`/guardian/{code}`). The teen's side is AUTH-27 (`/me/guardian-link`, or `/guardian/link/{code}`).
 */
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Banner, Button, Card, ChoiceChips, Icon, Text, TextField } from "@smriti/ui-web";
import { useServices } from "../../boot/context";
import { useI18n } from "../../lib/i18n";
import { LINK_SCOPES, isOpen, linkBody, linkErrorKey, targetValid, useCancelLinkRequest, useCreateLinkRequest, useGuardianId, useLinkCodes, useLinkRequests, type LinkCreated, type LinkRequest, type LinkScope, type LinkTarget } from "../../lib/linkTeen";
import { useOnline } from "../../lib/network";
import { usePending } from "../../lib/social";
import { toast } from "../../lib/toast";
import { LoadError } from "../../shell/States";
import { errorCode } from "../phase2/shared/errors";
import { useClose } from "../phase2/shared/nav";
import { Page, SectionTitle } from "../phase2/shared/Page";
import { Guarded } from "../phase2/parent/Parent";
import { LinkText } from "./parts";
import { InviteQr } from "./qr";

const SCOPE_KEY = {
  social: "me_money:SET-17.scope_social",
  community: "me_money:SET-17.scope_community",
  voice: "me_money:SET-17.scope_voice",
  uploads: "me_money:SET-17.scope_uploads",
} as const;

export const LinkTeen = () => (
  <Guarded>
    <LinkTeenScreen />
  </Guarded>
);

function LinkTeenScreen() {
  const s = useServices();
  const { t, locale } = useI18n();
  const p = usePending();
  const close = useClose("/parent");
  const online = useOnline();
  const [target, setTarget] = useState<LinkTarget>("email");
  const [value, setValue] = useState("");
  const [scopes, setScopes] = useState<LinkScope[]>(["social"]);
  const [problem, setProblem] = useState<string | null>(null);
  const [created, setCreated] = useState<LinkCreated | null>(null);
  const guardian = useGuardianId();
  const codes = useLinkCodes(guardian);
  const create = useCreateLinkRequest(guardian);
  const list = useLinkRequests();
  const valid = targetValid(target, value) && scopes.length > 0;

  const send = () => {
    setProblem(null);
    create.mutate(linkBody(target, value, scopes), {
      onSuccess: (out) => {
        setCreated(out);
        setValue("");
        s.analytics.track("guardian_consent_requested", { channel: "link", gate: "features", scopes: out.scopes });
      },
      onError: (e) => {
        const k = linkErrorKey(errorCode(e));
        setProblem(k === "rate_limited" ? t("tutor_social:SOC-04.daily_cap") : k === "is_minor" ? t("auth:WEB-07.is_minor") : k === "bad_target" ? p("SET-18.bad_target") : t("me_money:SET-14.decision_failed"));
      },
    });
  };

  return (
    <Page title={t("me_money:SET-18.title")} onBack={close} testID="set-18">
      <h1 className="sr-only">{t("me_money:SET-18.title")}</h1>
      {!online && <Banner tone="offline" icon="WifiSlash" text={t("me_money:SET-14.offline")} testID="set-18-offline" />}
      <section className="flex flex-col gap-4 rounded-card bg-surface p-4 shadow-card" aria-labelledby="set-18-older" data-testid="set-18-form">
        <div className="flex flex-col gap-1">
          <h2 id="set-18-older" className="m-0 text-heading">
            {t("me_money:SET-18.older")}
          </h2>
          <Text tone="muted">{t("me_money:SET-18.older_body")}</Text>
        </div>
        <ChoiceChips
          label={p("SET-18.link_target")}
          options={[
            { value: "email", label: p("SET-18.target_email") },
            { value: "code", label: p("SET-18.target_code") },
            { value: "open", label: p("SET-18.target_open") },
          ]}
          value={[target]}
          onChange={([v]) => {
            if (v === "email" || v === "code" || v === "open") setTarget(v);
            setProblem(null);
          }}
          testID="set-18-target"
        />
        {target === "open" ? (
          <Text variant="caption" tone="muted">{p("SET-18.open_hint")}</Text>
        ) : (
          <TextField
            label={target === "email" ? p("SET-18.target_email") : p("SET-18.target_code")}
            value={value}
            onChange={(v) => {
              setValue(v);
              setProblem(null);
            }}
            keyboard={target === "email" ? "email" : "default"}
            maxLength={target === "email" ? 254 : 16}
            hint={target === "code" ? p("SET-18.code_hint") : undefined}
            onSubmit={valid && online ? send : undefined}
            testID="set-18-value"
          />
        )}
        <ChoiceChips
          label={p("SET-18.scopes_label")}
          multiple
          options={LINK_SCOPES.map((sc) => ({ value: sc, label: t(SCOPE_KEY[sc]) }))}
          value={scopes}
          onChange={(v) => setScopes(LINK_SCOPES.filter((sc) => v.includes(sc)))}
          testID="set-18-scopes"
        />
        {problem && <Banner tone="warning" icon="WarningCircle" text={problem} testID="set-18-error" />}
        <Button label={p("SET-18.send")} icon="PaperPlaneRight" disabled={!valid || !online} loading={create.isPending} onPress={send} testID="set-18-send" />
        <p className="m-0 flex items-start gap-2 text-caption text-ink-muted">
          <Icon name="ShieldCheck" size={16} className="mt-0.5 shrink-0" />
          {p("SET-18.privacy")}
        </p>
      </section>
      {created && <Created out={created} />}
      <section className="flex flex-col gap-3" aria-labelledby="set-18-requests" data-testid="set-18-requests">
        <SectionTitle id="set-18-requests">{p("SET-18.requests")}</SectionTitle>
        {list.isError ? (
          <LoadError onRetry={() => void list.refetch()} />
        ) : (
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {(list.data ?? []).map((r) => (
              <RequestRow key={r.id} r={r} locale={locale} known={codes[r.id]} />
            ))}
          </ul>
        )}
      </section>
    </Page>
  );
}

/** The link and code to hand to the teen, right after a request is made. */
function Created({ out }: { out: LinkCreated }) {
  const s = useServices();
  const { t, locale } = useI18n();
  const p = usePending();
  const app = s.variant.appName[locale];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(out.link);
      toast.show(t("auth:AUTH-21.copied_toast"), { icon: "Check" });
    } catch {
      toast.show(out.link);
    }
  };
  const share = async () => {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ text: `${app}: ${out.link}` });
        return;
      } catch {
        // Cancelled or not available: copy instead.
      }
    }
    await copy();
  };
  // The form resets on success, so bring the new link and QR into view and focus them (V3).
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    heading.current?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
    heading.current?.focus({ preventScroll: true });
  }, [out.id]);
  return (
    <Card tone="tint" testID="set-18-created">
      <div className="flex scroll-mt-4 flex-col gap-3" role="status" aria-live="polite">
        <h2 ref={heading} tabIndex={-1} className="m-0 scroll-mt-4 text-heading outline-none" data-testid="set-18-created-title">
          {p("SET-18.created_title")}
        </h2>
        <div className="flex justify-center" data-testid="set-18-qr">
          <InviteQr value={out.link} label={p("SOC-05.qr_label", { code: out.code })} size={192} />
        </div>
        <LinkText link={out.link} testID="set-18-link" />
        <Text numeric testID="set-18-code">
          {p("SET-18.created_code", { code: out.code })}
        </Text>
        {/* One action: the share sheet where there is one, else the link is copied. */}
        <Button label={t("auth:AUTH-21.share")} icon="ShareNetwork" onPress={() => void share()} className="min-[600px]:w-auto min-[600px]:self-start min-[600px]:px-8" testID="set-18-share" />
      </div>
    </Card>
  );
}

function RequestRow({ r, locale, known }: { r: LinkRequest; locale: "en" | "hi"; known?: { code: string; link: string } }) {
  const { t } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const online = useOnline();
  const cancel = useCancelLinkRequest();
  const open = isOpen(r);
  const status = open ? "pending" : r.status === "pending" ? "expired" : r.status;
  const name = r.learner_first_name ?? t("me_money:SET-14.your_child");
  const line = {
    pending: p("SET-18.status_pending"),
    accepted: p("SET-18.status_accepted", { name }),
    declined: p("SET-18.status_declined"),
    expired: p("SET-18.status_expired"),
    cancelled: p("SET-18.status_cancelled"),
  }[status];
  const date = new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short" }).format(new Date(r.created_at));
  const scopes = r.scopes.filter((x): x is keyof typeof SCOPE_KEY => x in SCOPE_KEY).map((x) => t(SCOPE_KEY[x]));
  const icon = status === "accepted" ? "CheckCircle" : status === "pending" ? "Clock" : "Circle";
  return (
    <li className="flex flex-col gap-2 rounded-card bg-surface p-4 shadow-card" data-testid={`set-18-request-${r.id}`} data-status={status}>
      <div className="flex items-center gap-2">
        <Icon name={icon} size={20} className={status === "accepted" ? "text-success-text" : "text-ink-muted"} />
        <span className="flex-1 text-label font-bold text-ink">{line}</span>
        <span className="text-caption text-ink-muted tabular-nums">{p("SET-18.sent_on", { date })}</span>
      </div>
      {scopes.length > 0 && <p className="m-0 text-caption text-ink-muted">{scopes.join(" · ")}</p>}
      {open && known && (
        <p className="m-0 text-caption text-ink-muted tabular-nums" data-testid={`set-18-code-${r.id}`}>
          {p("SET-18.created_code", { code: known.code })}
        </p>
      )}
      {open && (
        <Button
          label={t("auth:AUTH-21.cancel")}
          variant="secondary"
          size="sm"
          className="self-start"
          disabled={!online || cancel.isPending}
          onPress={() =>
            cancel.mutate(r.id, {
              onSuccess: () => toast.show(p("SET-18.cancelled_toast"), { icon: "Check" }),
              onError: (e) => toast.show(linkErrorKey(errorCode(e)) === "gone" ? p("SET-18.gone") : t("me_money:SET-14.decision_failed"), { tone: "error" }),
            })
          }
          testID={`set-18-cancel-${r.id}`}
        />
      )}
      {status === "accepted" && r.consent_request_id &&
        (known ? (
          <Button label={p("SET-18.finish")} size="sm" className="self-start" onPress={() => void navigate({ to: "/guardian/$code", params: { code: known.code } })} testID={`set-18-finish-${r.id}`} />
        ) : (
          <p className="m-0 text-caption text-ink-muted">{p("SET-18.finish_elsewhere")}</p>
        ))}
    </li>
  );
}
