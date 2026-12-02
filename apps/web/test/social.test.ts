import { describe, expect, it } from "vitest";
import { claimOutcome, isOpen, linkBody, linkCodes, linkErrorKey, targetValid } from "../src/lib/linkTeen";
import { crestFor, endsIn, localGate, pendingText, personName, socialAllowed } from "../src/lib/social";
import { qrPath } from "../src/screens/social/qr";

const t = ((k: string, v?: Record<string, unknown>) => `${k}${v ? JSON.stringify(v) : ""}`) as never;

describe("link a teen (SET-18)", () => {
  it("checks the email or code the way the API does", () => {
    expect(targetValid("email", "teen@example.test")).toBe(true);
    expect(targetValid("email", "teen@example")).toBe(false);
    expect(targetValid("code", "abc12345")).toBe(true);
    expect(targetValid("code", "ab")).toBe(false);
    expect(targetValid("code", "abc-123")).toBe(false);
    expect(targetValid("open", "")).toBe(true);
  });

  it("sends at most one target, and no duplicate scopes", () => {
    expect(linkBody("email", " teen@example.test ", ["social", "social"])).toEqual({ scopes: ["social"], teen_email: "teen@example.test" });
    expect(linkBody("code", "abc123", ["voice"])).toEqual({ scopes: ["voice"], teen_code: "abc123" });
    expect(linkBody("open", "ignored", ["social"])).toEqual({ scopes: ["social"] });
  });

  it("treats a lapsed pending request as closed", () => {
    expect(isOpen({ status: "pending", expires_at: "2026-11-02T00:00:00Z" }, Date.parse("2026-11-01T00:00:00Z"))).toBe(true);
    expect(isOpen({ status: "pending", expires_at: "2026-10-31T00:00:00Z" }, Date.parse("2026-11-01T00:00:00Z"))).toBe(false);
    expect(isOpen({ status: "cancelled", expires_at: "2026-11-02T00:00:00Z" }, Date.parse("2026-11-01T00:00:00Z"))).toBe(false);
  });

  it("keeps a grown-up's codes across tabs and days, by their user id, until sign-out", () => {
    localStorage.clear();
    linkCodes.keep("g1", "r1", "ABCD1234", "https://x/guardian/link/ABCD1234");
    linkCodes.keep("g2", "r2", "WXYZ9876", "https://x/guardian/link/WXYZ9876");
    // A new tab reads the same storage.
    expect(JSON.parse(localStorage.getItem("smriti.parent.link-codes") ?? "{}").g1.r1.code).toBe("ABCD1234");
    expect(linkCodes.get("g1")).toEqual({ r1: { code: "ABCD1234", link: "https://x/guardian/link/ABCD1234" } });
    expect(linkCodes.get("g2").r1).toBeUndefined();
    linkCodes.forget("g1");
    expect(linkCodes.get("g1")).toEqual({});
    expect(linkCodes.get("g2").r2?.code).toBe("WXYZ9876");
    linkCodes.forget();
    expect(localStorage.getItem("smriti.parent.link-codes")).toBeNull();
  });

  it("tells the one who opened a link what it means (AUTH-27)", () => {
    expect(claimOutcome("consent_not_needed")).toBe("guardian");
    expect(claimOutcome("teen_only")).toBe("teen_only");
    expect(claimOutcome("link_request_expired")).toBe("expired");
    expect(claimOutcome("not_found")).toBe("expired");
    expect(claimOutcome("http_500")).toBe("failed");
  });

  it("maps every error code the API returns", () => {
    expect(linkErrorKey("rate_limited")).toBe("rate_limited");
    expect(linkErrorKey("guardian_is_minor")).toBe("is_minor");
    expect(linkErrorKey("one_target")).toBe("bad_target");
    expect(linkErrorKey("not_found")).toBe("gone");
    expect(linkErrorKey("login_required")).toBe("sign_in");
    expect(linkErrorKey("http_500")).toBe("failed");
    expect(linkErrorKey(null)).toBe("failed");
  });
});

describe("the social gate (B4)", () => {
  it("decides a guest locally, so no social call is made", () => {
    expect(localGate(true)?.state).toBe("guest");
    expect(localGate(false)).toBeNull();
  });

  it("lets social data load only when the gate passed", () => {
    expect(socialAllowed(undefined)).toBe(false);
    expect(socialAllowed(null)).toBe(false);
    for (const state of ["guest", "age_unknown", "little_learner", "u13_no_scope", "minor_no_consent", "consent_pending", "consent_revoked", "parent_off"] as const)
      expect(socialAllowed({ state, features: [], first_visit: false })).toBe(false);
    expect(socialAllowed({ state: "ok", features: ["friends"], first_visit: false })).toBe(true);
  });
});

describe("people and leagues", () => {
  it("shows exactly the name the server chose, never a hidden one", () => {
    expect(personName({ name: { kind: "nickname", text: "Sunny Sprout 27" } }, t)).toBe("Sunny Sprout 27");
    expect(personName({ name: { kind: "hidden", text: "Real Name" } }, t)).toBe("tutor_social:SOC-08.hidden_row_blocked");
    expect(personName({ name: { kind: "deleted", text: null } }, t)).toBe("tutor_social:SOC-07.deleted_account");
  });

  it("picks the crest by tier and clamps it", () => {
    expect(crestFor(1)).toBe("league-01-seed");
    expect(crestFor(10)).toBe("league-10-banyan");
    expect(crestFor(42)).toBe("league-10-banyan");
  });

  it("counts down in days and hours, then minutes", () => {
    const now = Date.parse("2026-11-01T00:00:00Z");
    expect(endsIn("2026-11-03T05:30:00Z", now, t, "en")).toBe('tutor_social:SOC-01.ends_in{"time":"2 days 5 hours"}');
    expect(endsIn("2026-11-01T17:10:00Z", now, t, "en")).toBe('tutor_social:SOC-01.ends_in{"time":"17 hours"}');
    // Hindi uses Hindi units, never "17h" or "0d".
    const hi = JSON.parse(endsIn("2026-11-01T17:10:00Z", now, t, "hi").replace("tutor_social:SOC-01.ends_in", "")) as { time: string };
    expect(hi.time).not.toMatch(/[a-z]/);
    expect(endsIn("2026-11-01T00:40:00Z", now, t, "en")).toBe('tutor_social:SOC-08.ends_soon{"m":40}');
  });

  it("fills pending strings in both languages", () => {
    expect(pendingText("en", "SET-18.sent_on", { date: "1 Nov" })).toBe("Sent 1 Nov");
    expect(pendingText("hi", "SET-18.sent_on", { date: "1 नव॰" })).toBe("1 नव॰ को भेजी");
  });
});

describe("invite QR", () => {
  it("draws the modules inside a 4-module quiet zone", () => {
    const { size, d } = qrPath("https://smriti.example/invite/abc12345");
    expect(size).toBeGreaterThanOrEqual(21 + 8);
    expect((size - 8 - 21) % 4).toBe(0);
    // The top-left finder pattern starts at the corner of the quiet zone.
    expect(d.startsWith("M4 4h1v1h-1z")).toBe(true);
    expect(d).not.toContain("M3 ");
  });
});
