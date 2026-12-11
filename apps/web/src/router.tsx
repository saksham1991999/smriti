/**
 * Routes (TanStack Router, code-based). Every screen is a lazy chunk; the shell and the boot code
 * are the only eager parts. Onboarding, the lesson player, the paywall and sign-in are full-screen;
 * everything else sits in the four-tab shell (R46: Learn, Labs, Practice, Me).
 */
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
} from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import type { Services } from "./boot/services";
import { withNamespaces } from "./lib/i18n";
import { useOnboarding } from "./lib/onboarding";
import { AppShell } from "./shell/AppShell";
import { RootLayout } from "./shell/RootLayout";
import { NotFound, RouteError, RouteLoading } from "./shell/States";
import { NotificationOpen, type NotificationSearch } from "./shell/NotificationOpen";
import type { ReviewSearch } from "./screens/memory/Review";

export interface RouterContext {
  services: Services;
  queryClient: QueryClient;
}

/**
 * Onboarding is done on this browser (the local flag), or the signed-in account finished it on
 * another device (flow §6.9, sign-in on a new browser): the server profile's `onboarding_completed`
 * (`onboarding_completed_at` is set at ONB-14) decides; only a profile without it falls back to
 * "has an exam". That sets the local flag once. A guest always onboards here.
 */
const onboarded = ({ services }: RouterContext) => {
  const ob = useOnboarding.getState();
  if (ob.completedAt !== null || ob.firstWinAt !== null) return true;
  const { session, profile } = services.store.getState();
  const done =
    !session.isGuest &&
    profile?.id === session.userId &&
    !profile.is_guest &&
    ((profile as { onboarding_completed?: boolean }).onboarding_completed ?? profile.exam_profile_ids.length > 0);
  if (done) ob.update({ completedAt: new Date().toISOString() });
  return done;
};

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: NotFound,
  errorComponent: RouteError,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: ({ context }) => {
    throw redirect({ to: onboarded(context) ? "/learn" : "/welcome" });
  },
});

// ── Entry and onboarding (full screen) ────────────────────────────────────
const welcomeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/welcome",
  component: lazyRouteComponent(() => import("./screens/onboarding/Welcome"), "Welcome"),
});
export const ONBOARDING_STEPS = [
  "goal",
  "class",
  "birth-year",
  "exam-date",
  "level",
  "buddy",
  "plant",
] as const;
export type OnboardingStepId = (typeof ONBOARDING_STEPS)[number];
const onboardingStepRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/onboarding/$step",
  component: lazyRouteComponent(() => import("./screens/onboarding/Steps"), "OnboardingStep"),
});
const firstLessonRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/onboarding/first-lesson",
  component: lazyRouteComponent(
    withNamespaces(["memory_labs", "me_money"], () => import("./screens/lesson/LessonScreen")),
    "FirstLesson",
  ),
});
const firstWinRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/onboarding/first-win",
  component: lazyRouteComponent(() => import("./screens/onboarding/After"), "FirstWin"),
});
const dailyGoalRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/onboarding/daily-goal",
  component: lazyRouteComponent(() => import("./screens/onboarding/After"), "DailyGoal"),
});
const reminderRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/onboarding/reminder",
  component: lazyRouteComponent(() => import("./screens/onboarding/After"), "Reminder"),
});

