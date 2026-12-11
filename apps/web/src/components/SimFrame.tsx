import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createIframeHost, simIframeAttributes, type HostStatus, type ParamValues, type ReadyPayload, type Reading, type TaskProgress, type TaskSpec } from "@smriti/sim-bridge";
import { Spinner, Text } from "@smriti/ui-web";
import { useServices } from "../boot/context";
import { useI18n } from "../lib/i18n";
import { resolvedDark, useTheme } from "../lib/theme";
import { useUI } from "@smriti/ui-web";

export interface SimFrameProps {
  simId: string;
  title: string;
  /** "4:3" style ratio from the sim's manifest. */
  aspect?: string;
  params?: ParamValues;
  tasks?: TaskSpec[];
  onTask?: (p: TaskProgress) => void;
  onMeasurement?: (m: { taskId?: string; name: string; value: number; unit: string; context?: Reading[] }) => void;
  /** The sim's live readouts (sim-bridge `state`, rate-limited by the host), for LAB-04's readings strip. */
  onState?: (readings: Reading[]) => void;
  onStatus?: (s: HostStatus) => void;
  onReady?: (p: ReadyPayload) => void;
  /**
   * Set while the sim runs. `record` asks for a reading ([Record reading], answered through
   * `onMeasurement`); `check` asks the sim to check a task ([Check task], answered through `onTask`).
   */
  controlRef?: { current: SimControl | null };
}

/** `/sims/index.json` (scripts/copy-sims.mjs): each sim's current version and entry page. */
export function useSimIndex() {
  const s = useServices();
  return useQuery({
    queryKey: ["sims", "index"],
    staleTime: Infinity,
    queryFn: async () => {
      const r = await s.fetch("/sims/index.json");
      if (!r.ok) throw new Error(`sims ${r.status}`);
      return ((await r.json()) as { sims: { id: string; version: string; entry: string }[] }).sims;
    },
  });
}

/**
 * A sim from /sims/<id>/<version>/ (the CDN layout, R2 sims/{id}/{version}/) in a sandboxed iframe
 * (scripts only, opaque origin), driven through @smriti/sim-bridge. The version comes from
 * `/sims/index.json`. The sim never sees the app's storage, cookies or tokens.
 */
/**
 * The frame's height for a sim-reported content height (`resize`, CSS px): never shorter than the
 * aspect box (`width * ratio`), never taller than 2.5 viewports (a runaway value cannot break the
 * page). Null until the sim reports, so the aspect box stays the first size.
 */
export function simFrameHeight(reported: number | null | undefined, width: number, ratio: number, viewport: number): number | null {
  if (reported == null || !Number.isFinite(reported) || reported <= 0) return null;
  const min = Math.round(width * ratio);
  return Math.round(Math.min(Math.max(reported, min), Math.max(min, viewport * 2.5)));
}

export interface SimControl {
  record(taskId?: string): void;
  check(taskId: string): void;
  setActiveTask(taskId: string): void;
}

export function SimFrame({ simId, title, aspect = "4:3", params = {}, tasks = [], onTask, onMeasurement, onState, onStatus, onReady, controlRef }: SimFrameProps) {
  const ref = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // The sim's own content height (sim-bridge `resize`), for the sim at `src` only.
  const [size, setSize] = useState<{ src: string; height: number } | null>(null);
  const { locale, t } = useI18n();
  const { reducedMotion } = useUI();
  const mode = useTheme((s) => s.mode);
  const [status, setStatus] = useState<HostStatus>("idle");
  const index = useSimIndex();
  const sim = index.data?.find((x) => x.id === simId);
  const src = sim ? `/sims/${encodeURIComponent(sim.id)}/${encodeURIComponent(sim.version)}/${sim.entry}` : null;
  const missing = index.isError || (index.isSuccess && !sim);
  const cb = useRef({ onTask, onMeasurement, onState, onStatus, onReady });
  cb.current = { onTask, onMeasurement, onState, onStatus, onReady };

  const [w, h] = aspect.split(":").map(Number);
  const ratio = (h || 3) / (w || 4);
  useEffect(() => {
    const iframe = ref.current;
    if (!iframe || !src) return;
    const host = createIframeHost({
      iframe,
      allowedOrigins: [location.origin],
      allowOpaqueOrigin: true,
      expectedSimId: simId,
      init: { locale, theme: resolvedDark(mode) ? "dark" : "light", reducedMotion, lowPower: false, params, tasks },
      onResize: ({ height }) => {
        const el = box.current;
        const next = el ? simFrameHeight(height, el.clientWidth, ratio, window.innerHeight) : null;
        if (next !== null) setSize((x) => (x?.src === src && x.height === next ? x : { src, height: next }));
      },
      onEvent: (e) => {
        if (e.kind === "status") {
          setStatus(e.status);
          cb.current.onStatus?.(e.status);
        } else if (e.kind === "task") cb.current.onTask?.(e.progress);
        else if (e.kind === "ready") cb.current.onReady?.(e.payload);
        else if (e.kind === "message" && e.message.type === "measurement") {
          const m = e.message.payload;
          cb.current.onMeasurement?.({ taskId: m.taskId, name: m.name, value: m.value, unit: m.unit, context: m.context });
        } else if (e.kind === "message" && e.message.type === "state") cb.current.onState?.(e.message.payload.readings);
      },
    });
    iframe.src = src;
    if (controlRef)
      controlRef.current = { record: (id) => host.session.record(id), check: (id) => host.session.check(id), setActiveTask: (id) => host.session.setActiveTask(id) };
    return () => {
      if (controlRef) controlRef.current = null;
      host.destroy();
    };
    // The sim restarts only when a different sim is shown; locale and theme changes go through set_params later.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simId, src]);

  const attrs = simIframeAttributes(title);
  const height = size?.src === src ? size.height : null;
  return (
    // The aspect box first, then the sim's reported height; no height transition (no motion to reduce).
    <div
      ref={box}
      className="relative w-full overflow-hidden rounded-card bg-surface-sunken"
      style={height !== null ? { height } : { aspectRatio: `${w || 4} / ${h || 3}` }}
      data-testid="sim-frame"
      data-status={missing ? "failed" : status}
      data-height={height ?? undefined}
    >
      <iframe
        ref={ref}
        title={attrs.title}
        sandbox={attrs.sandbox}
        referrerPolicy="no-referrer"
        loading="eager"
        className="absolute inset-0 size-full border-0"
      />
      {!missing && (status === "idle" || status === "waiting_hello" || status === "initializing") && (
        <div className="absolute inset-0 grid place-items-center">
          <Spinner label={t("learn:WEB-01.loading")} />
        </div>
      )}
      {(status === "failed" || missing) && (
        <div className="absolute inset-0 grid place-items-center p-4" role="alert">
          <Text tone="muted" align="center">
            {t("learn:WEB-01.load_error")}
          </Text>
        </div>
      )}
    </div>
  );
}
