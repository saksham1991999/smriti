/**
 * The link a grown-up shares from SET-18 (`/guardian/link/{code}`), opened by the teen: a guest signs in
 * first, then `POST /v1/me/link-requests/claim` makes the request theirs and AUTH-27
 * (`/me/guardian-link`) asks "Link {parent} as your guardian?".
 */
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { unwrap } from "@smriti/api-client";
import { useAppStore } from "@smriti/app-core/react";
import { Button, Illustration, Text, TopBar, PageMain } from "@smriti/ui-web";
import { useServices } from "../../boot/context";
import { useI18n } from "../../lib/i18n";
import { useOnline } from "../../lib/network";
import { claimOutcome } from "../../lib/linkTeen";
import { usePending } from "../../lib/social";
import { RouteLoading } from "../../shell/States";
import { errorCode } from "../phase2/shared/errors";

export function LinkClaim() {
  const s = useServices();
  const { t } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const online = useOnline();
  const { code: raw } = useParams({ from: "/guardian/link/$code" });
  const code = raw.trim().toUpperCase();
  const isGuest = useAppStore((x) => x.session.isGuest);
  const userId = useAppStore((x) => x.session.userId);
  const [problem, setProblem] = useState<"teen_only" | "expired" | "failed" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const tried = useRef(-1);

  useEffect(() => {
    if (!userId || tried.current === attempt || !online) return;
    tried.current = attempt;
    if (isGuest) {
      void navigate({ to: "/login", search: { next: `/guardian/link/${code}` }, replace: true });
      return;
    }
    unwrap(s.client.POST("/v1/me/link-requests/claim", { body: { code } }), s.client)
      .then(async () => {
        await qc.invalidateQueries({ queryKey: ["guardian"] });
        void navigate({ to: "/me/guardian-link", replace: true });
      })
      .catch((e) => {
        const out = claimOutcome(errorCode(e));
        if (out === "guardian") void navigate({ to: "/guardian/$code", params: { code }, replace: true });
        else setProblem(out);
      });
  }, [userId, isGuest, online, code, s, qc, navigate, attempt]);

  if (!problem && online) return <RouteLoading />;
  return (
    <div className="flex min-h-dvh flex-col bg-bg" data-testid="link-claim">
      <TopBar onBack={() => void navigate({ to: "/learn" })} />
      <PageMain id="main" className="mx-auto flex w-full max-w-[560px] flex-col gap-4 px-4 pb-8">
        <Illustration name="scene-grown-up-first" decorative fit="cover" className="aspect-[3/2] w-full rounded-card-large" />
        <Text variant="title" heading as="h1" testID="link-claim-line">
          {!online ? t("auth:AUTH-27.offline") : problem === "teen_only" ? p("AUTH-27.teen_only") : problem === "expired" ? p("AUTH-27.expired") : t("auth:AUTH-27.failed")}
        </Text>
        <Button label={t("learn:WEB-01.retry")} variant="secondary" disabled={!online} onPress={() => {
            setProblem(null);
            setAttempt((n) => n + 1);
          }} testID="link-claim-retry" />
      </PageMain>
    </div>
  );
}
