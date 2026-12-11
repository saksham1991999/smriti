/**
 * SET-18 "Link a teen" (the grown-up's side of AUTH-27) against the fake API: Parent mode's gate,
 * a request by the teen's email, the link and code to hand over, the pending row, and withdrawing
 * it. Then an open request (a code the teen opens) is shown too.
 */
import { expect, test } from "@playwright/test";
import { devGoogle, expectAccessible } from "./journey";
import { seedStudent, shoot, type Locale } from "./phase2";

for (const locale of ["en", "hi"] as Locale[]) {
  test(`parent links a teen: request, pending, cancel (${locale})`, async ({ page }) => {
    await seedStudent(page, locale);
    await page.goto("/parent");
    await expect(page.getByTestId("set-13")).toBeVisible();
    await page.getByTestId("parent-stay").click();
    await devGoogle(page, `parent-link-${locale}-${Date.now()}@example.test`, "E2E Parent");
    // A kept sign-in offers a parent PIN (SET-13); not this test's subject.
    await page.getByTestId("set-13-skip-pin").click();
    await expect(page.getByTestId("set-14-empty")).toBeVisible();

    await page.getByTestId("set-14-add-child").click();
    await page.getByTestId("set-18-teen").click();
    await expect(page).toHaveURL(/\/parent\/link$/);
    await expect(page.getByTestId("set-18")).toBeVisible();
    // An email that isn't one can't be sent.
    await page.getByTestId("set-18-value-input").fill("not-an-email");
    await expect(page.getByTestId("set-18-send")).toBeDisabled();
    await page.getByTestId("set-18-value-input").fill("teen@example.test");
    await expect(page.getByTestId("set-18-send")).toBeEnabled();
    await expectAccessible(page, "SET-18");
    // At 360 px the new link and QR come into view and take focus (V3).
    await page.setViewportSize({ width: 360, height: 740 });
    await page.getByTestId("set-18-send").click();
    await expect(page.getByTestId("set-18-created-title")).toBeInViewport();
    await expect(page.getByTestId("set-18-created-title")).toBeFocused();
    await page.setViewportSize({ width: 1280, height: 720 });

    await expect(page.getByTestId("set-18-created")).toBeVisible();
    await expect(page.getByTestId("set-18-link")).toContainText("/link/");
    await expect(page.getByTestId("set-18-qr").getByRole("img")).toBeVisible();
    const row = page.locator("[data-testid^=set-18-request-]").first();
    await expect(row).toHaveAttribute("data-status", "pending");
    await expect(row.locator("[data-testid^=set-18-code-]")).toBeVisible();
    await expectAccessible(page, "SET-18 pending");
    await shoot(page, locale, "SET-18");

    await row.locator("[data-testid^=set-18-cancel-]").click();
    await expect(row).toHaveAttribute("data-status", "cancelled");
    await expect(row.locator("[data-testid^=set-18-cancel-]")).toHaveCount(0);

    // An open request: no email or code, the teen opens the link.
    await page.getByTestId("set-18-target").getByRole("radio").nth(2).click();
    await expect(page.getByTestId("set-18-value")).toHaveCount(0);
    await page.getByTestId("set-18-send").click();
    await expect(page.locator("[data-testid^=set-18-request-]")).toHaveCount(2);
    await expect(page.locator("[data-testid^=set-18-request-]").first()).toHaveAttribute("data-status", "pending");
  });
}
