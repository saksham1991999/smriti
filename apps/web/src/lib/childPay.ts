/**
 * PAY-17 web link page (me-money §5.12): a parent opens `/pay/child/{token}` without signing in.
 * `GET /v1/billing/child-payment-links/{token}` gives the child's first name, pet, price and the
 * link's status; [Continue to pay] starts a web subscription on the child's account and opens
 * Razorpay Checkout. Locally the API's FakeRazorpay answers with key `rzp_test_fake`: the page shows
 * the test approve step, Approve calls `devApprovePayLink`, and the page waits for Pro like PAY-08.
 */
import { useQuery } from "@tanstack/react-query";
import { newIdempotencyKey, unwrap, type ApiClient, type components } from "@smriti/api-client";
import type { Fetch } from "@smriti/app-core";
import type { Locale } from "@smriti/i18n";
import w4 from "../i18n-pending/w4.json";
import { pendingString } from "./pending";
import { loadCheckout, type RazorpayHandlerResponse } from "./billing";

export type PayLink = components["schemas"]["ChildPayLinkOut"];
export type PayLinkCheckout = components["schemas"]["RazorpaySubscriptionOut"];

const idem = () => ({ "Idempotency-Key": newIdempotencyKey() });
export const payLinkKey = (token: string) => ["child-pay-link", token] as const;
/** 404 (no such link) and 422 (not a token at all) both read as "we can't find this link". */
export const isMissing = (e: unknown) => e instanceof Error && "status" in e && (e.status === 404 || e.status === 422);

/**
 * The link page's view. `poll` refetches every 4 s while the page waits for the webhook: the API
 * allows 20 token lookups per IP per minute (routes/billing.py PAY_LINK_LOOKUPS_PER_MIN).
 */
export function usePayLink(client: ApiClient, token: string, poll: boolean) {
  return useQuery({
    queryKey: payLinkKey(token),
    queryFn: () => unwrap(client.GET("/v1/billing/child-payment-links/{token}", { params: { path: { token } } })),
    retry: (n, e) => n < 1 && !isMissing(e),
    refetchInterval: poll ? 4000 : false,
    // The parent comes back from the UPI app: show the link's state as it is now.
    refetchOnWindowFocus: true,
  });
}

export function startPayLink(client: ApiClient, token: string): Promise<PayLinkCheckout> {
  return unwrap(client.POST("/v1/billing/child-payment-links/{token}/subscription", { params: { path: { token }, header: idem() } }));
}

/** Razorpay Checkout for the link's subscription, then `/verify`; null when the parent closes it. */
export async function payWithRazorpay(client: ApiClient, token: string, co: PayLinkCheckout, opts: { name: string; description: string; color: string }): Promise<PayLink | null> {
  const Razorpay = await loadCheckout();
  const handled = await new Promise<RazorpayHandlerResponse | null>((resolve) => {
    new Razorpay({
      key: co.key_id,
      subscription_id: co.subscription_id,
      name: opts.name,
      description: opts.description,
      theme: { color: opts.color },
      handler: (resp: RazorpayHandlerResponse) => resolve(resp),
      modal: { ondismiss: () => resolve(null) },
    }).open();
  });
  if (!handled) return null;
  return unwrap(client.POST("/v1/billing/child-payment-links/{token}/verify", { params: { path: { token }, header: idem() }, body: handled }));
}

/**
 * Local FakeRazorpay only (`rzp_test_fake`): the API plays Razorpay's activation webhook for this
 * link's subscription (`POST /v1/dev/billing/approve`, local and test only, not in OpenAPI). The
 * parent is not signed in: the link token is the credential, so no bearer token is sent.
 */
export async function devApprovePayLink(fetch: Fetch, baseUrl: string, token: string, subscriptionId: string): Promise<void> {
  await fetch(`${baseUrl}/v1/dev/billing/approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription_id: subscriptionId, link_token: token }),
  });
}

export type W4Key = keyof (typeof w4)["en"];
/** Strings waiting for the catalogue (src/i18n-pending/w4.json), with `{name}` values filled. */
export const w4Text = (locale: Locale, key: W4Key, values: Record<string, string> = {}) =>
  pendingString(locale, w4[locale][key], values);
