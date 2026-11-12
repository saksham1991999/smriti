/**
 * SOC-20 in-app banner (web: a card at the top right): a friend's live duel invite while
 * `feature.friends` is on, over any screen but a mock (MOCK-07/08), a drill (PRC-04), a duel
 * (SOC-18) or voice (AI-14); an invite that arrives there waits until the learner leaves.
 * [Play now] accepts and opens the room, [Not now] declines, [Later] hides it (the inbox still
 * lists it). The social gate runs first, so a minor without the guardian's `social` consent makes
 * no call. RootLayout loads this chunk for signed-in learners only.
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { unwrap } from "@smriti/api-client";
import { createFlags } from "@smriti/config";
import { Button, IconButton, PetAvatar } from "@smriti/ui-web";
import { useServices } from "../../boot/context";
import { ensureNamespaces, useI18n } from "../../lib/i18n";
import { useOnline } from "../../lib/network";
import { useConfig } from "../../lib/queries";
import { errorLine, has, personName, sk, speciesOf, useSocialGate, useSocialQuery, usePending } from "../../lib/social";
import { toast } from "../../lib/toast";
import { errorCode } from "../phase2/shared/errors";

/** Invites hidden with [Later] or answered, for this tab's life; kept outside the component so a quiet screen does not bring them back. */
const hidden = new Set<string>();
const QUIET = ["/practice/attempt/", "/practice/drill/", "/duel/", "/social/duel/", "/tutor/voice", "/welcome", "/onboarding/", "/login"];

export default function DuelInviteHost() {
  const config = useConfig().data;
  const path = useRouterState({ select: (x) => x.location.pathname });
  const friends = useMemo(() => !!config && createFlags(config.flags).get("feature.friends"), [config]);
  // The banner's copy is in the social catalogue, which the first screen does not load.
  useEffect(() => {
    if (friends) void ensureNamespaces(["tutor_social"]).catch(() => undefined);
  }, [friends]);
  return friends && !QUIET.some((q) => path.startsWith(q)) ? <DuelInviteBanner /> : null;
}

function DuelInviteBanner() {
  const s = useServices();
  const { t } = useI18n();
  const p = usePending();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const online = useOnline();
  const { gate } = useSocialGate();
  const [now, setNow] = useState(() => Date.now());
  const [, setHidden] = useState(0);
  // ponytail: polls every 10 s while the tab is visible, because no realtime channel reaches an open web tab; a per-user SSE channel if the load matters.
  const duels = useSocialQuery(sk.incoming, (c) => unwrap(c.GET("/v1/duels"), c), { enabled: has(gate, "friend_duel"), refetchInterval: 10_000 });
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(id);
  }, []);
  const live = s.flags.get("duel.invite_live_seconds") * 1000;
  const invite = (duels.data ?? []).find((d) => d.status === "pending" && d.mode === "live" && d.my_turn && !hidden.has(d.id) && now - Date.parse(d.created_at) < live);
  const hide = (id: string) => {
    hidden.add(id);
    setHidden((n) => n + 1);
  };
  const answer = useMutation({
    mutationFn: ({ id, play }: { id: string; play: boolean }) =>
      play
        ? unwrap(s.client.POST("/v1/duels/{duel_id}/accept", { params: { path: { duel_id: id } } }), s.client)
        : unwrap(s.client.POST("/v1/duels/{duel_id}/decline", { params: { path: { duel_id: id } } }), s.client).then(() => null),
    onSuccess: (out, { id, play }) => {
      s.analytics.track("duel_invite_response", { response: play ? "play" : "decline", mode: "live" });
      hide(id);
      void qc.invalidateQueries({ queryKey: sk.incoming });
      if (out) {
        qc.setQueryData(sk.duel(id), out);
        void navigate({ to: "/duel/$duelId", params: { duelId: id } });
      }
    },
    onError: (e, { id }) => {
      hide(id);
      toast.show(errorLine(errorCode(e), t, p), { tone: "error" });
    },
  });
  if (!invite) return null;
  const name = invite.opponent ? personName(invite.opponent, t) : "";
  const play = t("tutor_social:SOC-20.play_now");
  const notNow = t("tutor_social:SOC-20.not_now");
  return (
    <div className="pointer-events-none fixed inset-x-0 top-2 z-50 flex justify-center px-4 min-[600px]:justify-end">
      <section role="status" className="pointer-events-auto flex w-full max-w-[420px] flex-col gap-3 rounded-card bg-surface p-4 shadow-card motion-safe:animate-[sm-rise_var(--sm-duration-base)_var(--sm-ease-enter)]" data-testid="soc-20-banner">
        <div className="flex items-center gap-3">
          <PetAvatar species={speciesOf(invite.opponent)} size={40} />
          <p className="m-0 min-w-0 flex-1 text-label font-bold text-ink">{t("tutor_social:SOC-20.title", { name })}</p>
          <IconButton
            icon="X"
            label={`${t("tutor_social:SOC-20.later")}, ${name}`}
            onPress={() => {
              s.analytics.track("duel_invite_response", { response: "later", mode: "live" });
              hide(invite.id);
            }}
            testID="soc-20-later"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button label={play} size="sm" icon="Lightning" accessibilityLabel={`${play}, ${name}`} disabled={!online || answer.isPending} loading={answer.isPending && answer.variables?.play} onPress={() => answer.mutate({ id: invite.id, play: true })} testID="soc-20-play" />
          <Button label={notNow} size="sm" variant="ghost" accessibilityLabel={`${notNow}, ${name}`} disabled={!online || answer.isPending} onPress={() => answer.mutate({ id: invite.id, play: false })} testID="soc-20-decline" />
        </div>
      </section>
    </div>
  );
}
