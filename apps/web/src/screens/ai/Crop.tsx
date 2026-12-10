/**
 * AI-17 crop and rotate on the web: the photo on a canvas, a crop box with four corner handles
 * (drag them, or focus one and use the arrow keys; Shift moves further), quarter turns that turn the
 * box with the photo, and a reset.
 * [Use photo] cuts the turned photo to the box in the browser (lib/photoDoubt `cropPhoto`), so only
 * that part is uploaded. No auto-crop: the box starts on the whole photo.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Button, Spinner, Text } from "@smriti/ui-web";
import { useI18n } from "../../lib/i18n";
import { cropPhoto, drawTurned, turnedSize, type CropRect } from "../../lib/photoDoubt";
import { PageColumns } from "../phase2/shared/Page";
import { useAiText, useW2Text } from "./pending";

const FULL: CropRect = { x: 0, y: 0, w: 1, h: 1 };
/** The smallest box, as a fraction of each side. */
const MIN = 0.1;
const CORNERS = ["top_left", "top_right", "bottom_left", "bottom_right"] as const;
type Corner = (typeof CORNERS)[number];
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const cornerAt = (r: CropRect, c: Corner) => ({ x: c.endsWith("left") ? r.x : r.x + r.w, y: c.startsWith("top") ? r.y : r.y + r.h });

/** The box with corner `c` moved to (px, py), kept inside the photo and at least MIN on each side. */
export function moveCorner(r: CropRect, c: Corner, px: number, py: number): CropRect {
  let [x0, y0, x1, y1] = [r.x, r.y, r.x + r.w, r.y + r.h];
  if (c.endsWith("left")) x0 = clamp(px, 0, x1 - MIN);
  else x1 = clamp(px, x0 + MIN, 1);
  if (c.startsWith("top")) y0 = clamp(py, 0, y1 - MIN);
  else y1 = clamp(py, y0 + MIN, 1);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The same part of the photo after a quarter turn to the left: (x, y) goes to (y, 1 - x). */
export const turnLeft = (r: CropRect): CropRect => ({ x: r.y, y: Math.max(0, 1 - r.x - r.w), w: r.h, h: r.w });

export function Crop({ photo, onUse, onRetake, onError }: { photo: Blob; onUse: (cropped: Blob) => void; onRetake: () => void; onError: () => void }) {
  const { t } = useI18n();
  const ai = useAiText();
  const w2 = useW2Text();
  const hintId = useId();
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const failed = useRef(onError);
  failed.current = onError;
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [turns, setTurns] = useState(0);
  const [rect, setRect] = useState<CropRect>(FULL);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    let made: ImageBitmap | null = null;
    createImageBitmap(photo).then(
      (b) => (live ? setBitmap((made = b)) : b.close()),
      () => live && failed.current(),
    );
    return () => {
      live = false;
      made?.close();
    };
  }, [photo]);

  // A preview copy at most 1024 px on the long edge; the upload is cut from the full photo.
  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx || !bitmap) return;
    const out = turnedSize(bitmap.width, bitmap.height, turns);
    const k = Math.min(1, 1024 / Math.max(out.width, out.height));
    c.width = Math.round(out.width * k);
    c.height = Math.round(out.height * k);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawTurned(ctx, bitmap, turns);
  }, [bitmap, turns]);

  const handle = (c: Corner) => ({
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => e.currentTarget.setPointerCapture(e.pointerId),
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
      const b = box.current?.getBoundingClientRect();
      if (!b || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
      setRect((r) => moveCorner(r, c, (e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height));
    },
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
      const d = ARROWS[e.key];
      if (!d) return;
      e.preventDefault();
      const step = e.shiftKey ? 0.05 : 0.01;
      setRect((r) => {
        const p = cornerAt(r, c);
        return moveCorner(r, c, p.x + d[0] * step, p.y + d[1] * step);
      });
    },
  });

  const use = async () => {
    setBusy(true);
    try {
      onUse(await cropPhoto(photo, turns, rect));
    } catch {
      onError();
    } finally {
      setBusy(false);
    }
  };

  const out = bitmap ? turnedSize(bitmap.width, bitmap.height, turns) : null;
  const whole = rect.x === 0 && rect.y === 0 && rect.w === 1 && rect.h === 1;
  return (
    <PageColumns
      left={
        <div className="flex flex-col gap-3" data-testid="ai-17">
          <div className="flex flex-wrap gap-2">
            {/* A quarter turn to the left each press (four presses come back round). */}
            <Button label={t("tutor_social:AI-17.rotate")} icon="ArrowCounterClockwise" variant="ghost" size="sm" disabled={!bitmap || busy} onPress={() => { setTurns((n) => (n + 3) % 4); setRect(turnLeft); }} testID="photo-rotate" />
            {/* Only when there is a crop to undo. */}
            {!whole && <Button label={w2("AI-17.reset")} variant="ghost" size="sm" disabled={busy} onPress={() => setRect(FULL)} testID="photo-crop-reset" />}
          </div>
          {/* The padding keeps the corner handles whole at the photo's edges. */}
          <div className="rounded-card bg-surface-sunken p-3">
            {out ? (
              <div ref={box} role="group" aria-label={w2("AI-17.crop_area")} className="relative mx-auto" style={{ width: `min(100%, calc(60vh * ${out.width / out.height}))`, aspectRatio: `${out.width} / ${out.height}` }} data-testid="photo-preview" data-turns={turns}>
                <canvas ref={canvas} role="img" aria-label={ai("AI-18.photo_alt")} className="absolute inset-0 size-full" data-testid="photo-crop-canvas" />
                <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
                  <div className="absolute border-2 border-primary shadow-[0_0_0_100vmax_var(--sm-scrim)]" style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` }} data-testid="photo-crop-box" />
                </div>
                {CORNERS.map((c) => {
                  const p = cornerAt(rect, c);
                  return (
                    <button
                      key={c}
                      type="button"
                      aria-label={w2(`AI-17.handle_${c}` as const)}
                      aria-describedby={hintId}
                      {...handle(c)}
                      className="sm-hit absolute size-6 -translate-x-1/2 -translate-y-1/2 touch-none rounded-full border-2 border-primary bg-surface focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-primary"
                      style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
                      data-testid={`photo-crop-${c}`}
                    />
                  );
                })}
              </div>
            ) : (
              <div className="grid min-h-24 place-items-center">
                <Spinner label={t("learn:WEB-01.loading")} />
              </div>
            )}
          </div>
          <p id={hintId} className="sr-only">
            {w2("AI-17.handle_hint")}
          </p>
        </div>
      }
      right={
        <div className="flex flex-col gap-3">
          <Text tone="muted">{t("tutor_social:AI-17.hint")}</Text>
          <Button label={t("tutor_social:AI-17.use_photo")} disabled={!bitmap} loading={busy} onPress={() => void use()} testID="photo-use" />
          <Button label={t("tutor_social:AI-17.retake")} variant="ghost" disabled={busy} onPress={onRetake} testID="photo-retake" />
        </div>
      }
    />
  );
}
