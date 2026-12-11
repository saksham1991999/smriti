import { notificationPreferences } from '../src/services/notificationPrefs';
import { createTestApp } from './harness';

test('offline reminder changes reschedule now and sync when the connection returns', async () => {
  const { app, network, notifier, fake } = createTestApp();
  try {
    await app.boot();
    await app.ensureSession();
    await app.answerBirthYear(2008);
    await app.answerReminder('19:00');
    const prefs = notificationPreferences(app);
    await prefs.sync();
    expect(notifier.scheduled.some((n) => n.fireAt.includes('13:30:00'))).toBe(true);

    network.set(false);
    await prefs.update({ daily_reminder_at: '17:00' });
    expect(prefs.state.getState().pending).toBe(true);
    expect(notifier.scheduled.some((n) => n.fireAt.includes('11:30:00'))).toBe(true);
    expect((await app.deps.stores.kv.get('notification-prefs.v1'))).toContain('17:00');

    network.set(true);
    await prefs.sync();
    expect(prefs.state.getState().pending).toBe(false);
    const userId = app.store.getState().session.userId!;
    expect(fake.features.notificationPrefs.rows.get(userId)?.daily_reminder_at).toBe('17:00');

    await prefs.update({ reminder_enabled: false });
    expect(notifier.scheduled).toEqual([]);
  } finally {
    app.stop();
  }
});

test('signing out clears the saved preferences and scheduled reminders', async () => {
  const { app, notifier } = createTestApp();
  try {
    await app.boot();
    await app.ensureSession();
    await app.answerReminder('19:00');
    expect(notifier.scheduled.length).toBeGreaterThan(0);
    await app.signOut();
    expect(notifier.scheduled).toEqual([]);
    expect(notificationPreferences(app).state.getState().prefs?.daily_reminder_at).toBeNull();
  } finally {
    app.stop();
  }
});

test('a local edit made during a server read is not overwritten', async () => {
  const { app, fake } = createTestApp();
  try {
    await app.boot();
    await app.ensureSession();
    const handle = fake.handle.bind(fake);
    let release!: () => void;
    let entered!: () => void;
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    let held = false;
    jest.spyOn(fake, 'handle').mockImplementation(async (url, init) => {
      if (!held && new URL(url).pathname === '/v1/notification-prefs' && init.method === 'GET') {
        held = true;
        const response = await handle(url, init);
        entered();
        await waiting;
        return response;
      }
      return handle(url, init);
    });
    const prefs = notificationPreferences(app);
    const sync = prefs.sync();
    await started;
    await prefs.update({ reminder_enabled: true, daily_reminder_at: '17:00' });
    release();
    await sync;
    expect(prefs.state.getState().prefs?.daily_reminder_at).toBe('17:00');
    expect(prefs.state.getState().pending).toBe(false);
    expect(fake.features.notificationPrefs.rows.get(app.store.getState().session.userId!)?.daily_reminder_at).toBe('17:00');
  } finally {
    app.stop();
  }
});

test('a cached reminder from a different account is not reused', async () => {
  const { app } = createTestApp();
  try {
    await app.boot();
    await app.ensureSession();
    await app.answerReminder('19:00');
    const service = notificationPreferences(app);
    await service.sync();
    const raw = JSON.parse((await app.deps.stores.kv.get('notification-prefs.v1'))!);
    raw.owner = 'another-account';
    await app.deps.stores.kv.set('notification-prefs.v1', JSON.stringify(raw));
    await service.init();
    expect(service.state.getState().prefs?.daily_reminder_at).toBeNull();
    expect(service.state.getState().pending).toBe(false);
  } finally {
    app.stop();
  }
});

test('a failed local save is reported and can be retried offline', async () => {
  const { app, network } = createTestApp();
  try {
    await app.boot();
    await app.ensureSession();
    const prefs = notificationPreferences(app);
    await prefs.sync();
    network.set(false);
    const set = app.deps.stores.kv.set.bind(app.deps.stores.kv);
    jest.spyOn(app.deps.stores.kv, 'set').mockRejectedValueOnce(new Error('storage unavailable')).mockImplementation(set);
    await expect(prefs.update({ reminder_enabled: true, daily_reminder_at: '17:00' })).rejects.toThrow('storage unavailable');
    expect(prefs.state.getState()).toMatchObject({ pending: true, error: true });
    await prefs.retry();
    expect(prefs.state.getState()).toMatchObject({ pending: true, error: false });
    expect(await app.deps.stores.kv.get('notification-prefs.v1')).toContain('17:00');
  } finally {
    app.stop();
  }
});

test('minor local reminders respect stricter quiet hours and clamp shorter ones', async () => {
  const { app, network, notifier } = createTestApp();
  try {
    await app.boot();
    await app.ensureSession();
    await app.answerBirthYear(2008);
    await app.answerReminder('19:00');
    await notificationPreferences(app).sync();
    network.set(false);
    const prefs = notificationPreferences(app);
    await prefs.update({ daily_reminder_at: '20:50', quiet_start: '20:45', quiet_end: '07:15' });
    expect(notifier.scheduled.length).toBeGreaterThan(0);
    expect(notifier.scheduled.every((n) => n.fireAt.includes('01:45:00'))).toBe(true);
    await prefs.update({ daily_reminder_at: '22:00', quiet_start: '23:00', quiet_end: '06:00' });
    expect(notifier.scheduled.every((n) => n.fireAt.includes('01:30:00'))).toBe(true);
  } finally {
    app.stop();
  }
});

test('a minor cannot switch on an adult-only setting by sending the value in another form', async () => {
  const { app, fake } = createTestApp();
  try {
    await app.boot();
    await app.ensureSession();
    await app.answerBirthYear(2008);
    const token = await app.auth.getAccessToken();
    const patch = (body: Record<string, unknown>) => fake.handle('http://fake.local/v1/notification-prefs', { method: 'PATCH', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    for (const value of [true, 1, '1', 'true']) expect((await patch({ smart_timing: value })).status).toBe(403);
    expect((await patch({ smart_timing: false })).status).toBe(200);
  } finally {
    app.stop();
  }
});
