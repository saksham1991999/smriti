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
import { angularAcceleration, kineticEnergy, momentOfInertia, recordedName, spinAt, timeToUnwind, torque, work, type Spin, type Wheel } from './model';

const manifest = manifestJson as unknown as SimManifest;
const schema = manifest.params as ParamsSchema;
const reading = readingMaker(manifest);
/** Readings the tasks need but the readout row does not show (the controls already do). */
const hidden = (name: string, value: number, precision: number): Reading => {
  const { label: _label, ...rest } = reading(name, value, precision);
  return rest;
};

const W = 400;
const H = 272;
/** Axle position, ground line and the drawn wheel radius (14 px plus 120 px per metre, so small wheels stay visible). */
const CX = 122;
const CY = 128;
const GROUND = 222;
const rpx = (r: number): number => 14 + r * 120;
/** Where the hand on the cord starts (right of the largest wheel), and pixels per metre of cord unwound. */
const HAND0 = CX + rpx(0.5) + 18;
const KC = (315 - HAND0) / rangeOf(schema, 'cord_length').max;
/** Energy bars, right of the wheel and below the cord. */
const BAR_X = HAND0;
const BAR_W = W - 16 - BAR_X;

let activeTask: () => string | undefined = () => undefined;

type Phase = 'ready' | 'running' | 'done';
const REST: Spin = { t: 0, theta: 0, omega: 0, unwound: 0 };

