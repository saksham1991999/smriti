/**
 * FAKE API, dev and test only: the social routes SOC-03, SOC-09, SOC-10, SOC-25 and the SOC-01
 * activity feed need, as apps/api answers them (`social.py`, `leagues.py`). People, friends and
 * week XP come from ./social; a league result or feed item exists only when a test or demo adds it.
 */
import type { components } from '@smriti/api-client';
import type { HttpResponse } from '@smriti/app-core';

import type { FeatureContext, FeatureModule, FeatureRequest } from './features';
import { problem } from './guardian';
import { json, raw } from './http';
import type { FakeUser } from './server';
import type { SocialFakes } from './social';

type S = components['schemas'];

export class SocialMoreFakes implements FeatureModule {
  /** Last week's result per user (written by the weekly rollover on the server). */
  readonly results = new Map<string, S['LeagueResult']>();
  /** Activity items: `social.activity_items` rows. */
  readonly feed: { id: string; userId: string; kind: S['FeedItem']['kind']; ref: string | null; at: number }[] = [];
  private readonly privacy = new Map<string, { discoverable: boolean; first: boolean }>();

  constructor(
    private readonly ctx: FeatureContext,
    private readonly social: SocialFakes,
  ) {}

  private adult(u: FakeUser): boolean {
    return this.ctx.state(u).profile?.age_band === '18p';
  }

  private me(u: FakeUser): S['Me'] {
    const handle = [...this.social.handles.entries()].find(([, id]) => id === u.id)?.[0] ?? null;
    const p = this.privacy.get(u.id) ?? { discoverable: this.adult(u), first: true };
    return { handle, public_name: this.social.person(u, u.id).name, discoverable: p.discoverable, presence_visible: true, league_opt_out: false, board_school: false, board_city: false, handle_change_after: null };
  }

  private check(u: FakeUser, raw_: string): S['HandleCheck'] {
    const handle = raw_.trim().toLowerCase().replace(/^@/, '');
    if (!/^[a-z0-9_]{3,20}$/.test(handle)) return { handle, available: false, reason: 'invalid' };
    const owner = this.social.handles.get(handle);
    if (owner && owner !== u.id) return { handle, available: false, reason: 'taken' };
    return { handle, available: true, reason: 'ok' };
  }

  private board(u: FakeUser, scope: S['Leaderboard']['scope'], period: S['Leaderboard']['period']): S['Leaderboard'] {
    const base = { scope, period, rows: [] as S['BoardRow'][], me: null };
    if (scope === 'school' || scope === 'city') return { ...base, available: false, reason: scope === 'school' ? 'school_not_set' : 'city_not_set' };
    let ids: string[];
    if (scope === 'friends') ids = [u.id, ...(this.social.friends.get(u.id)?.keys() ?? [])];
    else if (scope === 'squad') {
      const squad = this.social.squads.find((s) => s.members.some((m) => m.userId === u.id));
      if (!squad) return { ...base, available: false, reason: 'no_squad' };
      ids = squad.members.map((m) => m.userId);
    } else ids = [...this.ctx.users()].filter((x) => !x.isAnonymous && this.adult(x) === this.adult(u)).map((x) => x.id);
    const rows = ids
      .map((id) => this.ctx.user(id))
      .filter((x): x is FakeUser => x !== null)
      .map((x) => ({ x, xp: this.social.weekXp(x) }))
      .sort((a, b) => b.xp - a.xp)
      .map(({ x, xp }, i) => ({ person: this.social.person(u, x.id), rank: i + 1, xp }));
    return { ...base, available: true, rows, me: rows.find((r) => r.person.is_self) ?? null };
  }

  route(req: FeatureRequest): HttpResponse | null {
    const { method: m, path: p, user: u, body } = req;
    if (!/^\/v1\/(social\/(me|handles|feed)|leaderboards|leagues\/result|duos\/)/.test(p)) return null;
    if (this.social.gate(u).state !== 'ok') return problem(403, 'social_unavailable');
    let r: RegExpExecArray | null;
    if (m === 'GET' && p === '/v1/social/me') return json(200, this.me(u));
    if (m === 'POST' && p === '/v1/social/me/first-visit') {
      this.privacy.set(u.id, { ...(this.privacy.get(u.id) ?? { discoverable: this.adult(u) }), first: false });
      return json(200, this.me(u));
    }
    if ((r = /^\/v1\/social\/handles\/([^/]+)$/.exec(p)) && m === 'GET') return json(200, this.check(u, decodeURIComponent(r[1]!)));
    if (m === 'PUT' && p === '/v1/social/me/handle') {
      if (!this.adult(u)) return problem(403, 'adults_only');
      const c = this.check(u, String(body.handle ?? ''));
      if (!c.available) return problem(c.reason === 'taken' ? 409 : 422, c.reason === 'taken' ? 'handle_taken' : 'handle_invalid');
      for (const [h, id] of this.social.handles) if (id === u.id) this.social.handles.delete(h);
      this.social.handles.set(c.handle, u.id);
      return json(200, this.me(u));
    }
    if (m === 'PUT' && p === '/v1/social/me/privacy') {
      const cur = this.privacy.get(u.id) ?? { discoverable: this.adult(u), first: true };
      if (typeof body.discoverable === 'boolean') cur.discoverable = body.discoverable;
      this.privacy.set(u.id, cur);
      return json(200, this.me(u));
    }
    if (m === 'GET' && p === '/v1/social/feed') {
      const ids = new Set([u.id, ...(this.social.friends.get(u.id)?.keys() ?? [])]);
      const items: S['FeedItem'][] = this.feed.filter((f) => ids.has(f.userId)).map((f) => ({ id: f.id, person: this.social.person(u, f.userId), kind: f.kind, ref: f.ref, created_at: new Date(f.at).toISOString(), reactions: {}, mine: null }));
      return json(200, items.reverse());
    }
    if (m === 'GET' && p === '/v1/leaderboards') {
      const scope = (req.url.searchParams.get('scope') ?? 'friends') as S['Leaderboard']['scope'];
      const period = req.url.searchParams.get('period') === 'all_time' ? 'all_time' : 'week';
      return json(200, this.board(u, scope, period));
    }
    if (m === 'GET' && p === '/v1/leagues/result') {
      const res = this.results.get(u.id);
      return res ? json(200, res) : problem(404, 'not_found');
    }
    if ((r = /^\/v1\/duos\/([^/]+)$/.exec(p)) && m === 'DELETE') {
      const duo = this.social.duos.find((d) => d.id === r![1] && (d.a === u.id || d.b === u.id));
      if (!duo) return problem(404, 'not_found');
      duo.status = 'ended';
      return raw(204, '', 'text/plain');
    }
    return null;
  }
}
