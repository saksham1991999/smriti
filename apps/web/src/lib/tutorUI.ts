/**
 * The tutor panel's UI state (AI-01, AI-02): whether it is open and on which context. Kept apart
 * from lib/tutor (the server calls), because the shell loads this on the first screen and the
 * chat code loads with the panel.
 */
import { create } from "zustand";

/** What the tutor is asked about: `card:{topic}:{mode}:{n}`, `question:{id}`, `topic:{id}`, `lab:{id}`, `doubt:{photo}`. */
export interface TutorContext {
  ref: string;
  kind: "card" | "question" | "topic" | "concept" | "lab" | "doubt";
  /** Shown on the context chip ("Asking about: …"). */
  title: string;
  /** An existing chat to continue (AI-19 [Ask a follow-up]: the photo doubt's own session). */
  sessionId?: string;
}

interface TutorUI {
  open: boolean;
  context: TutorContext | null;
  /** Text placed in the field, never sent until the student taps Send (HOME-05). */
  prefill: string;
  /** Screens that show AI-01 register their context here; the panel opens on it. */
  available: TutorContext | null | undefined;
  openTutor(context?: TutorContext | null, prefill?: string): void;
  close(): void;
  setAvailable(context: TutorContext | null | undefined): void;
}

export const useTutorUI = create<TutorUI>((set, get) => ({
  open: false,
  context: null,
  prefill: "",
  available: undefined,
  openTutor(context, prefill = "") {
    set({ open: true, context: context === undefined ? (get().available ?? null) : context, prefill });
  },
  close() {
    set({ open: false, prefill: "" });
  },
  setAvailable(available) {
    set({ available });
  },
}));
