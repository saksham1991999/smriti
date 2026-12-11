/** LES-01.7: a sim that checks its own tasks reaches the lesson through the slot (as mobile's LessonSim). */
import { render } from "@testing-library/react";
import { beforeAll, expect, it, vi } from "vitest";
import type { SimSlot } from "@smriti/lesson-core";
import type { SimFrameProps } from "../src/components/SimFrame";
import { I18nProvider, preloadLocale } from "../src/lib/i18n";

const seen: { props: SimFrameProps | null } = { props: null };
vi.mock("../src/components/SimFrame", () => ({
  SimFrame: (p: SimFrameProps) => {
    seen.props = p;
    return null;
  },
  useSimIndex: () => ({ data: [{ id: "ohms-law-circuit", version: "1", entry: "index.html", aspect: "4:3", tasks: [{ id: "current-half-amp", prompt: { en: "", hi: "" }, check: { kind: "target", quantity: "current", value: 0.5, tolerance: 0.01 } }] }] }),
}));

beforeAll(() => preloadLocale("en"));

it("forwards the sim's own task results to the slot and gives the sim its task specs", async () => {
  const { LessonSim } = await import("../src/screens/lesson/LessonScreen");
  const onTaskResult = vi.fn();
  const card = { id: "c", type: "sim", sim: "s", title: "Lab", tasks: [{ id: "current-half-amp", prompt: "p", measurement: "current", expected: { value: 0.5, unit: "A" } }], fallback: { body: "" }, debrief: "" };
  const slot = { card, params: {}, tasks: card.tasks, online: true, onMeasurement: vi.fn(), onTaskResult, onSkip: vi.fn() } as unknown as SimSlot;
  render(
    <I18nProvider brand={{ en: "Smriti", hi: "स्मृति" }}>
      <LessonSim simId="ohms-law-circuit" card={card as never} slot={slot} onResult={() => undefined} />
    </I18nProvider>,
  );
  await vi.waitFor(() => expect(seen.props).not.toBeNull());
  expect(seen.props!.tasks?.map((x) => x.id)).toEqual(["current-half-amp"]);
  seen.props!.onTask?.({ taskId: "current-half-amp", status: "correct", tries: 1 } as never);
  seen.props!.onTask?.({ taskId: "current-half-amp", status: "wrong", tries: 2 } as never);
  seen.props!.onTask?.({ taskId: "current-half-amp", status: "pending", tries: 0 } as never);
  expect(onTaskResult.mock.calls).toEqual([
    ["current-half-amp", true],
    ["current-half-amp", false],
  ]);
});