function mount(rt: SimRuntime): SimController {
  const { i18n } = rt;
  const p0 = resolveParams(schema, rt.params);
  const initial = {
    mass: numberParam(p0, 'mass'),
    radius: numberParam(p0, 'radius'),
    pull: numberParam(p0, 'pull'),
    ring: numberParam(p0, 'ring') === 1,
    cord: numberParam(p0, 'cord_length'),
  };
  const cfg = { ...initial };
  let phase: Phase = 'ready';
  let t = 0;
  let playing = false;

  const wheel = (): Wheel => ({ mass: cfg.mass, radius: cfg.radius, pull: cfg.pull, ring: cfg.ring });
  const spin = (): Spin => (phase === 'ready' ? REST : spinAt(wheel(), t, cfg.cord));
  const f1 = (n: number): string => n.toFixed(1);
  const say = (key: string, v: number, d: number): string => i18n.t(key, { v: i18n.num(v, d) });
  const spoken = (v: number, d: number, unit: string): string => spokenValue(i18n.num(v, d), v, unit, i18n.locale);

  /* ------------------------------------------------------------- scene */

  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'flywheel', 'aria-hidden': 'true' });
  const frame = svg('g', { class: 'frame' });
  frame.append(
    svg('line', { x1: CX - 62, y1: GROUND, x2: CX + 62, y2: GROUND, class: 'ground' }),
    svg('line', { x1: CX, y1: CY, x2: CX - 40, y2: GROUND, class: 'stand' }),
    svg('line', { x1: CX, y1: CY, x2: CX + 40, y2: GROUND, class: 'stand' }),
  );
  const wheelG = svg('g', { class: 'wheel' });
  const alphaG = svg('g', { class: 'alpha' });
  const cord = svg('line', { class: 'cord' });
  const hand = svg('circle', { r: 4.5, class: 'hand' });
  const pullG = svg('g', { class: 'pull' });
  const target = svg('g', { class: 'target' });
  const formula = svg('text', { x: 22, y: 36, class: 'sv-text formula' });
  const axleNote = svg('text', { x: CX, y: GROUND + 28, class: 'sv-text sv-muted', 'text-anchor': 'middle' }, i18n.t('axle'));
  const bars = svg('g', { class: 'bars' });
  const barText = (y: number): SVGTextElement => svg('text', { x: BAR_X, y, class: 'sv-text bar-label' });
  const workText = barText(170);
  const energyText = barText(216);
  const workBar = svg('rect', { x: BAR_X, y: 180, height: 12, rx: 3, class: 'bar bar-work' });
  const energyBar = svg('rect', { x: BAR_X, y: 226, height: 12, rx: 3, class: 'bar bar-energy' });
  bars.append(
    svg('rect', { x: BAR_X, y: 180, width: BAR_W, height: 12, rx: 3, class: 'bar-track' }),
    svg('rect', { x: BAR_X, y: 226, width: BAR_W, height: 12, rx: 3, class: 'bar-track' }),
    workBar,
    energyBar,
    workText,
    energyText,
  );
  root.append(frame, target, cord, wheelG, svg('circle', { cx: CX, cy: CY, r: 5, class: 'axle' }), alphaG, pullG, hand, formula, axleNote, bars);
  rt.scene.append(root);

  /** Parts that change only with the settings: wheel shape, size, arrows and the target mark. */
  const drawSetup = (): void => {
    const r = rpx(cfg.radius);
    while (wheelG.firstChild) wheelG.firstChild.remove();
    if (cfg.ring) {
      // A thin ring: the mass is on the rim; the spokes are dashed (no mass).
      for (const a of [0, 120, 240]) {
        const q = (a * Math.PI) / 180;
        wheelG.append(svg('line', { x1: CX, y1: CY, x2: f1(CX + (r - 4) * Math.cos(q)), y2: f1(CY + (r - 4) * Math.sin(q)), class: 'spoke' }));
      }
      wheelG.append(svg('circle', { cx: CX, cy: CY, r: f1(r - 3.5), class: 'rim-ring' }));
    } else {
      wheelG.append(svg('circle', { cx: CX, cy: CY, r: f1(r), class: 'rim-disc' }));
      for (const a of [120, 240]) {
        const q = (a * Math.PI) / 180;
        wheelG.append(svg('line', { x1: CX, y1: CY, x2: f1(CX + r * Math.cos(q)), y2: f1(CY + r * Math.sin(q)), class: 'spoke' }));
      }
    }
    // One marked radius, so the turning is easy to follow.
    wheelG.append(
      svg('line', { x1: CX, y1: CY, x2: f1(CX + r - 2), y2: CY, class: 'marker-line' }),
      svg('circle', { cx: f1(CX + r - 3.5), cy: CY, r: 3.5, class: 'marker' }),
    );
    formula.textContent = i18n.t(cfg.ring ? 'formula.ring' : 'formula.disc');

    // α: a curved arrow round the left of the wheel, in the turning direction (clockwise on screen).
    const ra = r + 10;
    const pt = (deg: number): [number, number] => [CX + ra * Math.cos((deg * Math.PI) / 180), CY + ra * Math.sin((deg * Math.PI) / 180)];
    const [ax, ay] = pt(148);
    const [bx, by] = pt(212);
    const tx = -Math.sin((212 * Math.PI) / 180);
    const ty = Math.cos((212 * Math.PI) / 180);
    while (alphaG.firstChild) alphaG.firstChild.remove();
    alphaG.append(
      svg('path', { d: `M ${f1(ax)} ${f1(ay)} A ${f1(ra)} ${f1(ra)} 0 0 1 ${f1(bx)} ${f1(by)}`, class: 'alpha-arc' }),
      svg('path', { d: `M ${f1(bx + 7 * tx)} ${f1(by + 7 * ty)} L ${f1(bx - 4 * ty)} ${f1(by + 4 * tx)} L ${f1(bx + 4 * ty)} ${f1(by - 4 * tx)} Z`, class: 'alpha-head' }),
      svg('text', { x: f1(CX - ra - 6), y: CY, class: 'sv-text alpha-label', 'text-anchor': 'end', 'dominant-baseline': 'central' }, i18n.t('arrow.alpha')),
    );

    const cy = CY - r;
    const tx2 = HAND0 + cfg.cord * KC;
    while (target.firstChild) target.firstChild.remove();
    target.append(
      svg('line', { x1: f1(tx2), y1: f1(cy - 8), x2: f1(tx2), y2: f1(cy + 12), class: 'target-line' }),
      svg('text', { x: f1(tx2), y: f1(cy + 34), class: 'sv-text sv-muted', 'text-anchor': 'middle' }, i18n.t('mark.length', { v: withUnit(i18n.num(cfg.cord, 1), 'm') })),
    );
  };

  /** Parts that move: the wheel's turn, the cord, the hand and the energy bars. */
  const drawNow = (): void => {
    const s = spin();
    const r = rpx(cfg.radius);
    const cy = CY - r;
    attr(wheelG, { transform: `rotate(${f1(((s.theta * 180) / Math.PI) % 360)} ${CX} ${CY})` });
    const hx = HAND0 + s.unwound * KC;
    attr(cord, { x1: CX, y1: f1(cy), x2: f1(hx), y2: f1(cy) });
    attr(hand, { cx: f1(hx), cy: f1(cy) });
    const len = 10 + (cfg.pull / rangeOf(schema, 'pull').max) * 36;
    while (pullG.firstChild) pullG.firstChild.remove();
    pullG.append(
      svg('line', { x1: f1(hx + 5), y1: f1(cy), x2: f1(hx + len - 6), y2: f1(cy), class: 'pull-shaft' }),
      svg('path', { d: `M ${f1(hx + len)} ${f1(cy)} L ${f1(hx + len - 8)} ${f1(cy - 4)} L ${f1(hx + len - 8)} ${f1(cy + 4)} Z`, class: 'pull-head' }),
      svg('text', { x: f1(hx + len + 6), y: f1(cy), class: 'sv-text pull-label', 'dominant-baseline': 'central' }, i18n.t('arrow.pull')),
    );
    const w = wheel();
    const full = work(w, cfg.cord);
    const done = work(w, s.unwound);
    const k = kineticEnergy(w, s.omega);
    attr(workBar, { width: f1((BAR_W * Math.min(done, full)) / full) });
    attr(energyBar, { width: f1((BAR_W * Math.min(k, full)) / full) });
    workText.textContent = i18n.t('bar.work', { v: withUnit(i18n.num(done, 2), 'J') });
    energyText.textContent = i18n.t('bar.energy', { v: withUnit(i18n.num(k, 2), 'J') });
  };

  /* --------------------------------------------------------------- run */

  let sinceReport = 0;
  const finish = (): void => {
    phase = 'done';
    t = timeToUnwind(wheel(), cfg.cord);
    playing = false;
    syncPlay();
    drawNow();
    const s = spin();
    rt.announcer.now(i18n.t('announce_done', { w: say('u.rads', s.omega, 2), k: say('u.J', kineticEnergy(wheel(), s.omega), 2) }));
    rt.changed({ announce: false });
  };

  const loop = rt.loop((dt) => {
    t += dt;
    if (t >= timeToUnwind(wheel(), cfg.cord)) {
      finish();
      return;
    }
    drawNow();
    sinceReport += dt;
    if (sinceReport >= 0.1) {
      sinceReport = 0;
      rt.changed({ announce: false });
    }
  });

  const syncPlay = (): void => {
    const run = playing && !rt.paused && phase === 'running';
    if (run && !loop.running) loop.start();
    if (!run && loop.running) loop.stop();
    if (playBtn) {
      playBtn.replaceChildren(icon(playing ? 'pause' : 'play'), h('span', {}, i18n.t(playing ? 'pause' : 'play')));
      playBtn.disabled = phase !== 'running';
    }
    startBtn.replaceChildren(icon('play'), h('span', {}, i18n.t(phase === 'ready' ? 'start' : 'again')));
  };

  const start = (): void => {
    t = 0;
    sinceReport = 0;
    if (rt.reducedMotion) {
      // Reduced motion (sim-builder): no spinning; show the still wheel and the readouts at the end at once.
      finish();
      return;
    }
    phase = 'running';
    playing = true;
    syncPlay();
    drawNow();
    rt.changed({ announce: false });
  };

  const settingsChanged = (): void => {
    phase = 'ready';
    t = 0;
    playing = false;
    syncPlay();
    drawSetup();
    drawNow();
    rt.changed();
  };

  /* ---------------------------------------------------------- controls */

  const shape = choice({
    id: 'shape',
    label: i18n.t('shape'),
    options: [
      { value: 'disc', label: i18n.t('shape.disc') },
      { value: 'ring', label: i18n.t('shape.ring') },
    ],
    value: cfg.ring ? 'ring' : 'disc',
    onChange: (v) => {
      cfg.ring = v === 'ring';
      settingsChanged();
    },
  });
  const numSlider = (key: 'mass' | 'radius' | 'pull' | 'cord', param: string, unit: string, decimals: number) =>
    slider({
      id: param,
      label: i18n.t(param),
      ...rangeOf(schema, param),
      unit,
      decimals,
      value: cfg[key],
      i18n,
      onInput: (v) => {
        cfg[key] = v;
        settingsChanged();
      },
    });
  const massSlider = numSlider('mass', 'mass', 'kg', 1);
  const radiusSlider = numSlider('radius', 'radius', 'm', 2);
  const pullSlider = numSlider('pull', 'pull', 'N', 1);
  const cordSlider = numSlider('cord', 'cord_length', 'm', 1);

  const startBtn = button({ label: i18n.t('start'), icon: 'play', variant: 'primary', id: 'start', onClick: start });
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
  const resetBtn = button({
    label: i18n.t('kit.reset'),
    icon: 'reset',
    variant: 'ghost',
    id: 'reset',
    onClick: () => {
      reset();
      rt.changed();
    },
  });

  rt.controls.append(
    group(i18n.t('group.pull'), pullSlider.el, cordSlider.el, h('div', { class: 'btn-row' }, startBtn, ...(playBtn ? [playBtn] : []), resetBtn)),
    group(i18n.t('group.wheel'), shape.el, massSlider.el, radiusSlider.el),
  );
  if (rt.reducedMotion) rt.controls.prepend(h('p', { class: 'caption-note' }, i18n.t('reduced_note')));

  const syncControls = (): void => {
    shape.set(cfg.ring ? 'ring' : 'disc');
    massSlider.set(cfg.mass);
    radiusSlider.set(cfg.radius);
    pullSlider.set(cfg.pull);
    cordSlider.set(cfg.cord);
  };

  const reset = (): void => {
    Object.assign(cfg, initial);
    phase = 'ready';
    t = 0;
    playing = false;
    syncControls();
    syncPlay();
    drawSetup();
    drawNow();
  };

  drawSetup();
  drawNow();
  syncPlay();

  const readingsNow = (): Reading[] => {
    const w = wheel();
    const s = spin();
    return [
      reading('torque', torque(w), 2),
      reading('moment_of_inertia', momentOfInertia(w), 3),
      reading('alpha', angularAcceleration(w), 2),
      reading('unwound', s.unwound, 2),
      reading('omega', s.omega, 2),
      reading('work', work(w, s.unwound), 2),
      reading('kinetic_energy', kineticEnergy(w, s.omega), 2),
      hidden('mass', cfg.mass, 1),
      hidden('radius', cfg.radius, 2),
      hidden('pull', cfg.pull, 1),
      hidden('ring', cfg.ring ? 1 : 0, 0),
    ];
  };

  return {
    readings: readingsNow,
    notes() {
      const state = phase === 'ready' ? i18n.t('state_ready') : phase === 'running' ? i18n.t('state_running') : i18n.t('state_done', { l: withUnit(i18n.num(cfg.cord, 1), 'm') });
      return [state];
    },
    summary() {
      const w = wheel();
      const s = spin();
      if (phase === 'ready') {
        return i18n.t('summary_ready', {
          shape: i18n.t(cfg.ring ? 'shape.ring' : 'shape.disc'),
          m: spoken(cfg.mass, 1, 'kg'),
          r: spoken(cfg.radius, 2, 'm'),
          f: say('u.N', cfg.pull, 1),
          a: say('u.rads2', angularAcceleration(w), 2),
        });
      }
      const common = { s: spoken(s.unwound, 2, 'm'), w: say('u.rads', s.omega, 2) };
      if (phase === 'running') return i18n.t('summary_running', common);
      return i18n.t('summary_done', { ...common, k: say('u.J', kineticEnergy(w, s.omega), 2), wk: say('u.J', work(w, s.unwound), 2) });
    },
    record(taskId) {
      // The host's task first; the active task when the host names none.
      return recordReading(readingsNow(), recordedName(taskId ?? activeTask()));
    },
    reset,
    snapshot(): JsonObject {
      return { ...cfg, phase, t };
    },
    restore(data) {
      const next = resolveParams(schema, {
        mass: data.mass as number,
        radius: data.radius as number,
        pull: data.pull as number,
        ring: data.ring === true ? 1 : 0,
        cord_length: data.cord as number,
      });
      cfg.mass = numberParam(next, 'mass');
      cfg.radius = numberParam(next, 'radius');
      cfg.pull = numberParam(next, 'pull');
      cfg.ring = numberParam(next, 'ring') === 1;
      cfg.cord = numberParam(next, 'cord_length');
      phase = data.phase === 'running' || data.phase === 'done' ? data.phase : 'ready';
      const end = timeToUnwind(wheel(), cfg.cord);
      t = phase === 'done' ? end : typeof data.t === 'number' && Number.isFinite(data.t) ? Math.min(end, Math.max(0, data.t)) : 0;
      playing = false;
      syncControls();
      syncPlay();
      drawSetup();
      drawNow();
    },
    conditions: {},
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
  conditionNames: [],
  aspect: manifest.aspect,
  preferredOrientation: manifest.preferredOrientation,
  standalone: { params: defaultParams(schema), tasks: manifest.tasks as TaskSpec[] },
  mount,
});
activeTask = () => mounted.client.activeTaskId;
