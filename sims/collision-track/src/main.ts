import '@smriti/sim-kit/styles.css';
import './sim.css';
import type { JsonObject, Reading, TaskSpec } from '@smriti/sim-bridge';
import {
  attr,
  button,
  choice,
  defaultParams,
  familyForSubject,
  group,
  h,
  icon,
  mountSim,
  numberParam,
  rangeOf,
  readingMaker,
  recordReading,
  resolveParams,
  slider,
  spokenValue,
  svg,
  withUnit,
  type ParamsSchema,
  type SimController,
  type SimManifest,
  type SimRuntime,
} from '@smriti/sim-kit';
import manifestJson from '../manifest.json';
import en from '../strings.en.json';
import hi from '../strings.hi.json';
import { outcome, recordedName, type Collision, type Outcome } from './model';

/** The host's active task, for a record request that names none (set once the sim is mounted). */
let activeTask: () => string | undefined = () => undefined;

const manifest = manifestJson as unknown as SimManifest;
const schema = manifest.params as ParamsSchema;
const reading = readingMaker(manifest);
/** Readings the tasks need but the readout row does not show (the sliders already do). */
const hidden = (name: string, value: number, precision: number): Reading => {
  const { label: _label, ...rest } = reading(name, value, precision);
  return rest;
};

/* Scene geometry, in SVG user units. The track is TRACK_LEN "track units" long; it has no distance
   scale, because only the velocities are measured. */
const W = 360;
const H = 318;
const X0 = 18;
const X1 = W - 18;
const TRACK_LEN = 10;
const PX = (X1 - X0) / TRACK_LEN;
const RAIL_Y = 97;
const BODY_TOP = 60;
const BODY_H = 28;
const CART2_X = 6;
/** Track units per second for each m/s, so 4 m/s reaches cart 2 in about 1.2 s on screen. */
const RATE = 0.8;
/** Seconds the carts keep moving after the collision, unless one reaches the end of the track. */
const AFTER_S = 3;
/** Arrow length in px for each m/s. */
const ARROW_PX = 9;
const BAR_X = 88;
const BAR_W = 170;
const BAR_H = 12;
const KE_AFTER_Y = 292;

type Phase = 'ready' | 'approach' | 'after';

/** A heavier cart is drawn wider (data, not decoration). */
const cartWidth = (m: number): number => 1 + 0.2 * m;