// ── Full-screen flows ─────────────────────────────────────────────────────
export interface LessonSearch {
  mode?: "deep_dive" | "quick_revision";
  bite?: string;
}
const lessonRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/lesson/$topicId",
  validateSearch: (s: Record<string, unknown>): LessonSearch => ({
    mode:
      s.mode === "quick_revision"
        ? "quick_revision"
        : s.mode === "deep_dive"
          ? "deep_dive"
          : undefined,
    bite: typeof s.bite === "string" ? s.bite : undefined,
  }),
  component: lazyRouteComponent(
    withNamespaces(["memory_labs", "me_money"], () => import("./screens/lesson/LessonScreen")),
    "LessonScreen",
  ),
});
const checkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/check/$kind/$scopeId",
  validateSearch: (search: Record<string, unknown>): { topic?: string } => ({ topic: typeof search.topic === "string" ? search.topic : undefined }),
  component: lazyRouteComponent(() => import("./screens/lesson/CheckScreen"), "CheckScreen"),
});
const lessonCompleteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/lesson-complete",
  component: lazyRouteComponent(
    withNamespaces(
      ["me_money", "memory_labs", "auth"],
      () => import("./screens/lesson/LessonComplete"),
    ),
    "LessonComplete",
  ),
});
const reviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/review",
  validateSearch: (s: Record<string, unknown>): ReviewSearch => ({
    mode: s.mode === "normal" ? "normal" : undefined,
    deck: typeof s.deck === "string" ? s.deck : undefined,
    topic: typeof s.topic === "string" ? s.topic : undefined,
  }),
  component: lazyRouteComponent(
    withNamespaces(["memory_labs"], () => import("./screens/memory/Review")),
    "Review",
  ),
});
export interface PaywallSearch {
  source?: string;
}
const paywallRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/pro",
  validateSearch: (s: Record<string, unknown>): PaywallSearch => ({
    source: typeof s.source === "string" ? s.source : undefined,
  }),
  component: lazyRouteComponent(
    withNamespaces(["me_money"], () => import("./screens/me/Paywall")),
    "Paywall",
  ),
});
const checkoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/pro/checkout",
  component: lazyRouteComponent(
    withNamespaces(["me_money"], () => import("./screens/me/Paywall")),
    "Checkout",
  ),
});
const proWelcomeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/pro/welcome",
  component: lazyRouteComponent(
    withNamespaces(["me_money"], () => import("./screens/me/Paywall")),
    "ProWelcome",
  ),
});
export interface LoginSearch {
  reason?: string;
  next?: string;
}
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  validateSearch: (s: Record<string, unknown>): LoginSearch => ({
    reason: typeof s.reason === "string" ? s.reason : undefined,
    next:
      typeof s.next === "string" && s.next.startsWith("/") && !s.next.startsWith("//")
        ? s.next
        : undefined,
  }),
  component: lazyRouteComponent(
    withNamespaces(["auth"], () => import("./screens/auth/Login")),
    "Login",
  ),
});
const guardianNs = ["auth", "me_money"] as const;
const guardian = (name: string) =>
  lazyRouteComponent(
    withNamespaces(guardianNs, () => import("./screens/auth/Guardian")),
    name as "ConsentAsk",
  );
export interface ConsentSearch {
  scope?: string;
  from?: string;
}
const consentAskRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/guardian/ask",
  validateSearch: (s: Record<string, unknown>): ConsentSearch => ({
    scope: typeof s.scope === "string" ? s.scope : undefined,
    from:
      typeof s.from === "string" && s.from.startsWith("/") && !s.from.startsWith("//")
        ? s.from
        : undefined,
  }),
  component: guardian("ConsentAsk"),
});
const consentHandoffRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/guardian/handoff",
  component: guardian("ConsentHandoff"),
});
const consentLinkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/guardian/link",
  component: guardian("ConsentLink"),
});
const guardianLandingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/guardian/$code",
  component: guardian("GuardianLanding"),
});
const focusRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/focus",
  component: lazyRouteComponent(
    withNamespaces(["memory_labs"], () => import("./screens/memory/Focus")),
    "FocusScreen",
  ),
});
const decksRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/memory/decks",
  component: lazyRouteComponent(
    withNamespaces(["memory_labs"], () => import("./screens/memory/Decks")),
    "Decks",
  ),
});
const notificationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/notification",
  validateSearch: (s: Record<string, unknown>): NotificationSearch => ({
    to: typeof s.to === "string" ? s.to : undefined,
    id: typeof s.id === "string" ? s.id : undefined,
    t: typeof s.t === "string" ? s.t : undefined,
  }),
  component: NotificationOpen,
});
const mockRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/practice/mock/$mockId",
  component: lazyRouteComponent(
    withNamespaces(["practice"], () => import("./screens/practice/Mock")),
    "MockInstructionsRoute",
  ),
});
const attemptRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/practice/attempt/$attemptId",
  component: lazyRouteComponent(
    withNamespaces(["practice"], () => import("./screens/practice/Mock")),
    "MockAttemptRoute",
  ),
});
const reportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/practice/attempt/$attemptId/report",
  component: lazyRouteComponent(
    withNamespaces(["practice"], () => import("./screens/practice/Mock")),
    "MockReportRoute",
  ),
});
const solutionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/practice/attempt/$attemptId/solutions",
  component: lazyRouteComponent(
    withNamespaces(["practice", "tutor_social"], () => import("./screens/practice/Mock")),
    "MockSolutionsRoute",
  ),
});
const drillRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/practice/drill/$topicId",
  // `questions`: a fixed set of question ids, comma-separated (AI-19 "Similar questions").
  // `concepts` and `count`: a planned drill's concept ids, comma-separated, and its question count (HOME-02).
  validateSearch: (s: Record<string, unknown>): { questions?: string; concepts?: string; count?: number } => ({
    questions: typeof s.questions === "string" && s.questions ? s.questions : undefined,
    concepts: typeof s.concepts === "string" && s.concepts ? s.concepts : undefined,
    count: Number.isInteger(Number(s.count)) && Number(s.count) > 0 ? Number(s.count) : undefined,
  }),
  component: lazyRouteComponent(
    withNamespaces(["practice", "tutor_social"], () => import("./screens/practice/Practice")),
    "Drill",
  ),
});

