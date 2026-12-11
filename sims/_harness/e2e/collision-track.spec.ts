import { expect, test } from '@playwright/test';
import { cardTasks, expectHandshake, expectTask, meetsCard, openSim, recordWithoutActivating } from './helpers';

const readout = (sim: Awaited<ReturnType<typeof openSim>>, name: string) => sim.frame.locator(`.readout[data-name=${name}] .readout-v`);

test('collision: 1 kg hits 3 kg at 4 m/s; elastic bounces back at 2 m/s, sticking loses 6 J', async ({ page }) => {
  const sim = await openSim(page, 'collision-track');
  await expectHandshake(sim);

  // Nothing is measured before a launch.
  await sim.check('equal-masses');
  await expectTask(page, 'equal-masses', 'wrong');

  await sim.frame.locator('#launch').click();
  await expect(readout(sim, 'v1_final')).toHaveText('−2.00 m/s', { timeout: 8000 });
  await expect(readout(sim, 'v2_final')).toHaveText('2.00 m/s');
  await expect(readout(sim, 'ke_lost')).toHaveText('0.00 J');
  await expect(readout(sim, 'momentum')).toHaveText('4.00 kg m/s');
  await page.getByTestId('activate-light-on-heavy').click();
  await sim.check('light-on-heavy');
  await expectTask(page, 'light-on-heavy', 'correct');

  // Changing the collision type clears the result until the next launch.
  await sim.frame.getByText('Carts stick together').click();
  await expect(readout(sim, 'ke_lost')).toHaveText('0.00 J');
  await expect(readout(sim, 'kinetic_energy')).toHaveText('8.00 J');
  await sim.frame.locator('#launch').click();
  await expect(readout(sim, 'ke_lost')).toHaveText('6.00 J', { timeout: 8000 });
  await expect(readout(sim, 'v1_final')).toHaveText('1.00 m/s');
  await expect(readout(sim, 'v2_final')).toHaveText('1.00 m/s');
  await expect(readout(sim, 'kinetic_energy')).toHaveText('2.00 J');
  await expect(readout(sim, 'momentum')).toHaveText('4.00 kg m/s');
  await expect(sim.frame.locator('.bar-lost')).toHaveCount(1);
  await page.getByTestId('activate-stick').click();
  await sim.check('stick');
  await expectTask(page, 'stick', 'correct');
  expect(sim.errors).toEqual([]);
});

test('collision: equal masses swap velocities; reduced motion shows before and after at once', async ({ page }) => {
  const sim = await openSim(page, 'collision-track', '&rm=1');
  await expect(sim.frame.locator('#play')).toHaveCount(0);
  await sim.frame.locator('#m2').fill('1');
  // The task needs an elastic collision: the same masses sticking do not pass.
  await sim.frame.getByText('Carts stick together').click();
  await sim.frame.locator('#launch').click();
  await expect(readout(sim, 'v2_final')).toHaveText('2.00 m/s');
  await sim.check('equal-masses');
  await expectTask(page, 'equal-masses', 'wrong');

  await sim.frame.getByText('Elastic').click();
  await sim.frame.locator('#launch').click();
  await expect(readout(sim, 'v2_final')).toHaveText('4.00 m/s');
  await expect(readout(sim, 'v1_final')).toHaveText('0.00 m/s');
  await expect(sim.frame.locator('.ghost-body')).toHaveCount(1);
  await expect(sim.frame.locator('.bar-lost')).toHaveCount(0);
  await sim.check('equal-masses');
  await expectTask(page, 'equal-masses', 'correct');
  expect(sim.errors).toEqual([]);
});

test('collision: Hindi, dark theme and battery saver; keyboard sliders', async ({ page }) => {
  const sim = await openSim(page, 'collision-track', '&lang=hi&theme=dark&rm=1&lp=1');
  await expect(sim.frame.locator('html')).toHaveAttribute('lang', 'hi');
  await expect(sim.frame.locator('html')).toHaveAttribute('data-theme', 'dark');
  const v1 = sim.frame.locator('#v1');
  await v1.focus();
  await v1.press('ArrowRight');
  await expect(v1).toHaveAttribute('aria-valuetext', '4.1 मीटर प्रति सेकंड');
  await v1.press('ArrowLeft');
  await sim.frame.getByText('गाड़ियाँ आपस में सट जाती हैं').click();
  await sim.frame.locator('#launch').focus();
  await sim.frame.locator('#launch').press('Enter');
  await expect(readout(sim, 'ke_lost')).toHaveText('6.00 J');
  await expect(sim.frame.locator('.bar-lost-label')).toHaveText('क्षति');
  await expect(sim.frame.locator('.sim-scene')).toHaveAttribute('aria-label', /सटने के बाद/);
  expect(sim.errors).toEqual([]);
});

