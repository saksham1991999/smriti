import '@smriti/sim-kit/styles.css';
import './sim.css';
import type { JsonObject, Reading, TaskSpec } from '@smriti/sim-bridge';
import {
  attr,
  button,
  defaultParams,
  familyForSubject,
  group,
  h,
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
import { blockForces, blockState, limitingFriction, normalForce, recordedName, slips, slopePull, stepSlide, weight, type Incline, type Slide } from './model';

const manifest = manifestJson as unknown as SimManifest;
const schema = manifest.params as ParamsSchema;
const reading = readingMaker(manifest);
/** Readings the tasks need but the readout row does not show (the sliders already do). */
const hidden = (name: string, value: number, precision: number): Reading => {
  const { label: _label, ...rest } = reading(name, value, precision);
  return rest;
};

const W = 340;
const H = 250;
/** Hinge of the plank (scene units), with room on its left for the forces when the block is at the foot. */
const HX = 120;
const HY = 196;
/** Plank length on screen and in metres. */
const LP = 200;
const PLANK_M = 2;
const K = LP / PLANK_M;
const PT = 8;
const BW = 44;
const BH = 28;
const STOP = 5;
/** Where the block sits at the start, and the lowest it can go (against the stop), as distances of its centre from the foot (m). */
const S0 = 1.3;
const S_MIN = (STOP + BW / 2) / K;
/** Length of the weight arrow; the other forces are drawn to the same scale. */
const F_LEN = 56;

let activeTask: () => string | undefined = () => undefined;

function mount(rt: SimRuntime): SimController {
  const { i18n } = rt;
  const p0 = resolveParams(schema, rt.params);
  const g = numberParam(p0, 'g');
  const initial = { mass: numberParam(p0, 'mass'), muS: numberParam(p0, 'mu_s'), muK: Math.min(numberParam(p0, 'mu_k'), numberParam(p0, 'mu_s')), angle: numberParam(p0, 'angle') };
  const cfg = { ...initial };
  let slide: Slide = { s: S0, v: 0, moving: false };

  const incline = (): Incline => ({ mass: cfg.mass, muS: cfg.muS, muK: cfg.muK, angle: cfg.angle, g });
  const atFoot = (): boolean => slide.s <= S_MIN + 1e-9;
  const state = () => blockState(incline(), slide, S_MIN);
  const friction = (): number => blockForces(incline(), state()).friction;
  const accel = (): number => blockForces(incline(), state()).acceleration;

  const f1 = (n: number): string => n.toFixed(1);
  const spoken = (v: number, d: number, unit: string): string =>
    unit === 'N' ? i18n.t('unit.N', { v: i18n.num(v, d) }) : spokenValue(i18n.num(v, d), v, unit, i18n.locale);

  /* ------------------------------------------------------------- scene */

  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'incline', 'aria-hidden': 'true' });
  // Ground under the hinge and under the prop only, so it never runs through labels below the block.
  const ground = svg('line', { x1: 16, y1: HY + PT / 2, x2: HX + 8, y2: HY + PT / 2, class: 'ground' });
  const propFoot = svg('line', { y1: HY + PT / 2, y2: HY + PT / 2, class: 'ground' });
  const prop = svg('line', { class: 'prop' });
  const arc = svg('path', { class: 'angle-arc' });
  // The angle in the free top-left corner; the arc at the hinge shows which angle it is.
  const angleText = svg('text', { x: 18, y: 30, class: 'sv-text angle-label' });
  const plank = svg('g', { class: 'plank-g' });
  const block = svg('rect', { width: BW, height: BH, rx: 3, class: 'block' });
  plank.append(
    svg('rect', { x: 0, y: -PT / 2, width: LP, height: PT, rx: 2, class: 'plank' }),
    svg('rect', { x: 0, y: -PT / 2 - 14, width: STOP, height: 14, class: 'stop' }),
    block,
  );
  const forces = svg('g', { class: 'forces' });
  root.append(ground, propFoot, prop, plank, svg('circle', { cx: HX, cy: HY, r: 5, class: 'hinge' }), arc, angleText, forces);
  rt.scene.append(root);

  /** A force arrow from (x1, y1). The label sits past the tip, or at `at` (an offset from the tip) when given. */
  const arrow = (x1: number, y1: number, dx: number, dy: number, cls: string, label: string, anchor: 'start' | 'end' | 'middle', at?: [number, number]): SVGGElement => {
    const g2 = svg('g', { class: `arrow ${cls}` });
    const len = Math.hypot(dx, dy);
    if (len < 4) return g2;
    const ux = dx / len;
    const uy = dy / len;
    const x2 = x1 + dx;
    const y2 = y1 + dy;
    const head = `M ${f1(x2)} ${f1(y2)} L ${f1(x2 - 8 * ux - 4 * uy)} ${f1(y2 - 8 * uy + 4 * ux)} L ${f1(x2 - 8 * ux + 4 * uy)} ${f1(y2 - 8 * uy - 4 * ux)} Z`;
    g2.append(
      svg('line', { x1: f1(x1), y1: f1(y1), x2: f1(x2 - 6 * ux), y2: f1(y2 - 6 * uy), class: 'arrow-shaft' }),
      svg('path', { d: head, class: 'arrow-head' }),
      svg('text', { x: f1(x2 + (at ? at[0] : 9 * ux)), y: f1(y2 + (at ? at[1] : 9 * uy)), class: 'sv-text arrow-label', 'text-anchor': anchor, 'dominant-baseline': 'central' }, label),
    );
    return g2;
  };

  const draw = (): void => {
    const p = incline();
    const th = (cfg.angle * Math.PI) / 180;
    const c = Math.cos(th);
    const s = Math.sin(th);
    attr(plank, { transform: `translate(${HX} ${HY}) rotate(${f1(-cfg.angle)})` });
    const bx = slide.s * K;
    attr(block, { x: f1(bx - BW / 2), y: -PT / 2 - BH });
    // Top end of the plank, held up by a prop.
    const tx = HX + LP * c;
    const ty = HY - LP * s;
    attr(prop, { x1: f1(tx), y1: f1(ty + PT / 2), x2: f1(tx), y2: HY + PT / 2 });
    attr(propFoot, { x1: f1(tx - 14), x2: f1(tx + 14) });
    const r = 34;
    attr(arc, { d: cfg.angle > 0.5 ? `M ${HX + r} ${HY} A ${r} ${r} 0 0 0 ${f1(HX + r * c)} ${f1(HY - r * s)}` : '' });
    angleText.textContent = i18n.t('mark.angle', { a: withUnit(i18n.num(cfg.angle, 1), '°') });

    // Forces from the block's centre. u points up the slope, n away from the plank.
    const ly = -PT / 2 - BH / 2;
    const cx = HX + bx * c + ly * s;
    const cy = HY - bx * s + ly * c;
    const ux = c;
    const uy = -s;
    const nx = -s;
    const ny = -c;
    const k = F_LEN / weight(p);
    const fLen = friction() * k;
    while (forces.firstChild) forces.firstChild.remove();
    forces.append(
      arrow(cx, cy, 0, F_LEN, 'arrow-weight', i18n.t('arrow.weight'), 'start', [8, -8]),
      arrow(cx, cy, nx * normalForce(p) * k, ny * normalForce(p) * k, 'arrow-normal', i18n.t('arrow.normal'), 'middle'),
      arrow(cx, cy, -ux * slopePull(p) * k, -uy * slopePull(p) * k, 'arrow-pull', i18n.t('arrow.pull'), 'end'),
      // Whether f is static, kinetic (μk N) or at its limit (μs N) is said in the note under the readings.
      arrow(cx, cy, ux * fLen, uy * fLen, 'arrow-friction', i18n.t('arrow.friction'), 'start', [ux * 2 + nx * 18, uy * 2 + ny * 18]),
    );
  };

  /* ------------------------------------------------------------ motion */

  let sinceReport = 0;
  const loop = rt.loop((dt) => {
    slide = stepSlide(incline(), slide, dt, S_MIN);
    draw();
    sinceReport += dt;
    if (!slide.moving) {
      loop.stop();
      rt.changed();
    } else if (sinceReport >= 0.1) {
      sinceReport = 0;
      rt.changed({ announce: false });
    }
  });

  /** Start, continue or finish the slide after any change. */
  const settle = (): void => {
    const p = incline();
    if (!slide.moving && slips(p) && !atFoot()) {
      rt.announcer.now(i18n.t('announce_slip', { a: spoken(cfg.angle, 1, '°') }));
      if (rt.reducedMotion) {
        // Reduced motion (sim-builder): no sliding animation; show the end of the slide at once.
        slide = { s: S_MIN, v: 0, moving: false };
      } else {
        slide = { ...slide, moving: true, v: 0 };
      }
    }
    if (slide.moving && !rt.paused && !loop.running) {
      sinceReport = 0;
      loop.start();
    }
    draw();
  };

  const changedSetting = (): void => {
    settle();
    rt.changed();
  };

  /* ---------------------------------------------------------- controls */

  const angleSlider = slider({
    id: 'angle',
    label: i18n.t('angle'),
    ...rangeOf(schema, 'angle'),
    unit: '°',
    decimals: 1,
    value: cfg.angle,
    i18n,
    onInput: (v) => {
      cfg.angle = v;
      changedSetting();
    },
  });
  const massSlider = slider({
    id: 'mass',
    label: i18n.t('mass'),
    ...rangeOf(schema, 'mass'),
    unit: 'kg',
    decimals: 1,
    value: cfg.mass,
    i18n,
    onInput: (v) => {
      cfg.mass = v;
      changedSetting();
    },
  });
  const muKSlider = slider({
    id: 'mu_k',
    label: i18n.t('mu_k'),
    ...rangeOf(schema, 'mu_k'),
    unit: '',
    decimals: 2,
    value: cfg.muK,
    i18n,
    onInput: (v) => {
      // μk can never be above μs.
      cfg.muK = Math.min(v, cfg.muS);
      if (cfg.muK !== v) muKSlider.set(cfg.muK);
      changedSetting();
    },
  });
  const muSSlider = slider({
    id: 'mu_s',
    label: i18n.t('mu_s'),
    ...rangeOf(schema, 'mu_s'),
    unit: '',
    decimals: 2,
    value: cfg.muS,
    i18n,
    onInput: (v) => {
      cfg.muS = v;
      if (cfg.muK > v) {
        cfg.muK = v;
        muKSlider.set(v);
      }
      changedSetting();
    },
  });

  const putBack = button({
    label: i18n.t('put_back'),
    icon: 'reset',
    variant: 'secondary',
    id: 'put-back',
    onClick: () => {
      slide = { s: S0, v: 0, moving: false };
      changedSetting();
    },
  });
  const resetBtn = button({ label: i18n.t('kit.reset'), icon: 'reset', variant: 'ghost', id: 'reset', onClick: () => doReset() });

  rt.controls.append(
    group(i18n.t('group.plank'), angleSlider.el, h('div', { class: 'btn-row' }, putBack, resetBtn)),
    group(i18n.t('group.block'), massSlider.el, muSSlider.el, muKSlider.el),
  );
  if (rt.reducedMotion) rt.controls.prepend(h('p', { class: 'caption-note' }, i18n.t('reduced_note')));

  const syncControls = (): void => {
    angleSlider.set(cfg.angle);
    massSlider.set(cfg.mass);
    muSSlider.set(cfg.muS);
    muKSlider.set(cfg.muK);
  };

  const reset = (): void => {
    loop.stop();
    Object.assign(cfg, initial);
    slide = { s: S0, v: 0, moving: false };
    syncControls();
    settle();
  };
  const doReset = (): void => {
    reset();
    rt.changed();
  };

  settle();

  const readingsNow = (): Reading[] => {
    const p = incline();
    return [
      reading('angle', cfg.angle, 1),
      reading('normal_force', normalForce(p), 2),
      reading('friction', friction(), 2),
      reading('limiting_friction', limitingFriction(p), 2),
      reading('acceleration', accel(), 2),
      hidden('mass', cfg.mass, 1),
      hidden('mu_s', cfg.muS, 2),
      hidden('gravity', g, 2),
      hidden('slipping', slips(p) ? 1 : 0, 0),
    ];
  };

  return {
    readings: readingsNow,
    notes() {
      const key = { rest: 'state_rest', sliding: 'state_sliding', stopped: 'state_foot' }[state()];
      return [i18n.t(key), i18n.t('settings_note', { g: withUnit(i18n.num(g, 1), 'm/s²') })];
    },
    summary() {
      const a = spoken(cfg.angle, 1, '°');
      const f = spoken(friction(), 2, 'N');
      const now = state();
      if (now === 'rest') return i18n.t('summary_rest', { a, f });
      if (now === 'sliding') return i18n.t('summary_sliding', { a, f, acc: spoken(accel(), 2, 'm/s²') });
      return i18n.t('summary_foot', { a, f });
    },
    record(taskId) {
      // The host's task first; the active task when the host names none.
      return recordReading(readingsNow(), recordedName(taskId ?? activeTask()));
    },
    reset,
    snapshot(): JsonObject {
      return { ...cfg, s: slide.s, v: slide.v, moving: slide.moving };
    },
    restore(data) {
      loop.stop();
      const next = resolveParams(schema, { mass: data.mass as number, mu_s: data.muS as number, mu_k: data.muK as number, angle: data.angle as number });
      cfg.mass = numberParam(next, 'mass');
      cfg.muS = numberParam(next, 'mu_s');
      cfg.muK = Math.min(numberParam(next, 'mu_k'), cfg.muS);
      cfg.angle = numberParam(next, 'angle');
      const s = typeof data.s === 'number' && Number.isFinite(data.s) ? Math.min(S0, Math.max(S_MIN, data.s)) : S0;
      const v = typeof data.v === 'number' && Number.isFinite(data.v) ? Math.max(0, data.v) : 0;
      slide = { s, v, moving: data.moving === true && s > S_MIN };
      syncControls();
      settle();
    },
    conditions: {},
    pause() {
      loop.stop();
    },
    resume() {
      settle();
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
