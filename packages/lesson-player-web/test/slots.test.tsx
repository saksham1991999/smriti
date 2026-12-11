import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { UIProvider } from "@smriti/ui-web";
import type { LessonSession, RolePlaySlotProps, SimSlot } from "@smriti/lesson-core";
import { LessonPlayer, type LessonPlayerProps, type SimHostApi } from "../src";
import { CONFIG, plan, tEn } from "./bundles";

/** The fixture plan and index of the first card of a type (topic C has the role play, topic B the sim). */
function at(topic: string, type: string, mode: "deep_dive" | "little" = "deep_dive") {
  for (const biteId of [undefined, "bite-1", "bite-2"]) {
    const p = plan(topic, { biteId, mode });
    const index = p.plan.cards.findIndex((c) => c.card?.type === type);
    if (index >= 0) return { p, index, key: p.plan.cards[index]!.key };
  }
  throw new Error(`no ${type} card in ${topic}`);
}

function setup(topic: string, type: string, extra: Partial<LessonPlayerProps> = {}, mode: "deep_dive" | "little" = "deep_dive") {
  const { p, index, key } = at(topic, type, mode);
  const ref: { current: LessonSession | null } = { current: null };
  const user = userEvent.setup();
  render(
    <UIProvider locale="en">
      <LessonPlayer
        plan={p.plan}
        bundle={p.bundle}
        config={CONFIG}
        tz="Asia/Kolkata"
        t={tEn}
        contentBaseUrl="/c/"
        resumeIndex={index}
        sessionRef={ref}
        onEvent={() => undefined}
        onComplete={() => undefined}
        onPreviewEnd={() => undefined}
        onRequestExit={() => undefined}
        {...extra}
      />
    </UIProvider>,
  );
  const state = () => ref.current!.state;
  return { user, index, key, state };
}

describe("role-play slot", () => {
  const host = (got: RolePlaySlotProps[]) => (props: RolePlaySlotProps) => {
    got.push(props);
    return (
      <div>
        <p>{props.card.opening_line}</p>
        <button type="button" data-testid="rp-done" onClick={props.onComplete}>
          done
        </button>
        <button type="button" data-testid="rp-skip" onClick={props.onSkip}>
          skip
        </button>
      </div>
    );
  };

  it("hosts the view in place, hides the player's footer, and [Continue lesson] moves on with no miss", async () => {
    const got: RolePlaySlotProps[] = [];
    const { user, index, key, state } = setup("topic-c", "roleplay", { renderRolePlay: host(got) });
    expect(screen.getByTestId("roleplay-hosted")).toHaveTextContent("Fixture line C10");
    expect(got.at(-1)).toMatchObject({ locale: "en", online: true, card: { type: "roleplay", suggested_replies: ["Fixture reply 1", "Fixture reply 2"] } });
    expect(screen.queryByTestId("lesson-continue")).toBeNull();
    expect(screen.queryByTestId("lesson-skip-online")).toBeNull();
    // No empty sticky footer band over the bottom of the hosted view.
    expect(screen.queryByTestId("lesson-footer")).toBeNull();
    expect(screen.queryByTestId("online-only")).toBeNull();
    await user.click(screen.getByTestId("rp-done"));
    expect(state().index).toBe(index + 1);
    expect(state().outcomes[key]?.skipped ?? false).toBe(false);
  });

  it("[Skip] records a skip, never a miss; offline the view still gets the card", async () => {
    const got: RolePlaySlotProps[] = [];
    const { user, index, key, state } = setup("topic-c", "roleplay", { renderRolePlay: host(got), online: false });
    expect(got.at(-1)?.online).toBe(false);
    await user.click(screen.getByTestId("rp-skip"));
    expect(state().index).toBe(index + 1);
    expect(state().outcomes[key]).toMatchObject({ skipped: true, correct: null });
  });

  it("without the prop (or when it returns null) the card is exactly as before", async () => {
    for (const extra of [{}, { renderRolePlay: () => null }]) {
      const { user, index, state } = setup("topic-c", "roleplay", extra);
      expect(screen.queryByTestId("roleplay-hosted")).toBeNull();
      expect(screen.getByTestId("online-only")).toHaveTextContent(tEn("learn:WEB-02.roleplay_unavailable"));
      expect(screen.getByTestId("lesson-footer")).toContainElement(screen.getByTestId("lesson-skip-online"));
      await user.click(screen.getByTestId("lesson-skip-online"));
      expect(state().index).toBe(index + 1);
      cleanup();
    }
  });
});