test('collision: pause, record, save and restore, and host reset', async ({ page }) => {
  const sim = await openSim(page, 'collision-track', '&lp=1');
  await sim.frame.locator('#v1').fill('0.5');
  await sim.frame.locator('#launch').click();
  // Paused on the way: no collision yet, so nothing is measured.
  await sim.frame.locator('#play').click();
  await expect(sim.frame.locator('#play')).toHaveText('Play');
  await page.waitForTimeout(1500);
  await expect(readout(sim, 'v1_final')).toHaveText('0.00 m/s');
  await sim.frame.locator('#v1').fill('4');
  await sim.frame.locator('#launch').click();
  await expect(readout(sim, 'v1_final')).toHaveText('−2.00 m/s', { timeout: 8000 });

  await page.getByTestId('act-record').click();
  // Only real rows: the empty table already has one "No readings yet." row.
  await expect(page.getByTestId('measurements').locator('tbody tr', { hasText: '=' })).toHaveCount(1);
  await expect(page.getByTestId('measurements').locator('tbody tr', { hasText: '=' }).first()).toContainText('v2_final = 2.00');

  await page.getByTestId('act-save').click();
  await expect.poll(() => sim.logTypes()).toContain('received:snapshot');
  await sim.frame.locator('#m2').fill('2');
  await expect(readout(sim, 'v1_final')).toHaveText('0.00 m/s');
  await page.getByTestId('act-restore').click();
  await expect(readout(sim, 'v1_final')).toHaveText('−2.00 m/s');
  await expect(sim.frame.locator('#m2')).toHaveValue('3');

  await sim.frame.locator('#m1').fill('2');
  await page.getByTestId('act-reset').click();
  await expect(sim.frame.locator('#m1')).toHaveValue('1');
  await expect(readout(sim, 'v1_final')).toHaveText('0.00 m/s');
  expect(sim.errors).toEqual([]);
});

for (const size of [
  { width: 320, height: 640 },
  { width: 640, height: 320 },
]) {
  test(`collision: fits ${size.width}×${size.height} with no sideways scroll`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/collision-track/dist/index.html?rm=1');
    await expect(page.locator('#launch')).toBeVisible();
    await page.locator('#launch').click();
    await expect(page.locator('.readout[data-name=v1_final] .readout-v')).toHaveText('−2.00 m/s');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

test('collision: a lesson host records each card task without making it active', async ({ page }) => {
  const sim = await openSim(page, 'collision-track', '&rm=1');
  const tasks = cardTasks('phy/work-energy-power/collisions.deep_dive.json', 'sim.work-energy-power.collision-track');
  const setup: Record<string, { m2: string; kind: 'elastic' | 'stick' }> = {
    'equal-masses': { m2: '1', kind: 'elastic' },
    'light-on-heavy': { m2: '3', kind: 'elastic' },
    stick: { m2: '3', kind: 'stick' },
  };
  expect(tasks.map((t) => t.id)).toEqual(Object.keys(setup));
  for (const task of tasks) {
    const s = setup[task.id] ?? { m2: '3', kind: 'elastic' };
    await sim.frame.locator('#m2').fill(s.m2);
    await sim.frame.locator(`label:has(input[value=${s.kind}])`).click();
    await sim.frame.locator('#launch').click();
    await expect(sim.frame.locator('.readout[data-name=v2_final] .readout-v')).not.toHaveText(/^0\.00/);
    const m = await recordWithoutActivating(page, task.id);
    expect(m.name).toBe(task.measurement);
    expect(meetsCard(task, m)).toBe(true);
  }
  expect(sim.errors).toEqual([]);
});