// ── The tab shell ─────────────────────────────────────────────────────────
const shellRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "shell",
  component: AppShell,
  beforeLoad: ({ context }) => {
    if (!onboarded(context)) throw redirect({ to: "/welcome" });
  },
});
const homeRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/learn",
  component: lazyRouteComponent(
    withNamespaces(["memory_labs", "practice", "auth"], () => import("./screens/home/Home")),
    "Home",
  ),
});
// HOME-02 (deep link smriti.app/plan): a full page below 600 px, a right panel over Home above.
const todayPlanRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/plan",
  component: lazyRouteComponent(
    withNamespaces(["memory_labs", "practice", "auth"], () => import("./screens/home/Plan")),
    "PlanRoute",
  ),
});
const subjectRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/learn/subject/$subjectId",
  component: lazyRouteComponent(() => import("./screens/learn/Learn"), "SubjectScreen"),
});
const chapterRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/learn/chapter/$chapterId",
  component: lazyRouteComponent(() => import("./screens/learn/Learn"), "ChapterScreen"),
});
const topicRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/learn/topic/$topicId",
  component: lazyRouteComponent(
    withNamespaces(["tutor_social"], () => import("./screens/learn/Learn")),
    "TopicScreen",
  ),
});
const labsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/labs",
  component: lazyRouteComponent(
    withNamespaces(["memory_labs"], () => import("./screens/labs/Labs")),
    "LabsHub",
  ),
});
const labRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/labs/$simId",
  component: lazyRouteComponent(
    withNamespaces(["memory_labs", "tutor_social"], () => import("./screens/labs/Labs")),
    "LabScreen",
  ),
});
const practiceRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/practice",
  component: lazyRouteComponent(
    withNamespaces(["practice"], () => import("./screens/practice/Practice")),
    "PracticeHub",
  ),
});
const challengeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/practice/challenge",
  component: lazyRouteComponent(
    withNamespaces(["practice", "tutor_social"], () => import("./screens/practice/Challenge")),
    "DailyChallengeScreen",
  ),
});
const pyqRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/practice/pyq",
  component: lazyRouteComponent(
    withNamespaces(["practice"], () => import("./screens/practice/Pyq")),
    "PyqBank",
  ),
});
const progressRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/practice/progress",
  component: lazyRouteComponent(
    withNamespaces(["practice"], () => import("./screens/practice/Progress")),
    "ProgressScreen",
  ),
});
const mocksRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/practice/mocks",
  component: lazyRouteComponent(
    withNamespaces(["practice"], () => import("./screens/practice/Mock")),
    "MockLobby",
  ),
});
const meRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/me",
  component: lazyRouteComponent(
    withNamespaces(["me_money", "auth", "memory_labs"], () => import("./screens/me/Me")),
    "Me",
  ),
});
const settingsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/me/settings",
  component: lazyRouteComponent(
    withNamespaces(["me_money", "auth"], () => import("./screens/me/Settings")),
    "Settings",
  ),
});
const linkRequestRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/me/guardian-link",
  component: lazyRouteComponent(
    withNamespaces(["auth"], () => import("./screens/auth/LinkRequest")),
    "LinkRequest",
  ),
});
const notificationsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/me/notifications",
  component: lazyRouteComponent(
    withNamespaces(["me_money", "auth"], () => import("./screens/me/Settings")),
    "NotificationSettings",
  ),
});
const planRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/me/plan",
  component: lazyRouteComponent(
    withNamespaces(["me_money"], () => import("./screens/me/Paywall")),
    "YourPlan",
  ),
});
const gameRoute = <P extends string>(path: P, name: "PetRoom" | "Shop" | "Quests" | "Revival") =>
  createRoute({
    getParentRoute: () => shellRoute,
    path,
    component: lazyRouteComponent(
      withNamespaces(["me_money"], () => import("./screens/me/Game")),
      name,
    ),
  });
