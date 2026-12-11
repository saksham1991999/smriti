/**
 * Sound on the web: lesson-core's `AudioPort` on one `HTMLAudioElement` (card narration, LES-01
 * [Listen]), and the app's sound setting (SET-08 "Sounds"), kept in this browser. Muted means
 * narration never starts by itself and stops if it is playing; a tap on [Listen] still plays.
 */
import { create } from "zustand";
import type { AudioEvent, AudioPort } from "@smriti/lesson-core";
import { prefs } from "../platform/web";

/** One track at a time: `play` replaces whatever was playing. Position events every 250 ms at most. */
export function createAudioPort(audio: HTMLAudioElement = new Audio()): AudioPort {
  const listeners = new Set<(e: AudioEvent) => void>();
  const emit = (e: AudioEvent) => listeners.forEach((l) => l(e));
  let lastPosition = -Infinity;
  audio.preload = "auto";
  audio.addEventListener("ended", () => emit({ type: "ended" }));
  audio.addEventListener("error", () => {
    if (audio.getAttribute("src")) emit({ type: "error" });
  });
  audio.addEventListener("timeupdate", () => {
    const ms = Math.round(audio.currentTime * 1000);
    if (Math.abs(ms - lastPosition) < 250) return;
    lastPosition = ms;
    emit({ type: "position", ms });
  });
  // A play() the browser refuses (no user gesture yet, a bad file) ends the track for the player.
  const start = () => void audio.play()?.catch(() => emit({ type: "error" }));
  return {
    play(src) {
      audio.pause();
      audio.src = src;
      audio.currentTime = 0;
      lastPosition = -Infinity;
      start();
    },
    pause: () => audio.pause(),
    resume: start,
    stop() {
      audio.pause();
      if (audio.getAttribute("src")) {
        audio.removeAttribute("src");
        audio.load();
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

interface SoundPref {
  muted: boolean;
  setMuted(muted: boolean): void;
}

/** SET-08 "Sounds": on unless this browser turned it off (`smriti.pref.sound` = "off"). */
export const useSound = create<SoundPref>((set) => ({
  muted: prefs.get("sound") === "off",
  setMuted(muted) {
    prefs.set("sound", muted ? "off" : null);
    set({ muted });
  },
}));
