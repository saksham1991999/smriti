import { expect, test } from "@playwright/test";
import { expectAccessible } from "./journey";
import { seedStudent, serverEvents, shoot, type Locale } from "./phase2";

for (const locale of ["en", "hi"] as Locale[]) {
  test(`placement can be saved and redone (${locale})`, async ({ page }) => {
    await seedStudent(page, locale);
    await page.goto("/learn/subject/fx");
    await page.getByTestId("subject-find-level").click();
    await expect(page.getByTestId("check-intro")).toBeVisible();
    await expectAccessible(page, "HOME-08");
    await shoot(page, locale, "HOME-08");
    await page.getByTestId("check-start").click();
    await page.getByTestId("numeric-input").fill("7");
    await page.getByTestId("confidence-row").getByRole("radio").first().click();
    await page.getByTestId("lesson-check").click();
    await page.getByTestId("lesson-continue").click();
    await expect(page.getByTestId("check-result")).toBeVisible();
    await expect(page.getByTestId("check-use")).toBeVisible();
    await expectAccessible(page, "LES-13 placement");
    await shoot(page, locale, "LES-13-placement");
    await expect.poll(async () => (await serverEvents(page, "placement_checked")).length).toBe(1);
    const answers = await serverEvents(page, "answer_submitted");
    expect(answers.at(-1)?.payload).toMatchObject({ context: "check", response: 7 });
    await page.getByTestId("check-use").click();
    await expect(page).toHaveURL(/\/learn$/);
    await page.goto("/learn/subject/fx");
    await page.getByTestId("subject-find-level").click();
    await page.getByTestId("check-start").click();
    await page.getByTestId("lesson-dont-know").click();
    await page.getByTestId("lesson-continue").click();
    await expect(page.getByTestId("check-result")).toBeVisible();
    await expect(page.getByTestId("check-use")).toHaveCount(0);
    await expect.poll(async () => (await serverEvents(page, "placement_checked")).length).toBe(2);
    await page.getByTestId("check-keep").click();
    await page.goto("/learn/chapter/fx.chapter-a");
    await page.reload();
    await expect(page.getByTestId("topic-fx.chapter-a.topic-a")).not.toContainText(locale === "en" ? "Learned" : "सीख लिया");
  });
}

test("placement lets the learner choose another subject with questions", async ({ page }) => {
  await page.route("**/c/manifests/fx-exam-2027.en.json", async (route) => {
    const response = await route.fetch();
    const manifest = await response.json();
    const second = JSON.parse(JSON.stringify(manifest.subjects[0]).replaceAll("fx.", "fx2."));
    second.id = "fx2";
    second.name = "Second fixture subject";
    manifest.subjects.push(second, { ...second, id: "empty", name: "Empty subject", chapters: [] });
    for (const [id, topic] of Object.entries(manifest.topics)) {
      manifest.topics[id.replaceAll("fx.", "fx2.")] = JSON.parse(JSON.stringify(topic).replaceAll("fx.", "fx2."));
    }
    await route.fulfill({ response, json: manifest });
  });
  await page.route("**/c/bundles/fx2.*", async (route) => {
    const response = await route.fetch({ url: route.request().url().replaceAll("fx2.", "fx.") });
    const bundle = JSON.parse((await response.text()).replaceAll("fx.", "fx2."));
    bundle.topic.subject = "fx2";
    await route.fulfill({ response, json: bundle });
  });
  await seedStudent(page, "en");
  await page.goto("/learn/subject/fx");
  await page.getByTestId("subject-find-level").click();
  const choices = page.getByTestId("placement-subjects");
  await expect(choices.getByRole("radio", { name: "Second fixture subject" })).toBeVisible();
  await expect(choices.getByRole("radio", { name: "Empty subject" })).toHaveCount(0);
  await expectAccessible(page, "HOME-08 with subject choices");
  await shoot(page, "en", "HOME-08-subjects");
  await choices.getByRole("radio", { name: "Second fixture subject" }).click();
  await expect(page).toHaveURL(/\/check\/placement\/fx2$/);
  await expect(page.getByTestId("placement-subjects").getByRole("radio", { name: "Second fixture subject" })).toBeChecked();
  await page.getByTestId("check-start").click();
  await page.getByTestId("numeric-input").fill("7");
  await page.getByTestId("confidence-row").getByRole("radio").first().click();
  await page.getByTestId("lesson-check").click();
  await page.getByTestId("lesson-continue").click();
  await expect(page.getByTestId("check-result")).toBeVisible();
  await expect.poll(async () => (await serverEvents(page, "placement_checked")).at(-1)?.payload.subject_id).toBe("fx2");
});

test("a chapter test can be stopped without marking topics", async ({ page }) => {
  await seedStudent(page, "en");
  await page.goto("/learn/chapter/fx.chapter-a");
  await page.getByTestId("chapter-test-out").click();
  await page.getByTestId("check-start").click();
  await page.getByTestId("lesson-dont-know").click();
  await page.getByTestId("lesson-close").click();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page).toHaveURL(/\/learn\/chapter\//);
  await expect.poll(async () => (await serverEvents(page, "answer_submitted")).length).toBeGreaterThan(0);
  expect(await serverEvents(page, "topic_tested_out")).toHaveLength(0);
});

