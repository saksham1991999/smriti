/**
 * FAKE API, dev and test only (see ./server.ts): `GET /v1/exports`, `GET /v1/exports/{id}` and
 * `POST /v1/exports/data` (ME-23, DPDP) as apps/api answers them. A new account has no exports; a
 * data request stays `queued` until a test or demo moves it with `add`, and the same
 * Idempotency-Key never creates a second one.
 */
import type { HttpResponse } from '@smriti/app-core';
import type { components } from '@smriti/api-client';

import type { FeatureContext, FeatureModule, FeatureRequest } from './features';
import { json } from './http';
import type { FakeUser } from './server';

type ExportOut = components['schemas']['ExportOut'];

export class ExportsFake implements FeatureModule {
  /** Per user: their exports, oldest first. */
  readonly rows = new Map<string, ExportOut[]>();
  /** The data exports already made, by person and request key (the header's replay answer). */
  private readonly byKey = new Map<string, ExportOut>();
  private seq = 0;

  constructor(private readonly ctx: FeatureContext) {}

  /** Test and demo hook: `user`'s export in any state (a ready row carries its signed url). */
  add(userId: string, row: Partial<ExportOut> & Pick<ExportOut, 'kind' | 'status'>): ExportOut {
    const out: ExportOut = {
      id: `00000000-0000-4000-8000-${String(++this.seq).padStart(12, '0')}`,
      kind: row.kind,
      template: row.template ?? null,
      status: row.status,
      pages: row.pages ?? null,
      bytes: row.bytes ?? null,
      requested_at: row.requested_at ?? new Date(this.ctx.clock()).toISOString(),
      completed_at: row.completed_at ?? null,
      expires_at: row.expires_at ?? null,
      url: row.url ?? null,
    };
    const list = this.rows.get(userId) ?? [];
    list.push(out);
    this.rows.set(userId, list);
    return out;
  }

  /** Marks `row`'s next state the way the worker would, for a test polling the screen. */
  advance(user: FakeUser, row: ExportOut, patch: Partial<ExportOut>): void {
    const list = this.rows.get(user.id) ?? [];
    const at = list.indexOf(row);
    if (at >= 0) list[at] = { ...row, ...patch };
  }

  route(req: FeatureRequest): HttpResponse | null {
    const { method: m, path: p, user } = req;
    if (!p.startsWith('/v1/exports')) return null;
    if (m === 'GET' && p === '/v1/exports') {
      const list = this.rows.get(user.id) ?? [];
      const kind = req.url.searchParams.get('kind');
      return json(200, { exports: kind ? list.filter((r) => r.kind === kind) : list });
    }
    if (m === 'POST' && p === '/v1/exports/data') {
      const key = req.headers?.['Idempotency-Key'] ?? req.headers?.['idempotency-key'] ?? null;
      if (key === null) return json(400, { code: 'idempotency_key_required' });
      if (!/^[A-Za-z0-9_.:-]{8,128}$/.test(key)) return json(400, { code: 'idempotency_key_invalid' });
      // Keyed by person too: the API's idempotency store is per subject.
      const slot = `${user.id}:${key}`;
      const made = this.byKey.get(slot);
      if (made) return json(202, made);
      const row = this.add(user.id, { kind: 'data_export', status: 'queued' });
      this.byKey.set(slot, row);
      return json(202, row);
    }
    const r = /^\/v1\/exports\/([^/]+)$/.exec(p);
    if (m === 'GET' && r) {
      const row = (this.rows.get(user.id) ?? []).find((x) => x.id === r[1]);
      return row ? json(200, row) : json(404, { code: 'not_found' });
    }
    return null;
  }
}
