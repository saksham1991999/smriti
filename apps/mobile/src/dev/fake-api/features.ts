/**
 * FAKE API, dev and test only (see ./server.ts). The Phase 2 and 3 endpoints the app's later
 * screens call, shaped as apps/api answers them: parent mode (`/v1/guardian/*`, `/v1/me/limits`,
 * `/v1/me/time-requests`), social, speech, voice, Feynman, insights and live mocks.
 *
 * Every number comes from the users' own events or from what a test or demo put here. Nothing is
 * invented: a learner with no activity gets zeros and empty lists, as from the real API.
 */
import type { HttpResponse, SyncStateResponse } from '@smriti/app-core';

import { AiFakes } from './ai';
import { ExportsFake } from './exports';
import { InsightsFakes } from './insights';
import { LiveFakes } from './live';
import { NotificationPrefsFake } from './notification-prefs';
import { AccountFakes } from './account';
import { GuardianFakes } from './guardian';
import { SocialMoreFakes } from './social-more';
import { PhotoDoubtFake } from './photodoubt';
import { RolePlayFake } from './roleplay';
import { ParentFakes } from './parent';
import { PlanFake } from './plan';
import { SocialFakes } from './social';
import type { FakeUser } from './server';

export interface FeatureRequest {
  method: string;
  path: string;
  url: URL;
  body: Record<string, unknown>;
  user: FakeUser;
  /** Request headers (Idempotency-Key and friends); tests may pass a plain object. */
  headers?: Record<string, string | undefined>;
}

export interface FeatureContext {
  clock: () => number;
  user: (id: string) => FakeUser | null;
  users: () => Iterable<FakeUser>;
  /** The flags `/v1/config` serves (the API reads the same ones). */
  flags: () => Record<string, unknown>;
  state: (user: FakeUser) => SyncStateResponse;
}

export interface FeatureModule {
  route(req: FeatureRequest): HttpResponse | null | Promise<HttpResponse | null>;
}

export class FeatureFakes {
  readonly parent: ParentFakes;
  readonly social: SocialFakes;
  readonly ai: AiFakes;
  readonly insights: InsightsFakes;
  readonly live: LiveFakes;
  readonly notificationPrefs: NotificationPrefsFake;
  readonly plan: PlanFake;
  readonly guardian: GuardianFakes;
  readonly account: AccountFakes;
  readonly socialMore: SocialMoreFakes;
  readonly roleplay: RolePlayFake;
  readonly photoDoubt: PhotoDoubtFake;
  readonly exports: ExportsFake;
  private readonly modules: FeatureModule[];

  constructor(readonly ctx: FeatureContext) {
    this.parent = new ParentFakes(ctx);
    this.social = new SocialFakes(ctx);
    this.ai = new AiFakes(ctx);
    this.insights = new InsightsFakes(ctx);
    this.live = new LiveFakes(ctx);
    this.notificationPrefs = new NotificationPrefsFake(ctx);
    this.modules = [this.parent, this.social, this.ai, this.insights, this.live, this.notificationPrefs];
    // Today's plan (HOME-02, HOME-03).
    this.plan = new PlanFake(ctx);
    this.use(this.plan);
    // Guardian consent and link requests, account deletion, and SOC-03/09/10/25 and the feed.
    this.use((this.guardian = new GuardianFakes(ctx, this.parent, this.social)));
    this.use((this.account = new AccountFakes(ctx)));
    this.use((this.socialMore = new SocialMoreFakes(ctx, this.social)));
    // AI-21 role play and AI-16..19 photo doubts.
    this.use((this.roleplay = new RolePlayFake(ctx)));
    this.use((this.photoDoubt = new PhotoDoubtFake(ctx, this.guardian)));
    // ME-23 exports (PDF books and the DPDP data copy).
    this.use((this.exports = new ExportsFake(ctx)));
  }

  /** Adds a module (later features register theirs here). */
  use(module: FeatureModule): void {
    this.modules.push(module);
  }

  async route(req: FeatureRequest): Promise<HttpResponse | null> {
    for (const m of this.modules) {
      const res = await m.route(req);
      if (res) return res;
    }
    return null;
  }
}
