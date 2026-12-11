/**
 * PAY-17 link page for the fake API (shaped like routes/billing.py child-payment-links; no login).
 * PAY-03's handler in index.ts makes the links. Checkout answers with the test key `rzp_test_fake`, so
 * the page shows its test approve step; the fake "webhook" then lands on the next view.
 */
import { http, HttpResponse, type RequestHandler } from "msw";
import type { components } from "@smriti/api-client";
import { computeState, type FakeDbData } from "./state";

export interface FakePayLink {
  userId: string;
  expiresAt: number;
  status: "open" | "paid" | "cancelled";
  startedAt?: number;
  approved?: boolean;
  subscriptionId?: string;
}

const PRICE = 9900;
const INTRO = 100;

export function createChildPayHandlers(o: { url: (p: string) => string; now: () => number; db: () => FakeDbData; save: () => void; problem: (status: number, code: string) => Response }): RequestHandler[] {
  const lookup = (token: unknown) => {
    const link = o.db().payLinks?.[String(token)];
    const user = link ? o.db().users[link.userId] : undefined;
    return link && user && !user.deletedAt ? { link, user } : null;
  };
  return [
    http.get(o.url("/v1/billing/child-payment-links/:token"), ({ params }) => {
      const found = lookup(params.token);
      if (!found) return o.problem(404, "not_found");
      const { link, user } = found;
      if (link.status === "open" && link.approved) {
        // ponytail: Pro turns on at the first view after the test approve step; a real decline needs the API.
        user.entitlement = { plan: "pro", pro_until: new Date(o.now() + 30 * 86_400_000).toISOString(), status: "active", is_intro: !user.introClaimed, source: "razorpay", cancel_at_period_end: false };
        user.introClaimed = true;
        user.version += 1;
        delete link.startedAt;
        delete link.approved;
        o.save();
      }
      const status = link.status !== "open" ? link.status : link.expiresAt <= o.now() ? "expired" : user.entitlement.plan === "pro" ? "already_pro" : "open";
      const pet = computeState(user, o.now()).pet;
      const out: components["schemas"]["ChildPayLinkOut"] = {
        status,
        child_first_name: user.name?.split(" ")[0] || null,
        pet: pet ? { species: pet.species === "dog" ? "dog" : "cat", name: pet.name } : null,
        plan: "monthly",
        intro: !user.introClaimed,
        amount_today_paise: user.introClaimed ? PRICE : INTRO,
        then_paise: PRICE,
        expires_at: new Date(link.expiresAt).toISOString(),
      };
      return HttpResponse.json(out);
    }),
    http.post(o.url("/v1/billing/child-payment-links/:token/subscription"), ({ params }) => {
      const found = lookup(params.token);
      if (!found) return o.problem(404, "not_found");
      const { link, user } = found;
      if (link.status === "open" && link.expiresAt <= o.now()) return o.problem(410, "link_expired");
      if (link.status !== "open") return o.problem(409, "link_used");
      if (user.entitlement.plan === "pro") return o.problem(409, "already_pro");
      link.startedAt = o.now();
      const subscriptionId = `sub_fake${crypto.randomUUID().slice(0, 12)}`;
      link.subscriptionId = subscriptionId;
      o.save();
      const intro = !user.introClaimed;
      const out: components["schemas"]["RazorpaySubscriptionOut"] = {
        subscription_id: subscriptionId,
        key_id: "rzp_test_fake",
        product_id: intro ? "pro_monthly_intro_web" : "pro_monthly_web",
        intro,
        amount_today_paise: intro ? INTRO : PRICE,
        then_paise: PRICE,
      };
      return HttpResponse.json(out);
    }),
    // The local test approve step (rzp_test_fake) plays Razorpay's activation webhook; the next view grants Pro.
    http.post(o.url("/v1/dev/billing/approve"), async ({ request }) => {
      const body = (await request.json()) as { link_token?: string; subscription_id?: string };
      if (!body.subscription_id || body.subscription_id.length < 3) return o.problem(422, "validation_error");
      const found = lookup(body.link_token);
      if (!found?.link.startedAt) return o.problem(404, "not_found");
      if (body.subscription_id !== found.link.subscriptionId) return o.problem(404, "subscription_not_found");
      found.link.approved = true;
      o.save();
      return HttpResponse.json({});
    }),
  ];
}
