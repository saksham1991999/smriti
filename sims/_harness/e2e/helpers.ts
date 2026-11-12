import { readFileSync } from 'node:fs';
import { expect, type FrameLocator, type Page } from '@playwright/test';

export interface OpenedSim {
  frame: FrameLocator;
  errors: string[];
  logTypes(): Promise<string[]>;
  check(taskId: string): Promise<void>;
  taskStatus(taskId: string): Promise<string | null>;
}

/** Open a sim in the harness, wait for the handshake and collect console errors from every frame. */
export async function openSim(page: Page, simId: string, query = ''): Promise<OpenedSim> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`/_harness/dist/index.html?sim=${simId}${query}`);
  await expect(page.getByTestId('status')).toHaveText(/running|complete/, { timeout: 10_000 });
  const frame = page.frameLocator('[data-testid=sim-frame]');
  return {
    frame,
    errors,
    logTypes: () => page.evaluate(() => window.__harness.log.map((e) => `${e.dir}:${e.type}`)),
    async check(taskId: string) {
      await page.getByTestId(`check-${taskId}`).click();
    },
    taskStatus: (taskId: string) => page.getByTestId(`task-${taskId}`).getAttribute('data-status'),
  };
}

/** The handshake happened in order: hello, then init, then ready. */
export async function expectHandshake(sim: OpenedSim): Promise<void> {
  const types = await sim.logTypes();
  const hello = types.indexOf('received:hello');
  const init = types.indexOf('sent:init');
  const ready = types.indexOf('received:ready');
  expect(hello).toBeGreaterThanOrEqual(0);
  expect(init).toBeGreaterThan(hello);
  expect(ready).toBeGreaterThan(init);
  expect(types).not.toContain('received:error');
  expect(types).not.toContain('host:rejected');
}

export async function expectTask(page: Page, taskId: string, status: 'correct' | 'wrong' | 'pending' | 'skipped'): Promise<void> {
  await expect(page.getByTestId(`task-${taskId}`)).toHaveAttribute('data-status', status);
}

/**
 * Record a reading for a task the way a lesson host does: the record message names the task, but
 * the host never made it the active task. Returns the measurement the sim sent back.
 */
export async function recordWithoutActivating(page: Page, taskId: string): Promise<{ name: string; value: number; unit: string; taskId?: string }> {
  const before = await page.evaluate(() => window.__harness.host?.session.measurements.length ?? 0);
  await page.evaluate((id) => window.__harness.host?.session.record(id), taskId);
  await expect.poll(() => page.evaluate(() => window.__harness.host?.session.measurements.length ?? 0)).toBe(before + 1);
  return page.evaluate(() => {
    const m = window.__harness.host?.session.measurements.at(-1);
    if (!m) throw new Error('no measurement');
    return { name: m.name, value: m.value, unit: m.unit, ...(m.taskId !== undefined ? { taskId: m.taskId } : {}) };
  });
}

export interface CardTask {
  id: string;
  measurement: string;
  expected: { value: number; unit: string | null; tolerance: { abs?: number; rel?: number } };
}

/** The tasks of a lesson's sim card, read from content/lessons (the card the lesson host checks against). */
export function cardTasks(lessonFile: string, simRequestId: string): CardTask[] {
  const path = new URL(`../../../content/lessons/${lessonFile}`, import.meta.url);
  const lesson = JSON.parse(readFileSync(path, 'utf8')) as { cards: Array<{ sim?: string; tasks?: CardTask[] }> };
  const card = lesson.cards.find((c) => c.sim === simRequestId);
  if (!card?.tasks) throw new Error(`no sim card for ${simRequestId} in ${lessonFile}`);
  return card.tasks;
}

/** The card's own check: the same unit and a value within the tolerance. */
export function meetsCard(task: CardTask, m: { value: number; unit: string }): boolean {
  const tol = task.expected.tolerance.abs ?? Math.abs(task.expected.value) * (task.expected.tolerance.rel ?? 0);
  return m.unit === (task.expected.unit ?? '') && Math.abs(m.value - task.expected.value) <= tol + 1e-9;
}