describe("sim slot", () => {
  const host =
    (slots: SimSlot[], opts: { offlineFallback?: boolean } = {}) =>
    (_card: unknown, slot: SimSlot) => {
      slots.push(slot);
      if (opts.offlineFallback && !slot.online) return null;
      return (
        <div data-testid="sim-live">
          <button type="button" data-testid="sim-right" onClick={() => slot.onMeasurement("task-1", { value: 2000, unit: "mA" })}>
            right
          </button>
          <button type="button" data-testid="sim-wrong" onClick={() => slot.onMeasurement("task-1", { value: 9, unit: "A" })}>
            wrong
          </button>
          <button type="button" data-testid="sim-skip" onClick={slot.onSkip}>
            skip
          </button>
        </div>
      );
    };

  it("a passing measurement finishes the task: Continue unlocks and the debrief shows", async () => {
    const slots: SimSlot[] = [];
    const { user, key, state } = setup("topic-b", "sim", { renderSim: host(slots) });
    expect(slots.at(-1)).toMatchObject({ online: true, tasks: [{ id: "task-1" }] });
    expect(screen.getByTestId("lesson-continue")).toBeDisabled();
    await user.click(screen.getByTestId("sim-right"));
    expect(screen.getByTestId("lesson-continue")).toBeEnabled();
    expect(state().outcomes[key]).toMatchObject({ correct: true });
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("a failing measurement is recorded as wrong; [Skip] is never wrong", async () => {
    const a = setup("topic-b", "sim", { renderSim: host([]) });
    await a.user.click(screen.getByTestId("sim-wrong"));
    expect(a.state().outcomes[a.key]).toMatchObject({ correct: false });
    cleanup();
    const b = setup("topic-b", "sim", { renderSim: host([]) });
    await b.user.click(screen.getByTestId("sim-skip"));
    expect(b.state().outcomes[b.key]).toMatchObject({ skipped: true, correct: null });
    expect(screen.getByTestId("lesson-continue")).toBeEnabled();
  });

  it("offline (host returns null) or no renderer: the static fallback, and [Skip task] still works", async () => {
    const { user, state, key } = setup("topic-b", "sim", { renderSim: host([], { offlineFallback: true }), online: false });
    expect(screen.queryByTestId("sim-live")).toBeNull();
    expect(screen.getByTestId("lab-fallback")).toBeInTheDocument();
    await user.click(screen.getByTestId("lesson-skip-task"));
    expect(state().outcomes[key]).toMatchObject({ skipped: true });
    cleanup();
    setup("topic-b", "sim");
    expect(screen.getByTestId("lab-fallback")).toBeInTheDocument();
  });

  it("the old web signature (`reportTask`) still works", async () => {
    const legacy = vi.fn((_c: unknown, api: SimHostApi) => (
      <button type="button" data-testid="sim-legacy" onClick={() => api.reportTask("task-1", { value: 2, unit: "A" })}>
        legacy
      </button>
    ));
    const { user, key, state } = setup("topic-b", "sim", { renderSim: legacy });
    await user.click(screen.getByTestId("sim-legacy"));
    expect(state().outcomes[key]).toMatchObject({ correct: true });
  });
});

describe("role-play slot (fix round 1)", () => {
  const host = () => <div data-testid="rp-host" />;

  it("is never hosted for a little learner: the fallback shows", () => {
    const render = vi.fn(host);
    setup("topic-c", "roleplay", { renderRolePlay: render }, "little");
    expect(render).not.toHaveBeenCalled();
    expect(screen.queryByTestId("roleplay-hosted")).toBeNull();
    expect(screen.getByTestId("online-only")).toBeInTheDocument();
  });

  it("hides Back while the role play is hosted (going back would drop the chat)", () => {
    setup("topic-c", "roleplay", { renderRolePlay: host });
    expect(screen.getByTestId("rp-host")).toBeInTheDocument();
    expect(screen.queryByTestId("lesson-back")).toBeNull();
    cleanup();
    setup("topic-c", "roleplay");
    expect(screen.getByTestId("lesson-back")).toBeInTheDocument();
  });
});