test("a passed topic can be undone after a chapter test", async ({ page }) => {
  await seedStudent(page, "en");
  await page.goto("/learn/chapter/fx.chapter-a");
  await page.getByTestId("chapter-test-out").click();
  await page.getByTestId("check-start").click();
  for (const answer of ["c", "2.5", "a", "7", "b"]) {
    if (answer === "2.5" || answer === "7") await page.getByTestId("numeric-input").fill(answer);
    else await page.getByTestId(`option-${answer}`).click();
    await page.getByTestId("confidence-row").getByRole("radio").first().click();
    await page.getByTestId("lesson-check").click();
    await page.getByTestId("lesson-continue").click();
  }
  for (let i = 0; i < 25; i++) {
    await page.getByTestId("lesson-dont-know").or(page.getByTestId("check-result")).first().waitFor({ state: "visible" });
    if (await page.getByTestId("check-result").isVisible()) break;
    await page.getByTestId("lesson-dont-know").click();
    await page.getByTestId("lesson-continue").click();
  }
  await expect(page.getByTestId("check-result")).toBeVisible();
  await expect(page.getByTestId("check-undo")).toBeVisible();
  await expectAccessible(page, "LES-13 test out");
  await shoot(page, "en", "LES-13-test-out");
  await expect.poll(async () => (await serverEvents(page, "topic_tested_out")).length).toBe(1);
  await page.getByTestId("check-undo").click();
  await page.getByTestId("check-undo-dialog").getByRole("button", { name: "Undo this", exact: true }).click();
  await expect.poll(async () => (await serverEvents(page, "topic_test_out_undone")).length).toBe(1);
  await page.getByTestId("check-continue").click();
  await expect(page.getByTestId("topic-fx.chapter-a.topic-a")).not.toContainText("Learned");
});

test("the Home offer is optional and an offline check syncs later", async ({ page, context }) => {
  await seedStudent(page, "en");
  await page.evaluate(() => {
    const onboarding = JSON.parse(localStorage.getItem("smriti.onboarding.v1") ?? "{}");
    localStorage.setItem("smriti.onboarding.v1", JSON.stringify({ ...onboarding, level: "basics" }));
  });
  await page.reload();
  await expect(page.getByTestId("find-level-card")).toBeVisible();
  await page.getByTestId("find-level-dismiss").click();
  await expect(page.getByTestId("find-level-card")).toHaveCount(0);
  await page.goto("/learn/subject/fx");
  await page.getByTestId("subject-find-level").click();
  await expect(page.getByTestId("check-intro")).toBeVisible();
  await context.setOffline(true);
  try {
    await page.getByTestId("check-start").click();
    await page.getByTestId("numeric-input").fill("7");
    await page.getByTestId("confidence-row").getByRole("radio").first().click();
    await page.getByTestId("lesson-check").click();
    await page.getByTestId("lesson-continue").click();
    await expect(page.getByTestId("check-result")).toBeVisible();
    expect(await serverEvents(page, "placement_checked")).toHaveLength(0);
  } finally { await context.setOffline(false); }
  await expect.poll(async () => (await serverEvents(page, "placement_checked")).length).toBe(1);
});

test("a single topic can be checked and chapter reset requires confirmation", async ({ page }) => {
  await seedStudent(page, "en");
  await page.goto("/learn/topic/fx.chapter-a.topic-a");
  await page.getByTestId("topic-test-out").click();
  await page.getByTestId("check-start").click();
  for (const answer of ["c", "2.5", "a", "7", "b"]) {
    if (answer === "2.5" || answer === "7") await page.getByTestId("numeric-input").fill(answer);
    else await page.getByTestId(`option-${answer}`).click();
    await page.getByTestId("confidence-row").getByRole("radio").first().click();
    await page.getByTestId("lesson-check").click();
    await page.getByTestId("lesson-continue").click();
  }
  await expect(page.getByTestId("check-result")).toContainText("Fixture topic A");
  await expect(page.getByTestId("check-result")).not.toContainText("Fixture topic B");
  await expect.poll(async () => (await serverEvents(page, "topic_tested_out")).length).toBe(1);
  await page.getByTestId("check-continue").click();
  await expect(page.getByTestId("topic-fx.chapter-a.topic-a")).toContainText("Learned");
  await page.getByTestId("chapter-reset").click();
  await page.getByTestId("chapter-reset-dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("topic-fx.chapter-a.topic-a")).toContainText("Learned");
  await page.getByTestId("chapter-reset").click();
  await page.getByTestId("chapter-reset-dialog").getByRole("button", { name: "Reset", exact: true }).click();
  await expect.poll(async () => (await serverEvents(page, "chapter_reset")).length).toBe(1);
  await expect(page.getByTestId("topic-fx.chapter-a.topic-a")).not.toContainText("Learned");
  await page.reload();
  await expect(page.getByTestId("topic-fx.chapter-a.topic-a")).not.toContainText("Learned");
});
