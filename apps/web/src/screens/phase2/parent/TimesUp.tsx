/**
 * SET-19 "Time's up" on the child's side: a parent's daily limit or allowed hours ended. The server
 * counts today's minutes (`GET /v1/me/limits`), so the state is the same on every device. [Ask for
 * 15 more minutes] (`POST /v1/me/time-requests`) waits for the parent's answer in SET-14.
 * `TimeLimitGuard` opens this screen; the app shell mounts it once (it renders nothing).
 */
import { useEffect, useRef, useState } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { newIdempotencyKey, unwrap } from "@smriti/api-client";
import { useAppStore } from "@smriti/app-core/react";
import { Button, Icon, PetView, Spinner, PageMain } from "@smriti/ui-web";
import { useServices } from "../../../boot/context";
import { useAgeBand } from "../../../components/SignIn";
import { useI18n } from "../../../lib/i18n";
import { useOnline } from "../../../lib/network";
import { timesUp, useMyLimits, useW3 } from "../../../lib/parent";
import { toast } from "../../../lib/toast";
import { RouteLoading } from "../../../shell/States";
import { errorCode } from "../shared/errors";
import { usePet } from "../shared/pet";

/** Where a lesson card, mock section or lab is running: it finishes first (me-money §4.7). */
const IN_ACTIVITY = /^\/(lesson|practice\/attempt|practice\/drill|practice\/challenge|labs\/|duel)/;
/** Never interrupted: SET-19 itself and the ways to a grown-up. */
const EXEMPT = /^\/(times-up|parent|guardian|login)/;

/** Opens SET-19 when a parent's limit applies to this learner and study time is over. */
export function TimeLimitGuard() {
  const guest = useAppStore((x) => x.session.isGuest);
  const band = useAgeBand();
  const minor = !guest && band !== null && band !== "18p";
  return minor ? <Guard /> : null;
}

function Guard() {
  const s = useServices();
  const navigate = useNavigate();
  const path = useRouterState({ select: (x) => x.location.pathname });
  const limits = useMyLimits({ pollMs: 60_000 });
  const reason = timesUp(limits.data);
  const { refetch } = limits;
  useEffect(() => {
    if (!reason || EXEMPT.test(path) || IN_ACTIVITY.test(path)) return;
    let live = true;
    // Parent mode may have just raised the limit in this tab: check today's numbers again first
    // (offline, the cached ones stand).
    void refetch().then((r) => {
      const now = timesUp(r.data);
      if (!live || !now) return;
      s.analytics.track("time_limit_reached", { limit_type: now });
      void navigate({ to: "/times-up" });
    });
    return () => {
      live = false;
    };
  }, [reason, path, navigate, s, refetch]);
  return null;
}

export function TimesUp() {
  const s = useServices();
  const { t, locale } = useI18n();
  const w3 = useW3();
  const navigate = useNavigate();
  const online = useOnline();
  const pet = usePet();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<"declined" | "no_more" | null>(null);
  const limits = useMyLimits({ pollMs: 5_000 });
  const title = useRef<HTMLHeadingElement>(null);
  const l = limits.data;
  const reason = timesUp(l);
  const request = l?.request ?? null;
  const pending = request?.status === "pending";
  // The ask this screen waits on: its own POST, or a pending one it shows. An older ask that was
  // allowed earlier today is not it, so a parent's limit change gets no "15 more minutes" toast.
  const askedId = useRef<string | null>(null);
  if (pending) askedId.current = request.id;

  useEffect(() => title.current?.focus(), [limits.isSuccess]);
  // Study time is back. The toast only when the parent allowed this screen's ask.
  useEffect(() => {
    if (!l || reason) return;
    if (request?.status === "allowed" && request.id === askedId.current) toast.show(t("me_money:SET-19.approved"), { icon: "CheckCircle" });
    void navigate({ to: "/learn", replace: true });
  }, [l, reason, request?.status, request?.id, navigate, t]);

  if (limits.isPending || !reason) return <RouteLoading />;
  const petName = pet?.name ?? null;
  const from = l?.allowed_from ? new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", { hour: "numeric", minute: "2-digit" }).format(new Date(`1970-01-01T${l.allowed_from.slice(0, 5)}:00`)) : "";
  const declined = answer === "declined" || request?.status === "declined";
  const canAsk = reason === "daily_limit" && !pending && !declined && answer !== "no_more";

  const ask = async () => {
    setAsking(true);
    try {
      askedId.current = (await unwrap(s.client.POST("/v1/me/time-requests", { params: { header: { "Idempotency-Key": newIdempotencyKey() } } }), s.client)).id;
      s.analytics.track("time_request_sent", { decision: "sent" });
      await queryClient.invalidateQueries({ queryKey: ["me", "limits"] });
    } catch (e) {
      const code = errorCode(e);
      setAnswer(code === "declined_today" ? "declined" : "no_more");
    } finally {
      setAsking(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg px-4 py-8" data-testid="set-19" data-reason={reason}>
      <PageMain id="main" className="flex w-full max-w-[560px] flex-col items-center gap-4 text-center min-[600px]:rounded-card-large min-[600px]:bg-surface min-[600px]:p-8">
        <PetView species={pet?.species ?? "cat"} mood="sleepy" size={160} alt={w3("SET-19.pet_alt", { pet: petName ?? w3("SET-19.buddy") })} />
        <h1 ref={title} tabIndex={-1} className="m-0 text-display outline-none">
          {t("me_money:SET-19.title", { pet: petName ?? w3("SET-19.buddy") })}
        </h1>
        <p className="m-0 text-body text-ink">{reason === "outside_hours" ? t("me_money:SET-19.body_hours", { time: from }) : t("me_money:SET-19.body_limit")}</p>
        <p className="m-0 flex items-center gap-2 text-label text-ink-muted">
          <Icon name="Check" size={20} className="shrink-0 text-success-text" />
          {t("me_money:SET-19.saved")}
        </p>
        <div aria-live="polite" className="flex min-h-6 flex-col items-center gap-2">
          {pending && (
            <p className="m-0 flex items-center gap-2 text-body text-ink" data-testid="set-19-asked">
              <Spinner />
              {t("me_money:SET-19.asked")}
            </p>
          )}
          {declined && <p className="m-0 text-body text-ink" data-testid="set-19-declined">{t("me_money:SET-19.declined")}</p>}
          {answer === "no_more" && <p className="m-0 text-body text-ink-muted">{w3("SET-19.no_more")}</p>}
          {canAsk && !online && <p className="m-0 text-body text-ink-muted">{t("me_money:SET-19.offline")}</p>}
        </div>
        <div className="flex w-full flex-col gap-2">
          <Button label={t("me_money:SET-19.ok")} onPress={() => void navigate({ to: "/learn" })} testID="set-19-ok" />
          {canAsk && <Button label={t("me_money:SET-19.ask")} variant="ghost" loading={asking} disabled={!online} onPress={() => void ask()} testID="set-19-ask" />}
          <Button label={t("me_money:SET-19.parent_unlock")} variant="ghost" onPress={() => void navigate({ to: "/parent" })} testID="set-19-parent" />
        </div>
      </PageMain>
    </div>
  );
}
