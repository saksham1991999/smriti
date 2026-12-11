import type { TypedBundle } from "@smriti/content-schema/runtime";
import { createI18n } from "@smriti/i18n";
import { lessonConfig, planLesson, type LessonSession, type RolePlaySlotProps, type SimSlot } from "@smriti/lesson-core";
import { UIProvider, Text } from "@smriti/ui-native";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Pressable } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { LessonPlayer, type LessonPlayerProps, type SimHostApi } from "../src";

const SEED = join(__dirname, "../../../tools/content-publish/out/seed/fx/en/bundles");
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
const i18n = createI18n({ locale: "en", brand: "Smriti" });
const config = lessonConfig({ firstTry: 10, secondTry: 5, attempt: 1, complete: 20, combo: 10 });

/** The fixture plan and index of the first card of a type (topic C has the role play, topic B the sim). */
function at(topic: string, type: string, mode: "deep_dive" | "little" = "deep_dive") {
  const file = readdirSync(SEED).find((f) => f.startsWith(`fx.chapter-a.${topic}.deep_dive.en.`));
  if (!file) throw new Error(`run publish:fixtures first: no ${topic} in ${SEED}`);
  const bundle = JSON.parse(readFileSync(join(SEED, file), "utf8")) as TypedBundle;
  for (const biteId of [undefined, "bite-1", "bite-2"]) {
    const plan = planLesson(bundle, { mode, bundleVersion: file.split(".").at(-2)!, examDepth: null, config, biteId });
    const index = plan.cards.findIndex((c) => c.card?.type === type);
    if (index >= 0) return { bundle, plan, index, key: plan.cards[index]!.key };
  }
  throw new Error(`no ${type} card in ${topic}`);
}

async function setup(topic: string, type: string, extra: Partial<LessonPlayerProps> = {}, mode: "deep_dive" | "little" = "deep_dive") {
  const { bundle, plan, index, key } = at(topic, type, mode);
  const ref: { current: LessonSession | null } = { current: null };
  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <UIProvider mode="light" locale="en" reducedMotion>
        <LessonPlayer
          plan={plan}
          bundle={bundle}
          config={config}
          tz="Asia/Kolkata"
          t={i18n.t}
          resolveMedia={() => undefined}
          resumeIndex={index}
          sessionRef={ref}
          onEvent={() => undefined}
          onComplete={() => undefined}
          onPreviewEnd={() => undefined}
          onRequestExit={() => undefined}
          {...extra}
        />
      </UIProvider>
    </SafeAreaProvider>,
  );
  return { index, key, state: () => ref.current!.state };
}

const Tap = ({ id, onPress }: { id: string; onPress: () => void }) => (
  <Pressable testID={id} onPress={onPress}>
    <Text>{id}</Text>
  </Pressable>
);

describe("role-play slot", () => {
  const host = (got: RolePlaySlotProps[]) => (props: RolePlaySlotProps) => {
    got.push(props);
    return (
      <>
        <Text>{props.card.opening_line}</Text>
        <Tap id="rp-done" onPress={props.onComplete} />
        <Tap id="rp-skip" onPress={props.onSkip} />
      </>
    );
  };

  it("hosts the view in place, hides the footer, and [Continue lesson] moves on with no miss", async () => {
    const got: RolePlaySlotProps[] = [];
    const { index, key, state } = await setup("topic-c", "roleplay", { renderRolePlay: host(got) });
    expect(screen.getByTestId("card-roleplay-hosted")).toBeTruthy();
    expect(screen.getByText("Fixture line C10")).toBeTruthy();
    expect(got.at(-1)).toMatchObject({ locale: "en", online: true });
    expect(screen.queryByTestId("lesson-continue")).toBeNull();
    expect(screen.queryByTestId("skip-online")).toBeNull();
    await fireEvent.press(screen.getByTestId("rp-done"));
    expect(state().index).toBe(index + 1);
    expect(state().outcomes[key]?.skipped ?? false).toBe(false);
  });

  it("[Skip] records a skip, never a miss; offline the view still gets the card", async () => {
    const got: RolePlaySlotProps[] = [];
    const { index, key, state } = await setup("topic-c", "roleplay", { renderRolePlay: host(got), online: false });
    expect(got.at(-1)?.online).toBe(false);
    await fireEvent.press(screen.getByTestId("rp-skip"));
    expect(state().index).toBe(index + 1);
    expect(state().outcomes[key]).toMatchObject({ skipped: true, correct: null });
  });

  it("without the prop the card is exactly as before", async () => {
    const { index, state } = await setup("topic-c", "roleplay", { renderRolePlay: () => null });
    expect(screen.getByTestId("card-online-only")).toBeTruthy();
    expect(screen.queryByTestId("card-roleplay-hosted")).toBeNull();
    expect(screen.getByTestId("lesson-continue")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("skip-online"));
    expect(state().index).toBe(index + 1);
  });
});