const petRoute = gameRoute("/me/pet", "PetRoom");
const shopRoute = gameRoute("/me/shop", "Shop");
const questsRoute = gameRoute("/me/quests", "Quests");
const revivalRoute = gameRoute("/me/revival", "Revival");
const exportsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/me/exports",
  component: lazyRouteComponent(
    withNamespaces(["me_money"], () => import("./screens/me/Exports")),
    "Exports",
  ),
});

// ── Phase 2 and 3 (screens/phase2): full screen, outside the tab shell ─────
const feynmanRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tutor/feynman/$topicId",
  validateSearch: (s: Record<string, unknown>): { concept?: string } => ({ concept: typeof s.concept === "string" ? s.concept : undefined }),
  component: lazyRouteComponent(withNamespaces(["tutor_social"], () => import("./screens/phase2/feynman/Feynman")), "Feynman"),
});
const voiceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tutor/voice",
  validateSearch: (s: Record<string, unknown>): { context?: string; from?: string } => ({
    context: typeof s.context === "string" ? s.context : undefined,
    from: typeof s.from === "string" && /^\/(?!\/)/.test(s.from) ? s.from : undefined,
  }),
  component: lazyRouteComponent(withNamespaces(["tutor_social"], () => import("./screens/phase2/voice/Voice")), "Voice"),
});
const palaces = withNamespaces(["memory_labs"], () => import("./screens/phase2/palace/Palaces"));
const palaceWalk = withNamespaces(["memory_labs"], () => import("./screens/phase2/palace/Walk"));
const palacesRoute = createRoute({ getParentRoute: () => rootRoute, path: "/memory/palaces", component: lazyRouteComponent(palaces, "Palaces") });
const newPalaceRoute = createRoute({ getParentRoute: () => rootRoute, path: "/memory/palaces/new", component: lazyRouteComponent(palaces, "NewPalace") });
const palaceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/memory/palaces/$palaceId",
  validateSearch: (s: Record<string, unknown>): { spot?: string } => ({ spot: typeof s.spot === "string" ? s.spot : undefined }),
  component: lazyRouteComponent(withNamespaces(["memory_labs"], () => import("./screens/phase2/palace/Builder")), "Builder"),
});
const palaceItemsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/memory/palaces/$palaceId/items", component: lazyRouteComponent(palaces, "AddPalaceItems") });
const palaceWalkRoute = createRoute({ getParentRoute: () => rootRoute, path: "/memory/palaces/$palaceId/walk", component: lazyRouteComponent(palaceWalk, "Walk") });
const palaceQuizRoute = createRoute({ getParentRoute: () => rootRoute, path: "/memory/palaces/$palaceId/quiz", component: lazyRouteComponent(palaceWalk, "Quiz") });
const insightsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/memory/insights",
  component: lazyRouteComponent(withNamespaces(["memory_labs", "practice"], () => import("./screens/phase2/insights/Insights")), "Insights"),
});
const mixedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/practice/mixed",
  component: lazyRouteComponent(withNamespaces(["practice"], () => import("./screens/phase2/insights/Mixed")), "Mixed"),
});
const live = withNamespaces(["practice"], () => import("./screens/phase2/live/Live"));
const liveRoute = createRoute({ getParentRoute: () => rootRoute, path: "/practice/live/$mockId", component: lazyRouteComponent(live, "LiveRoom") });
const liveBoardRoute = createRoute({ getParentRoute: () => rootRoute, path: "/practice/live/$mockId/leaderboard", component: lazyRouteComponent(live, "LiveLeaderboard") });
const parent = withNamespaces(["me_money", "auth"], () => import("./screens/phase2/parent/Parent"));
const parentRoute = createRoute({ getParentRoute: () => rootRoute, path: "/parent", component: lazyRouteComponent(parent, "ParentHome") });
const parentReportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/parent/$learnerId/report",
  validateSearch: (s: Record<string, unknown>): { week?: string } => ({ week: typeof s.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.week) ? s.week : undefined }),
  component: lazyRouteComponent(parent, "WeekReport"),
});
const parentLimitsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/parent/$learnerId/limits", component: lazyRouteComponent(parent, "TimeLimits") });
const parentConsentsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/parent/$learnerId/consents", component: lazyRouteComponent(parent, "Consents") });
// AUTH-26 add a managed child (Parent mode) and SET-19 time's up (the child's side).
const addChildRoute = createRoute({ getParentRoute: () => rootRoute, path: "/parent/children/new", component: lazyRouteComponent(withNamespaces(["me_money", "auth"], () => import("./screens/phase2/parent/AddChild")), "AddChild") });
const timesUpRoute = createRoute({ getParentRoute: () => rootRoute, path: "/times-up", component: lazyRouteComponent(withNamespaces(["me_money"], () => import("./screens/phase2/parent/TimesUp")), "TimesUp") });
// PAY-17: the parent's no-login page for a PAY-03 "Send to my parent" link.
const childPayRoute = createRoute({ getParentRoute: () => rootRoute, path: "/pay/child/$token", component: lazyRouteComponent(withNamespaces(["me_money"], () => import("./screens/pay/ChildPay")), "ChildPay") });
// AI-16 to AI-19 photo doubt (screens/ai): full screen, outside the tab shell.
const photoDoubtRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tutor/photo",
  component: lazyRouteComponent(withNamespaces(["tutor_social", "auth", "me_money"], () => import("./screens/ai/PhotoDoubt")), "PhotoDoubtScreen"),
});
const phase2Routes = [feynmanRoute, voiceRoute, palacesRoute, newPalaceRoute, palaceRoute, palaceItemsRoute, palaceWalkRoute, palaceQuizRoute, insightsRoute, mixedRoute, liveRoute, liveBoardRoute, parentRoute, parentReportRoute, parentLimitsRoute, parentConsentsRoute] as const;

