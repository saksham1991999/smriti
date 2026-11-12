import { expect, test } from '@playwright/test';
import { cardTasks, expectHandshake, expectTask, meetsCard, openSim, recordWithoutActivating } from './helpers';

const readout = (sim: Awaited<ReturnType<typeof openSim>>, name: string) => sim.frame.locator(`.readout[data-name=${name}] .readout-v`);

test('friction: 5.07 N at 15°, 6.70 N at 20°, then the block slips at 26.6°', async ({ page }) => {
  const sim = await openSim(page, 'friction-incline');
  await expectHandshake(sim);

  // A level plank: no friction yet, so the first task is not done.
  await expect(readout(sim, 'friction')).toHaveText(/^0\.00/);
  await sim.check('friction-15');
  await expectTask(page, 'friction-15', 'wrong');

  await sim.frame.locator('#angle').fill('15');
  await expect(readout(sim, 'friction')).toHaveText(/5\.07/);
  await expect(readout(sim, 'normal_force')).toHaveText(/18\.93/);
  await sim.check('friction-15');
  await expectTask(page, 'friction-15', 'correct');

  await page.getByTestId('activate-friction-20').click();
  await sim.frame.locator('#angle').fill('20');
  await expect(readout(sim, 'friction')).toHaveText(/6\.70/);
  await page.getByTestId('act-record').click();
  await expect(page.getByTestId('measurements')).toContainText('friction = 6.70 N');
  await sim.check('friction-20');
  await expectTask(page, 'friction-20', 'correct');

  // Just below the slip angle the block holds and friction is still m g sin θ.
  await page.getByTestId('activate-slip-angle').click();
  await sim.frame.locator('#angle').fill('26.5');
  await expect(readout(sim, 'friction')).toHaveText(/8\.75/);
  await expect(readout(sim, 'acceleration')).toHaveText(/^0\.00/);
  await sim.check('slip-angle');
  await expectTask(page, 'slip-angle', 'wrong');

  // One step up: it slips. Friction drops to μk N and the block slides to the foot.
  await sim.frame.getByRole('button', { name: 'Increase Plank angle θ' }).click();
  await expect(readout(sim, 'angle')).toHaveText('26.6°');
  await expect(readout(sim, 'friction')).toHaveText(/7\.01/);
  await expect(readout(sim, 'acceleration')).toHaveText(/0\.88/);
  await expect(sim.frame.locator('.readout-note').first()).toHaveText(/stop at the foot/, { timeout: 8000 });
  // At rest against the stop: no acceleration, and friction at its limit μs N.
  await expect(readout(sim, 'acceleration')).toHaveText(/^0\.00/);
  await expect(readout(sim, 'friction')).toHaveText(/8\.76/);
  await page.getByTestId('act-record').click();
  await expect(page.getByTestId('measurements')).toContainText('angle = 26.60°');
  await sim.check('slip-angle');
  await expectTask(page, 'slip-angle', 'correct');
  await expect(page.getByTestId('status')).toHaveText('complete');
  expect(sim.errors).toEqual([]);
});

test('friction: Hindi, dark, reduced motion; μk never above μs; keyboard steps', async ({ page }) => {
  const sim = await openSim(page, 'friction-incline', '&lang=hi&theme=dark&rm=1&lp=1');
  await expect(sim.frame.locator('html')).toHaveAttribute('lang', 'hi');
  await expect(sim.frame.locator('html')).toHaveAttribute('data-theme', 'dark');

  // Reduced motion: past the slip angle the block is at the foot at once.
  await sim.frame.locator('#angle').fill('40');
  await expect(sim.frame.locator('.readout-note').first()).toHaveText(/रोक से टिका है/);
  await expect(sim.frame.locator('.sim-scene')).toHaveAttribute('aria-label', /सीमा/);
  await sim.frame.locator('#put-back').click();
  await expect(sim.frame.locator('.readout-note').first()).toHaveText(/रोक से टिका है/);

  await sim.frame.locator('#mu_s').fill('0.3');
  await expect(sim.frame.locator('output[for=mu_k]')).toHaveText('0.30');

  const angle = sim.frame.locator('#angle');
  await sim.frame.locator('#reset').click();
  await expect(readout(sim, 'angle')).toHaveText('0.0°');
  await angle.focus();
  await angle.press('ArrowRight');
  await expect(angle).toHaveAttribute('aria-valuetext', '0.1 डिग्री');
  expect(sim.errors).toEqual([]);
});

test('friction: a lesson host records each card task without making it active', async ({ page }) => {
  const sim = await openSim(page, 'friction-incline', '&rm=1');
  const tasks = cardTasks('phy/laws-of-motion/friction.deep_dive.json', 'sim.laws-of-motion.friction-incline');
  const setup: Record<string, [string, string]> = { 'friction-15': ['15', '15.0°'], 'friction-20': ['20', '20.0°'], 'slip-angle': ['26.6', '26.6°'] };
  expect(tasks.map((t) => t.id)).toEqual(Object.keys(setup));
  for (const task of tasks) {
    const [angle, shown] = setup[task.id] ?? ['0', '0.0°'];
    await sim.frame.locator('#angle').fill(angle);
    await expect(readout(sim, 'angle')).toHaveText(shown);
    // The harness made friction-15 active at load and never changes it: the record names the task.
    const m = await recordWithoutActivating(page, task.id);
    expect(m.name).toBe(task.measurement);
    expect(meetsCard(task, m)).toBe(true);
  }
  // Reduced motion: past the slip angle the block rests against the stop, so it has no acceleration.
  await expect(readout(sim, 'acceleration')).toHaveText(/^0\.00/);
  await expect(readout(sim, 'friction')).toHaveText(/8\.76/);
  expect(sim.errors).toEqual([]);
});
