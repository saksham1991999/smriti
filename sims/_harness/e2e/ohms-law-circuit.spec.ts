import { expect, test } from '@playwright/test';
import { expectHandshake, expectTask, openSim } from './helpers';

test('circuit: loads, handshakes and completes "make the ammeter read 0.5 A"', async ({ page }) => {
  const sim = await openSim(page, 'ohms-law-circuit');
  await expectHandshake(sim);

  // Default 3 V across 12 Ω is 0.25 A: not right yet.
  await sim.check('current-half-amp');
  await expectTask(page, 'current-half-amp', 'wrong');
  await expect(page.getByTestId('feedback-current-half-amp')).toContainText('current');

  await sim.frame.locator('#voltage').fill('6');
  await expect(sim.frame.locator('.readout[data-name=current] .readout-v')).toHaveText(/0\.50/);
  await sim.check('current-half-amp');
  await expectTask(page, 'current-half-amp', 'correct');
  expect(sim.errors).toEqual([]);
});

test('circuit: doubling the current must keep the voltage; recording three readings', async ({ page }) => {
  const sim = await openSim(page, 'ohms-law-circuit');
  await page.getByTestId('activate-double-current').click();
  // The sim takes the task's baseline when the async `task` message arrives. A check is a round trip
  // after it, so once the result is back the baseline is set and the resistor can change.
  await sim.check('double-current');
  await expectTask(page, 'double-current', 'wrong');
  await sim.frame.locator('#r1').fill('6');
  await sim.check('double-current');
  await expectTask(page, 'double-current', 'correct');

  await page.getByTestId('activate-three-readings').click();
  // Recorded rows (the empty table has a placeholder row without "=").
  const rows = page.getByTestId('measurements').locator('tbody tr', { hasText: '=' });
  for (const [i, v] of ['2', '4', '6'].entries()) {
    await sim.frame.locator('#voltage').fill(v);
    await page.getByTestId('act-record').click();
    // Record is an async message: wait for its row before the next slider change.
    await expect(rows).toHaveCount(i + 1);
  }
  await sim.check('three-readings');
  await expectTask(page, 'three-readings', 'correct');
  expect(sim.errors).toEqual([]);
});

test('circuit: keyboard, Hindi, dark and reduced motion', async ({ page }) => {
  const sim = await openSim(page, 'ohms-law-circuit', '&lang=hi&theme=dark&rm=1&lp=1');
  const slider = sim.frame.locator('#voltage');
  await slider.focus();
  await slider.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuetext', '3.5 वोल्ट');
  await expect(sim.frame.locator('html')).toHaveAttribute('lang', 'hi');
  await expect(sim.frame.locator('html')).toHaveAttribute('data-theme', 'dark');
  // Reduced motion: no moving dots, static direction arrows instead.
  await expect(sim.frame.locator('.dots circle')).toHaveCount(0);
  expect(await sim.frame.locator('.chevrons path').count()).toBeGreaterThan(0);
  await expect(sim.frame.locator('.sim-scene')).toHaveAttribute('aria-label', /ऐमीटर/);
  expect(sim.errors).toEqual([]);
});
