import { expect, test } from '@playwright/test';
import { cardTasks, expectHandshake, expectTask, meetsCard, openSim, recordWithoutActivating } from './helpers';

const readout = (sim: Awaited<ReturnType<typeof openSim>>, name: string) => sim.frame.locator(`.readout[data-name=${name}] .readout-v`);

test('flywheel: disc α 12.5 rad/s², 50 J after 2 m, ring α 6.25 rad/s²', async ({ page }) => {
  const sim = await openSim(page, 'flywheel-cord');
  await expectHandshake(sim);

  await expect(readout(sim, 'torque')).toHaveText(/5\.00/);
  await expect(readout(sim, 'moment_of_inertia')).toHaveText(/0\.400/);
  await expect(readout(sim, 'alpha')).toHaveText(/12\.50/);
  // The card setup alone does not pass: the learner has to pull the cord.
  await sim.check('disc');
  await expectTask(page, 'disc', 'wrong');

  // Nothing has unwound before Start.
  await page.getByTestId('activate-energy').click();
  await sim.check('energy');
  await expectTask(page, 'energy', 'wrong');
  await sim.frame.locator('#start').click();
  await expect(readout(sim, 'unwound')).toHaveText(/^2\.00/, { timeout: 8000 });
  await sim.check('disc');
  await expectTask(page, 'disc', 'correct');
  await expect(readout(sim, 'kinetic_energy')).toHaveText(/50\.00/);
  await expect(readout(sim, 'work')).toHaveText(/50\.00/);
  await expect(readout(sim, 'omega')).toHaveText(/15\.81/);
  await page.getByTestId('act-record').click();
  await expect(page.getByTestId('measurements')).toContainText('kinetic_energy = 50.00 J');
  await sim.check('energy');
  await expectTask(page, 'energy', 'correct');

  await page.getByTestId('activate-ring').click();
  await sim.frame.getByText('Ring', { exact: true }).click();
  await expect(readout(sim, 'moment_of_inertia')).toHaveText(/0\.800/);
  await expect(readout(sim, 'alpha')).toHaveText(/6\.25/);
  await sim.frame.locator('#start').click();
  await expect(readout(sim, 'unwound')).toHaveText(/^2\.00/, { timeout: 8000 });
  await sim.check('ring');
  await expectTask(page, 'ring', 'correct');
  await expect(page.getByTestId('status')).toHaveText('complete');
  expect(sim.errors).toEqual([]);
});

test('flywheel: Hindi, dark, reduced motion; Start shows the end at once; a new setting starts over', async ({ page }) => {
  const sim = await openSim(page, 'flywheel-cord', '&lang=hi&theme=dark&rm=1&lp=1');
  await expect(sim.frame.locator('html')).toHaveAttribute('lang', 'hi');
  await expect(sim.frame.locator('#play')).toHaveCount(0);
  await sim.frame.locator('#cord_length').fill('3');
  await sim.frame.locator('#start').click();
  // K = W = F s = 25 N × 3 m.
  await expect(readout(sim, 'kinetic_energy')).toHaveText(/75\.00/);
  await expect(readout(sim, 'work')).toHaveText(/75\.00/);
  await expect(sim.frame.locator('.sim-scene')).toHaveAttribute('aria-label', /गतिज ऊर्जा/);

  await sim.frame.getByText('वलय', { exact: true }).click();
  await expect(readout(sim, 'unwound')).toHaveText(/^0\.00/);
  const pull = sim.frame.locator('#pull');
  await pull.focus();
  await pull.press('ArrowLeft');
  await pull.press('ArrowLeft');
  // Ring: α = F R / (M R²) = 24 × 0.2 / 0.8.
  await expect(pull).toHaveAttribute('aria-valuetext', '24.0 N');
  await expect(readout(sim, 'alpha')).toHaveText(/6\.00/);
  expect(sim.errors).toEqual([]);
});

test('flywheel: a lesson host records each card task without making it active', async ({ page }) => {
  const sim = await openSim(page, 'flywheel-cord', '&rm=1');
  const tasks = cardTasks('phy/rotational-motion/rotational-dynamics.deep_dive.json', 'sim.rotational-motion.flywheel-cord');
  expect(tasks.map((t) => t.id)).toEqual(['disc', 'energy', 'ring']);
  for (const task of tasks) {
    if (task.id === 'ring') await sim.frame.getByText('Ring', { exact: true }).click();
    await sim.frame.locator('#start').click();
    await expect(readout(sim, 'unwound')).toHaveText(/^2\.00/);
    const m = await recordWithoutActivating(page, task.id);
    expect(m.name).toBe(task.measurement);
    expect(meetsCard(task, m)).toBe(true);
  }
  expect(sim.errors).toEqual([]);
});

test('flywheel: the disc task needs a pull, not just the starting setup', async ({ page }) => {
  const sim = await openSim(page, 'flywheel-cord', '&rm=1');
  await sim.check('disc');
  await expectTask(page, 'disc', 'wrong');
  await sim.frame.locator('#start').click();
  await sim.check('disc');
  await expectTask(page, 'disc', 'correct');
  expect(sim.errors).toEqual([]);
});
