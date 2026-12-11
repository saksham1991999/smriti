import { expect, test } from "@playwright/test";
import { expectAccessible } from "./journey";
import { seedStudent, type Locale } from "./phase2";

for (const locale of ["en", "hi"] as Locale[]) {
  test(`a teen can extend quiet hours (${locale})`, async ({ page }) => {
    await seedStudent(page, locale, { birthYear: 2010 });
    await page.goto("/me/notifications");
    await expect(page.getByTestId("set-03")).toBeVisible();
    await page.getByTestId("notify-quiet").click();
    await expectAccessible(page, "SET-05");
    await page.getByTestId("quiet-start").fill("22:00");
    await expect(page.getByTestId("quiet-save")).toBeDisabled();
    await page.getByTestId("quiet-start").fill("20:00");
    await page.getByTestId("quiet-end").fill("20:00");
    await expect(page.getByTestId("quiet-save")).toBeDisabled();
    await page.getByTestId("quiet-end").fill("08:00");
    await expect(page.getByTestId("quiet-save")).toBeEnabled();
    await page.getByTestId("quiet-save").click();
    await expect(page.getByTestId("set-05")).toBeHidden();
    await expect(page.getByTestId("notify-quiet")).toContainText("20:00");
    await expect(page.getByTestId("notify-quiet")).toContainText("08:00");
    await page.reload();
    await expect(page.getByTestId("notify-quiet")).toContainText("20:00");
    await expect(page.getByTestId("notify-quiet")).toContainText("08:00");
  });
}