// ── Social and "Link a teen" (screens/social): full screen, outside the tab shell ──
const parentLinkRoute = createRoute({ getParentRoute: () => rootRoute, path: "/parent/link", component: lazyRouteComponent(withNamespaces(["me_money", "auth", "tutor_social"], () => import("./screens/social/LinkTeen")), "LinkTeen") });
// The API's link-request link is `{WEB_APP_URL}/guardian/link/{code}` (guardian_links.py); the
// `guardian_link_request` push opens `/guardian/link-requests/{id}`. Both lead to the teen's AUTH-27.
const linkClaimRoute = createRoute({ getParentRoute: () => rootRoute, path: "/guardian/link/$code", component: lazyRouteComponent(withNamespaces(["auth"], () => import("./screens/social/LinkClaim")), "LinkClaim") });
const linkPushRoute = createRoute({ getParentRoute: () => rootRoute, path: "/guardian/link-requests/$requestId", beforeLoad: () => { throw redirect({ to: "/me/guardian-link" }); } });
const social = <N extends string>(file: () => Promise<Record<N, unknown>>, name: N) => lazyRouteComponent(withNamespaces(["tutor_social", "auth"], file), name as never);
const people = () => import("./screens/social/People");
const duos = () => import("./screens/social/Duos");
const leagues = () => import("./screens/social/League");
const duels = () => import("./screens/social/Duel");
const friendsRoute = createRoute({ getParentRoute: () => shellRoute, path: "/friends", component: social(() => import("./screens/social/Friends"), "Friends") });
const usernameRoute = createRoute({ getParentRoute: () => rootRoute, path: "/friends/username", validateSearch: (s: Record<string, unknown>): { first?: boolean } => ({ first: s.first === true || s.first === "true" ? true : undefined }), component: social(people, "Username") });
const addFriendsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/friends/add", component: social(people, "AddFriends") });
const inviteRoute = createRoute({ getParentRoute: () => rootRoute, path: "/invite/$code", component: social(people, "InviteConfirm") });
const inboxRoute = createRoute({ getParentRoute: () => rootRoute, path: "/friends/inbox", component: social(people, "Inbox") });
const leagueRoute = createRoute({ getParentRoute: () => rootRoute, path: "/friends/league", validateSearch: (s: Record<string, unknown>): { rules?: boolean } => ({ rules: s.rules === true || s.rules === "true" ? true : undefined }), component: social(leagues, "League") });
const boardsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/friends/leaderboards", component: social(leagues, "Leaderboards") });
const duosRoute = createRoute({ getParentRoute: () => rootRoute, path: "/friends/duos", validateSearch: (s: Record<string, unknown>): { start?: string } => ({ start: typeof s.start === "string" ? s.start : undefined }), component: social(duos, "Duos") });
const duoRoute = createRoute({ getParentRoute: () => rootRoute, path: "/friends/duos/$duoId", component: social(duos, "DuoDetail") });
const duelSetupRoute = createRoute({ getParentRoute: () => rootRoute, path: "/friends/duel", validateSearch: (s: Record<string, unknown>): { friend?: string } => ({ friend: typeof s.friend === "string" && s.friend ? s.friend : undefined }), component: social(duels, "DuelSetup") });
const duelRoute = createRoute({ getParentRoute: () => rootRoute, path: "/duel/$duelId", component: social(duels, "DuelRoom") });
// Push links (lib/push.ts openedDeepLink): `/social` is the Friends tab; a duel push carries the duel's code.
const socialHomeRoute = createRoute({ getParentRoute: () => rootRoute, path: "/social", beforeLoad: () => { throw redirect({ to: "/friends" }); } });
const duelCodeRoute = createRoute({ getParentRoute: () => rootRoute, path: "/social/duel/$code", component: social(duels, "DuelByCode") });
const squads = () => import("./screens/social/Squads");
const sharedDecks = () => import("./screens/social/SharedDecks");
const deckView = <N extends string>(name: N) => lazyRouteComponent(withNamespaces(["tutor_social", "auth", "memory_labs"], sharedDecks), name as never);
const squadNewRoute = createRoute({ getParentRoute: () => rootRoute, path: "/friends/squads/new", validateSearch: (s: Record<string, unknown>): { tab?: "create" | "join" } => ({ tab: s.tab === "join" ? "join" : s.tab === "create" ? "create" : undefined }), component: social(squads, "SquadNew") });
const squadHomeRoute = createRoute({ getParentRoute: () => rootRoute, path: "/friends/squads/$squadId", component: social(squads, "SquadHome") });
const squadLinkRoute = createRoute({ getParentRoute: () => rootRoute, path: "/squad/$code", component: social(squads, "SquadLink") });
const sharedDecksRoute = createRoute({ getParentRoute: () => rootRoute, path: "/friends/decks", component: deckView("SharedDecks") });
const sharedDeckRoute = createRoute({ getParentRoute: () => rootRoute, path: "/friends/decks/$code", component: deckView("SharedDeckPreview") });
const deckLinkRoute = createRoute({ getParentRoute: () => rootRoute, path: "/deck/$code", component: deckView("SharedDeckPreview") });
const socialRoutes = [parentLinkRoute, linkClaimRoute, linkPushRoute, squadNewRoute, squadHomeRoute, squadLinkRoute, sharedDecksRoute, sharedDeckRoute, deckLinkRoute, usernameRoute, addFriendsRoute, inviteRoute, inboxRoute, leagueRoute, boardsRoute, duosRoute, duoRoute, duelSetupRoute, duelRoute, socialHomeRoute, duelCodeRoute] as const;