describe("sim slot", () => {
  const host = (offlineFallback = false) => (_card: unknown, slot: SimSlot) =>
    offlineFallback && !slot.online ? null : (
      <>
        <Tap id="sim-right" onPress={() => slot.onMeasurement("task-1", { value: 2000, unit: "mA" })} />
        <Tap id="sim-wrong" onPress={() => slot.onMeasurement("task-1", { value: 9, unit: "A" })} />
        <Tap id="sim-result" onPress={() => slot.onTaskResult("task-1", true)} />
        <Tap id="sim-skip" onPress={slot.onSkip} />
      </>
    );

  it("a passing measurement finishes the task and unlocks Continue", async () => {
    const { key, state } = await setup("topic-b", "sim", { renderSim: host() });
    expect(state().pendingTask).toBe(true);
    await fireEvent.press(screen.getByTestId("sim-right"));
    expect(state().pendingTask).toBe(false);
    expect(state().outcomes[key]).toMatchObject({ correct: true });
  });

  it("a failing measurement is recorded as wrong", async () => {
    const { key, state } = await setup("topic-b", "sim", { renderSim: host() });
    await fireEvent.press(screen.getByTestId("sim-wrong"));
    expect(state().outcomes[key]).toMatchObject({ correct: false });
  });

  it("a result the sim checked itself counts", async () => {
    const { key, state } = await setup("topic-b", "sim", { renderSim: host() });
    await fireEvent.press(screen.getByTestId("sim-result"));
    expect(state().outcomes[key]).toMatchObject({ correct: true });
  });

  it("[Skip] is never wrong", async () => {
    const { key, state } = await setup("topic-b", "sim", { renderSim: host() });
    await fireEvent.press(screen.getByTestId("sim-skip"));
    expect(state().outcomes[key]).toMatchObject({ skipped: true, correct: null });
  });

  it("offline (host returns null) or no renderer: the static fallback with [Skip task]", async () => {
    const { key, state } = await setup("topic-b", "sim", { renderSim: host(true), online: false });
    expect(screen.queryByTestId("sim-right")).toBeNull();
    expect(screen.getByText(i18n.t("learn:WEB-02.lab_fallback_title"))).toBeTruthy();
    await fireEvent.press(screen.getByTestId("skip-task"));
    expect(state().outcomes[key]).toMatchObject({ skipped: true });
  });

  it("the old native names (`measure`, `skip`) still work", async () => {
    const legacy = (_c: unknown, api: SimHostApi) => <Tap id="sim-legacy" onPress={() => api.measure("task-1", { value: 2, unit: "A" })} />;
    const { key, state } = await setup("topic-b", "sim", { renderSim: legacy });
    await fireEvent.press(screen.getByTestId("sim-legacy"));
    expect(state().outcomes[key]).toMatchObject({ correct: true });
  });
});

describe("role-play card (fix round 1)", () => {
  it("is never hosted for a little learner: the fallback shows", async () => {
    const render = jest.fn(() => <Text>host</Text>);
    await setup("topic-c", "roleplay", { renderRolePlay: render }, "little");
    expect(render).not.toHaveBeenCalled();
    expect(screen.getByTestId("card-online-only")).toBeTruthy();
  });

  it("with no host, the footer [Continue] records a skip, never a miss", async () => {
    const { index, key, state } = await setup("topic-c", "roleplay");
    await fireEvent.press(screen.getByTestId("lesson-continue"));
    expect(state().index).toBe(index + 1);
    expect(state().outcomes[key]).toMatchObject({ skipped: true, correct: null });
  });
});

describe("video slot", () => {
  it("online, the host's player replaces the banner; offline, the banner stays", async () => {
    const seen: string[] = [];
    const host = (card: { youtube_id: string }) => {
      seen.push(card.youtube_id);
      return <Text>player</Text>;
    };
    await setup("topic-c", "video", { renderVideo: host });
    expect(screen.getByTestId("card-video")).toBeTruthy();
    expect(seen.at(-1)).toBe("fixture0001");
    await setup("topic-c", "video", { renderVideo: host, online: false });
    expect(screen.getByTestId("card-online-only")).toBeTruthy();
  });
});
