import type { PetMood, PetSpecies } from "@smriti/tokens/ui";
import type { PetRenderer } from "@smriti/ui-web";

/** The plush mascot folders under /mascots/, by the pet's species (onboarding ONB-10 picks cat = Miso or dog = Bruno). */
const slug: Record<PetSpecies, string> = { cat: "miso", dog: "bruno" };

/** The move each mood plays — the animated counterpart of the still mapping in @smriti/tokens/ui moodPose. */
const move: Record<PetMood, string> = {
  happy: "idle",
  excited: "celebrate",
  proud: "celebrate",
  curious: "hello",
  thinking: "think",
  sleepy: "sleep",
  tired: "sleep",
  sadButHopeful: "oops",
  resting: "sleep",
};

/** The pose still for reduced motion (the same pose the animated move uses). */
const pose: Record<PetMood, string> = {
  happy: "idle",
  excited: "celebrate",
  proud: "celebrate",
  curious: "wave",
  thinking: "think",
  sleepy: "sleep",
  tired: "sleep",
  sadButHopeful: "oops",
  resting: "sleep",
};

/**
 * The animated plush pet (brand/MASCOTS.md): the mascot-view runtime driving every PetView in the
 * app. Reduced motion renders the pose still, mirroring the Illustration fallback.
 */
export const mascotPetRenderer: PetRenderer = ({ species, mood, size, alt, reducedMotion }) => {
  const s = slug[species] ?? "miso";
  if (reducedMotion) {
    return (
      <img
        src={`/mascots/${s}/${pose[mood] ?? "idle"}.webp`}
        alt={alt ?? ""}
        aria-hidden={alt ? undefined : true}
        width={size}
        height={size}
        decoding="async"
        draggable={false}
        className="block h-full w-full select-none object-contain"
      />
    );
  }
  return (
    <mascot-view
      src={`/mascots/${s}`}
      state={move[mood] ?? "idle"}
      lazy
      role={alt ? "img" : undefined}
      aria-label={alt}
      style={{ width: "100%", height: "100%" }}
    />
  );
};
