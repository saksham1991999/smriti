/**
 * PRC-04 drill outcomes. On the fake API each answer and the drill's completion go to the outbox, and
 * no completion request is sent. A drill that the server runs still completes its session.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createAppStore } from "@smriti/app-core";
import { AppStoreProvider } from "@smriti/app-core/react";
import { UIProvider } from "@smriti/ui-web";
import { ServicesProvider } from "../src/boot/context";
import type { Services } from "../src/boot/services";
import { validateEvent } from "../src/dev/fake-api/state";
import { ensureNamespaces, I18nProvider, preloadLocale } from "../src/lib/i18n";
import { Drill } from "../src/screens/practice/Practice";

const hoisted = vi.hoisted(() => ({
  navigate: vi.fn(),
  // The route topic is algebra; the one question is a trigonometry question, so its topic comes from its id.
  question: { id: "q.maths.trig.1", type: "mcq_single", source: "practice", options: [{ id: "a", text: "A" }, { id: "b", text: "B" }], answer: { option_ids: ["a"] } },
  subject: { id: "maths", name: "Maths", family: "maths", chapters: [{ id: "algebra", name: "Algebra", unit: "u1", index: 0, topics: [{ id: "maths.algebra", name: "Algebra basics" }] }] },
  completeServerSession: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => null),
  startServerSession: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => null),
  submitServerAnswer: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => null),
}));


vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<object>()),
  useNavigate: () => hoisted.navigate,
  useParams: () => ({ topicId: "maths.algebra" }),
  useSearch: () => ({ questions: hoisted.question.id }),
}));
vi.mock("../src/lib/content", async (orig) => ({
  ...(await orig<object>()),
  useCatalog: () => ({ isError: false, isPending: false, subjects: [hoisted.subject], refetch: () => undefined }),
  useBundle: () => ({ data: { bundle: { math: {}, media: {}, questions: {} }, baseUrl: "/c/" }, isPending: false, isError: false, fetchStatus: "idle", refetch: () => undefined }),
  useBundles: () => ({ pending: false, bundles: [{ math: {}, media: {}, questions: { [hoisted.question.id]: hoisted.question } }] }),
}));
vi.mock("../src/lib/practice", async (orig) => ({
  ...(await orig<object>()),
  completeServerSession: hoisted.completeServerSession,
  startServerSession: hoisted.startServerSession,
  submitServerAnswer: hoisted.submitServerAnswer,
  usePracticeLimits: () => ({ data: undefined }),
}));
vi.mock("../src/lib/pro", async (orig) => ({ ...(await orig<object>()), useIsPro: () => false }));
vi.mock("../src/lib/network", async (orig) => ({ ...(await orig<object>()), useOnline: () => true }));
vi.mock("../src/lib/f1", async (orig) => ({ ...(await orig<object>()), useF1Text: () => (key: string) => key }));
vi.mock("../src/screens/tutor/TutorButton", () => ({ TutorButton: () => null }));
vi.mock("@smriti/lesson-player-web", async (orig) => {
  const React = await import("react");
  return {
    ...(await orig<object>()),
    // A stub question view that picks option "a", so the drill can be checked without the question markup.
    QuestionView: ({ onDraft }: { onDraft: (answer: unknown) => void }) =>
      React.createElement("button", { type: "button", "data-testid": "pick-a", onClick: () => onDraft({ kind: "options", optionIds: ["a"] }) }),
  };
});

beforeAll(async () => {
  await preloadLocale("en");
  await ensureNamespaces(["practice", "ui"], "en");
});

function renderDrill(fakeApi: boolean) {
  const record = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
  const track = vi.fn();
  const store = createAppStore();
  const services = {
    fakeApi,
    newId: () => "sid-1",
    analytics: { track },
    record,
    flags: { get: () => 30 },
    store,
    planStore: { getState: () => ({ markDoneLocal: vi.fn() }) },
    client: {},
    logger: { warn: vi.fn() },
  } as unknown as Services;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <AppStoreProvider store={store}>
        <ServicesProvider services={services}>
          <I18nProvider brand={{ en: "Smriti", hi: "स्मृति" }}>
            <UIProvider locale="en">
              <Drill />
            </UIProvider>
          </I18nProvider>
        </ServicesProvider>
      </AppStoreProvider>
    </QueryClientProvider>,
  );
  return { record };
}

async function playOneQuestion(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByTestId("drill-start"));
  await user.click(await screen.findByTestId("pick-a"));
  await user.click(screen.getByTestId("drill-check"));
  await user.click(await screen.findByTestId("drill-next"));
}

describe("practice drill outcomes (PRC-04)", () => {
  it("outboxes each fake answer and the completion, and sends no completion request", async () => {
    const { record } = renderDrill(true);
    await playOneQuestion(userEvent.setup());
    await waitFor(() => expect(record).toHaveBeenCalledWith("practice_session_completed", expect.objectContaining({ answered: 1, correct: 1, kind: "drill" })));
    const answer = record.mock.calls.find(([type]) => type === "answer_submitted")?.[1];
    expect(answer).toEqual({ topic_id: "maths.trig", question_id: hoisted.question.id, context: "practice", response: ["a"], correct: true, attempt: 1, confidence: null, ms_to_answer: expect.any(Number) });
    expect(validateEvent({ event_id: "0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c", type: "answer_submitted", occurred_at: new Date().toISOString(), tz: "Asia/Kolkata", payload: answer } as Parameters<typeof validateEvent>[0])).toBeNull();
    expect(hoisted.completeServerSession).not.toHaveBeenCalled();
    expect(hoisted.submitServerAnswer).not.toHaveBeenCalled();
  });

  it("completes the server session and records no outbox answer when the server runs the drill", async () => {
    hoisted.startServerSession.mockResolvedValueOnce({ id: "srv-1", questions: [{ question_id: hoisted.question.id, topic_id: "maths.trig" }] });
    hoisted.submitServerAnswer.mockResolvedValueOnce({ check: { correct: true } });
    const { record } = renderDrill(false);
    await playOneQuestion(userEvent.setup());
    await waitFor(() => expect(hoisted.completeServerSession).toHaveBeenCalledWith(expect.anything(), "srv-1", "finished"));
    expect(hoisted.submitServerAnswer).toHaveBeenCalledWith(expect.anything(), "srv-1", expect.objectContaining({ questionId: hoisted.question.id, answer: { kind: "options", optionIds: ["a"] } }));
    expect(record).not.toHaveBeenCalled();
  });
});