function mount(rt: SimRuntime): SimController {
  const { i18n } = rt;
  const p = resolveParams(schema, rt.params);
  const initial = { m1: numberParam(p, 'm1'), m2: numberParam(p, 'm2'), v1: numberParam(p, 'v1'), elastic: numberParam(p, 'elastic') === 1 };
  const cfg = { ...initial };
  let phase: Phase = 'ready';
  let x1 = 0;
  let x2 = CART2_X;
  let afterT = 0;
  let done = false;
  let playing = false;

  const setup = (): Collision => ({ m1: cfg.m1, m2: cfg.m2, v1: cfg.v1, elastic: cfg.elastic });
  const result = (): Outcome | null => (phase === 'after' ? outcome(setup()) : null);
  const startX1 = (): number => 0.3 + cartWidth(cfg.m1) / 2;
  const contactX1 = (): number => x2 - (cartWidth(cfg.m1) + cartWidth(cfg.m2)) / 2;
  const kindKey = (): 'elastic' | 'stick' => (cfg.elastic ? 'elastic' : 'stick');

  /** Spoken form for screen readers; joules and kg m/s are not in the kit's unit table. */
  const spoken = (v: number, d: number, unit: string): string => {
    const n = i18n.num(v, d);
    if (unit === 'J') return `${n} ${i18n.t('unit.J')}`;
    if (unit === 'kg m/s') return `${n} ${i18n.t('unit.kgms')}`;
    return spokenValue(n, v, unit, i18n.locale);
  };
  const shown = (v: number, d: number, unit: string): string => withUnit(i18n.num(v, d), unit);

  /* ------------------------------------------------------------- scene */

  const sx = (x: number): number => X0 + x * PX;
  const f1 = (n: number): string => n.toFixed(1);

  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'collision', 'aria-hidden': 'true' });
  const track = svg('g', { class: 'track' });
  const ghost = svg('g', { class: 'ghost' });
  const carts = svg('g', { class: 'carts' });
  const bars = svg('g', { class: 'bars' });
  root.append(track, ghost, carts, bars);
  rt.scene.append(root);

  track.append(svg('line', { x1: X0, y1: RAIL_Y, x2: X1, y2: RAIL_Y, class: 'rail' }));

  const arrow = (x: number, v: number, cls: string): SVGGElement => {
    const g = svg('g', { class: `arrow ${cls}` });
    const len = v * ARROW_PX;
    if (Math.abs(len) < 3) return g;
    const y = BODY_TOP - 8;
    const dir = Math.sign(len);
    const tip = x + len;
    g.append(
      svg('line', { x1: f1(x), y1: y, x2: f1(tip - dir * 6), y2: y, class: 'arrow-shaft' }),
      svg('path', { d: `M ${f1(tip)} ${y} L ${f1(tip - dir * 8)} ${y - 4} L ${f1(tip - dir * 8)} ${y + 4} Z`, class: 'arrow-head' }),
    );
    return g;
  };

  const cart = (n: 1 | 2, x: number, m: number, v: number): SVGGElement => {
    const w = cartWidth(m) * PX;
    const cx = sx(x);
    const left = cx - w / 2;
    // The velocity labels sit in the top corners (v1 left, v2 right), and each cart's name and mass on
    // its own row under the track, so no two labels ever overlap.
    const name = svg('text', { x: f1(cx), y: RAIL_Y + (n === 1 ? 26 : 50), class: 'sv-text cart-name', 'text-anchor': 'middle' }, i18n.t('cart', { n, m: shown(m, 1, 'kg') }));
    const g = svg(
      'g',
      { class: `cart cart-${n}` },
      svg('rect', { x: f1(left), y: BODY_TOP, width: f1(w), height: BODY_H, rx: 5, class: 'cart-body' }),
      svg('circle', { cx: f1(left + 9), cy: RAIL_Y - 5, r: 4, class: 'wheel' }),
      svg('circle', { cx: f1(left + w - 9), cy: RAIL_Y - 5, r: 4, class: 'wheel' }),
      name,
      arrow(cx, v, `arrow-${n}`),
      svg('text', { x: n === 1 ? X0 : X1, y: 32, class: `sv-text arrow-label label-${n}`, 'text-anchor': n === 1 ? 'start' : 'end' }, i18n.t('arrow', { n, v: shown(v, 2, 'm/s') })),
    );
    return g;
  };

  /**
   * Keep each name label inside the scene, X0 from either edge (it is wider than a light cart). The
   * width is estimated from the text and the scene scale (labels are 12.5 CSS px at any width).
   */
  const fitNames = (): void => {
    const shownWidth = root.getBoundingClientRect().width;
    const unit = shownWidth > 0 ? W / shownWidth : 1;
    for (const t of carts.querySelectorAll<SVGTextElement>('.cart-name')) {
      const half = (t.textContent ?? '').length * 0.3 * 12.5 * unit;
      const x = Number(t.getAttribute('x'));
      attr(t, { x: f1(Math.min(W - X0 - half, Math.max(X0 + half, x))) });
    }
  };

  const drawCarts = (): void => {
    while (ghost.firstChild) ghost.firstChild.remove();
    while (carts.firstChild) carts.firstChild.remove();
    const r = result();
    if (phase !== 'ready') {
      // Where cart 1 started, so the scene shows the before state too (reduced motion shows only this and the end).
      const w = cartWidth(cfg.m1) * PX;
      const cx = sx(startX1());
      // The note under the readings says what this dashed outline is (no room for text inside it).
      ghost.append(svg('rect', { x: f1(cx - w / 2), y: BODY_TOP, width: f1(w), height: BODY_H, rx: 5, class: 'ghost-body' }));
    }
    carts.append(cart(2, x2, cfg.m2, r ? r.v2f : 0), cart(1, x1, cfg.m1, r ? r.v1f : cfg.v1));
    fitNames();
  };

  const barRow = (y: number, label: string, value: number | null, full: number): SVGGElement => {
    const g = svg('g', { class: 'bar-row' }, svg('text', { x: X0, y, class: 'sv-text bar-label', 'dominant-baseline': 'central' }, label));
    if (value === null) {
      g.append(svg('text', { x: BAR_X + 4, y, class: 'sv-text sv-muted bar-pending', 'dominant-baseline': 'central' }, i18n.t('bar.pending')));
      return g;
    }
    const w = full > 0 ? (BAR_W * value) / full : 0;
    g.append(
      svg('rect', { x: BAR_X, y: y - BAR_H / 2, width: f1(Math.max(0, w)), height: BAR_H, rx: 3, class: 'bar' }),
      svg('text', { x: X1, y, class: 'sv-text bar-value', 'text-anchor': 'end', 'dominant-baseline': 'central' }, i18n.num(value, 2)),
    );
    return g;
  };

  const drawBars = (): void => {
    while (bars.firstChild) bars.firstChild.remove();
    const before = outcome(setup());
    const r = result();
    bars.append(
      svg('text', { x: X0, y: 180, class: 'sv-text bar-title' }, i18n.t('bar.p')),
      barRow(200, i18n.t('bar.before'), before.pBefore, before.pBefore),
      barRow(222, i18n.t('bar.after'), r ? r.pAfter : null, before.pBefore),
      svg('text', { x: X0, y: 250, class: 'sv-text bar-title' }, i18n.t('bar.k')),
      barRow(270, i18n.t('bar.before'), before.keBefore, before.keBefore),
      barRow(KE_AFTER_Y, i18n.t('bar.after'), r ? r.keAfter : null, before.keBefore),
    );
    if (r && r.keLost > 0) {
      // The lost energy: a dashed outline from the "after" bar up to the "before" length.
      const from = BAR_X + (BAR_W * r.keAfter) / r.keBefore;
      const w = BAR_X + BAR_W - from;
      bars.append(svg('rect', { x: f1(from), y: KE_AFTER_Y - BAR_H / 2, width: f1(w), height: BAR_H, rx: 3, class: 'bar-lost' }));
      if (w >= 56) bars.append(svg('text', { x: f1(from + w / 2), y: KE_AFTER_Y, class: 'sv-text sv-muted bar-lost-label', 'text-anchor': 'middle', 'dominant-baseline': 'central' }, i18n.t('bar.lost')));
    }
  };

  const redraw = (): void => {
    drawCarts();
    drawBars();
  };

  /* ---------------------------------------------------------- motion */

  const collide = (): void => {
    x1 = contactX1();
    phase = 'after';
    afterT = 0;
    redraw();
    rt.changed({ announce: false });
    rt.announcer.now(summaryText());
  };

  const finish = (): void => {
    done = true;
    playing = false;
    syncPlay();
  };

  const advance = (dt: number): void => {
    if (phase === 'approach') {
      x1 += cfg.v1 * RATE * dt;
      if (x1 >= contactX1()) collide();
      else drawCarts();
      return;
    }
    if (phase !== 'after' || done) return;
    const r = outcome(setup());
    const half1 = cartWidth(cfg.m1) / 2;
    const half2 = cartWidth(cfg.m2) / 2;
    // Stop before a cart, or its velocity arrow, runs off the end of the track.
    const minX1 = Math.max(half1, (8 - Math.min(0, r.v1f * ARROW_PX) - X0) / PX);
    const maxX2 = Math.min(TRACK_LEN - half2, (W - 8 - Math.max(0, r.v2f * ARROW_PX) - X0) / PX);
    afterT += dt;
    x1 = Math.max(minX1, x1 + r.v1f * RATE * dt);
    x2 = Math.min(maxX2, x2 + r.v2f * RATE * dt);
    // Elastic: cart 1 may still follow cart 2 (m1 > m2), but always more slowly, so they never overlap.
    if (!cfg.elastic) x1 = x2 - half1 - half2;
    drawCarts();
    if (afterT >= AFTER_S || x1 <= minX1 || x2 >= maxX2) finish();
  };

  const loop = rt.loop(advance);

  const moving = (): boolean => phase === 'approach' || (phase === 'after' && !done);

  const syncPlay = (): void => {
    const run = playing && !rt.paused && moving();
    if (run && !loop.running) loop.start();
    if (!run && loop.running) loop.stop();
    if (playBtn) {
      playBtn.replaceChildren(icon(playing ? 'pause' : 'play'), h('span', {}, i18n.t(playing ? 'pause' : 'play')));
      playBtn.disabled = !moving();
    }
  };

  const toStart = (): void => {
    phase = 'ready';
    x1 = startX1();
    x2 = CART2_X;
    afterT = 0;
    done = false;
    playing = false;
  };

  const launch = (): void => {
    toStart();
    if (rt.reducedMotion) {
      // Reduced motion: no sliding; the carts jump to the moment of the collision with their final velocities.
      collide();
      done = true;
      syncPlay();
      return;
    }
    phase = 'approach';
    playing = true;
    syncPlay();
    redraw();
    rt.changed({ announce: false });
  };

  const settingsChanged = (): void => {
    toStart();
    syncPlay();
    redraw();
    rt.changed();
  };

  /* ---------------------------------------------------------- controls */

  const massSlider = (id: 'm1' | 'm2'): ReturnType<typeof slider> =>
    slider({
      id,
      label: i18n.t(id),
      ...rangeOf(schema, id),
      unit: 'kg',
      decimals: 1,
      value: cfg[id],
      i18n,
      onInput: (v) => {
        cfg[id] = v;
        settingsChanged();
      },
    });
  const m1Slider = massSlider('m1');
  const m2Slider = massSlider('m2');
  const vSlider = slider({
    id: 'v1',
    label: i18n.t('v1'),
    ...rangeOf(schema, 'v1'),
    unit: 'm/s',
    decimals: 1,
    value: cfg.v1,
    i18n,
    onInput: (v) => {
      cfg.v1 = v;
      settingsChanged();
    },
  });
  const kind = choice({
    id: 'kind',
    label: i18n.t('kind'),
    options: [
      { value: 'elastic', label: i18n.t('kind.elastic') },
      { value: 'stick', label: i18n.t('kind.stick') },
    ],
    value: kindKey(),
    onChange: (v) => {
      cfg.elastic = v === 'elastic';
      settingsChanged();
    },
  });

  const launchBtn = button({ label: i18n.t('launch'), icon: 'play', variant: 'primary', id: 'launch', onClick: launch });
  const playBtn = rt.reducedMotion
    ? null
    : button({
        label: i18n.t('pause'),
        icon: 'pause',
        variant: 'secondary',
        id: 'play',
        onClick: () => {
          playing = !playing;
          syncPlay();
          if (!playing) rt.changed();
        },
      });
  const resetBtn = button({ label: i18n.t('reset'), icon: 'reset', variant: 'ghost', id: 'reset', onClick: settingsChanged });

  rt.controls.append(
    group(i18n.t('group.carts'), m1Slider.el, m2Slider.el, vSlider.el),
    group(i18n.t('group.collision'), kind.el, h('div', { class: 'btn-row' }, launchBtn, ...(playBtn ? [playBtn] : []), resetBtn)),
  );
  if (rt.reducedMotion) rt.controls.prepend(h('p', { class: 'caption-note' }, i18n.t('reduced_note')));

  toStart();
  redraw();
  syncPlay();

  /* ---------------------------------------------------------- readings */

  const readingsNow = (): Reading[] => {
    const before = outcome(setup());
    const r = result();
    return [
      reading('v1_final', r ? r.v1f : 0, 2),
      reading('v2_final', r ? r.v2f : 0, 2),
      reading('ke_lost', r ? r.keLost : 0, 2),
      reading('momentum', r ? r.pAfter : before.pBefore, 2),
      reading('kinetic_energy', r ? r.keAfter : before.keBefore, 2),
      hidden('mass1', cfg.m1, 1),
      hidden('mass2', cfg.m2, 1),
      hidden('v1_initial', cfg.v1, 1),
    ];
  };

  function summaryText(): string {
    const r = result();
    const m1 = spoken(cfg.m1, 1, 'kg');
    const m2 = spoken(cfg.m2, 1, 'kg');
    const v = spoken(cfg.v1, 1, 'm/s');
    if (r) {
      const p = spoken(r.pAfter, 2, 'kg m/s');
      return cfg.elastic
        ? i18n.t('summary_elastic', { v1f: spoken(r.v1f, 2, 'm/s'), v2f: spoken(r.v2f, 2, 'm/s'), p })
        : i18n.t('summary_stick', { v1f: spoken(r.v1f, 2, 'm/s'), p, lost: spoken(r.keLost, 2, 'J') });
    }
    if (phase === 'approach') return i18n.t('summary_moving', { m1, m2, v });
    return i18n.t('summary_ready', { m1, m2, v, kind: i18n.t(`kind.${kindKey()}`) });
  }

  const syncControls = (): void => {
    m1Slider.set(cfg.m1);
    m2Slider.set(cfg.m2);
    vSlider.set(cfg.v1);
    kind.set(kindKey());
  };

  return {
    readings: readingsNow,
    notes() {
      return phase === 'ready' ? [i18n.t('measure_note')] : result() ? [i18n.t('start')] : [i18n.t('measure_note'), i18n.t('start')];
    },
    summary: summaryText,
    record(taskId) {
      // Nothing to record before the collision. Then the reading the task asks for (the card's measurement).
      if (!result()) return null;
      return recordReading(readingsNow(), recordedName(taskId ?? activeTask()));
    },
    reset() {
      Object.assign(cfg, initial);
      toStart();
      syncControls();
      syncPlay();
      redraw();
    },
    snapshot(): JsonObject {
      return { m1: cfg.m1, m2: cfg.m2, v1: cfg.v1, elastic: cfg.elastic, phase, x1, x2, afterT, done };
    },
    restore(data) {
      const next = resolveParams(schema, { m1: data.m1 as number, m2: data.m2 as number, v1: data.v1 as number, elastic: data.elastic === false ? 0 : 1 });
      cfg.m1 = numberParam(next, 'm1');
      cfg.m2 = numberParam(next, 'm2');
      cfg.v1 = numberParam(next, 'v1');
      cfg.elastic = numberParam(next, 'elastic') === 1;
      toStart();
      const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
      if (data.phase === 'approach' || data.phase === 'after') {
        phase = data.phase;
        x2 = Math.min(TRACK_LEN - cartWidth(cfg.m2) / 2, Math.max(CART2_X, num(data.x2, CART2_X)));
        x1 = Math.min(contactX1(), Math.max(cartWidth(cfg.m1) / 2, num(data.x1, startX1())));
        if (phase === 'after' && !cfg.elastic) x1 = contactX1();
        afterT = Math.max(0, num(data.afterT, 0));
        done = phase === 'after' && data.done !== false;
      }
      syncControls();
      syncPlay();
      redraw();
    },
    conditions: {
      collision: (args) => args.is === kindKey(),
    },
    pause() {
      loop.stop();
    },
    resume() {
      syncPlay();
    },
    destroy() {
      loop.stop();
    },
  };
}

const mounted = mountSim({
  simId: manifest.id,
  simVersion: manifest.version,
  family: familyForSubject(manifest.subject),
  strings: { en, hi },
  conditionNames: ['collision'],
  aspect: manifest.aspect,
  preferredOrientation: manifest.preferredOrientation,
  standalone: { params: defaultParams(schema), tasks: manifest.tasks as TaskSpec[] },
  mount,
});
activeTask = () => mounted.client.activeTaskId;