const routeTree = rootRoute.addChildren([
  indexRoute,
  welcomeRoute,
  onboardingStepRoute,
  firstLessonRoute,
  firstWinRoute,
  dailyGoalRoute,
  reminderRoute,
  lessonRoute,
  checkRoute,
  lessonCompleteRoute,
  reviewRoute,
  paywallRoute,
  checkoutRoute,
  proWelcomeRoute,
  loginRoute,
  consentAskRoute,
  consentHandoffRoute,
  consentLinkRoute,
  guardianLandingRoute,
  notificationRoute,
  focusRoute,
  mockRoute,
  attemptRoute,
  reportRoute,
  solutionsRoute,
  challengeRoute,
  drillRoute,
  ...phase2Routes,
  ...socialRoutes,
  photoDoubtRoute,
  linkRequestRoute,
  addChildRoute,
  timesUpRoute,
  childPayRoute,
  shellRoute.addChildren([
    homeRoute,
    todayPlanRoute,
    subjectRoute,
    chapterRoute,
    topicRoute,
    labsRoute,
    labRoute,
    decksRoute,
    practiceRoute,
    mocksRoute,
    pyqRoute,
    progressRoute,
    meRoute,
    settingsRoute,
    notificationsRoute,
    planRoute,
    petRoute,
    shopRoute,
    questsRoute,
    revivalRoute,
    exportsRoute,
    friendsRoute,
  ]),
]);

export function createAppRouter(context: RouterContext) {
  return createRouter({
    routeTree,
    context,
    defaultPreload: "intent",
    defaultPendingComponent: RouteLoading,
    defaultPendingMs: 150,
    scrollRestoration: true,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
