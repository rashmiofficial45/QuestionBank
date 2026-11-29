import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

test("confirms test submission, shows the result toast once, and confirms progress reset", async ({ page }) => {
  test.skip(process.env.EDITORIAL_TEST_DATABASE !== "1", "Use an isolated database with published questions.");
  await page.goto("/practice");
  await page.getByRole("button", { name: "Start test" }).click();
  await expect(page.getByRole("heading", { name: "Practice test" })).toBeVisible();

  await page.getByRole("button", { name: "Submit test", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("unanswered");
  await dialog.getByRole("button", { name: "Keep working" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Submit test", exact: true }).click();
  await dialog.getByRole("button", { name: "Submit test", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Test ended" })).toBeVisible();
  await expect(page.locator("[data-sonner-toast]").getByText("Test submitted", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/practice\/[\da-f-]{36}$/);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Test ended" })).toBeVisible();
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);

  await page.goto("/progress");
  await page.getByRole("button", { name: "Reset progress", exact: true }).click();
  await expect(dialog).toHaveAccessibleName("Reset study progress?");
  await dialog.getByRole("button", { name: "Reset progress", exact: true }).click();
  await expect(page.locator("[data-sonner-toast]").getByText("Study progress reset.", { exact: true })).toBeVisible();
});

test("shows the submission toast on timer expiry without prompting", async ({ page }) => {
  test.skip(process.env.EDITORIAL_TEST_DATABASE !== "1", "Use an isolated database with published questions.");
  await page.clock.install();
  await page.goto("/practice");
  await page.getByLabel("Duration (minutes)").fill("1");
  await page.getByRole("button", { name: "Start test" }).click();
  await expect(page.getByLabel("Time remaining")).toBeVisible();
  await page.clock.fastForward(65_000);
  await expect(page.getByRole("heading", { name: "Test ended" })).toBeVisible();
  await expect(page.locator("[data-sonner-toast]").getByText("Test submitted", { exact: true })).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("reports bookmark changes and a saved study note", async ({ page }) => {
  test.skip(process.env.EDITORIAL_TEST_DATABASE !== "1", "Use an isolated database with published questions.");
  await page.goto("/questions");
  const question = page.getByRole("article").first();
  const toast = page.locator("[data-sonner-toast]");
  await question.getByRole("button", { name: /^Bookmark question / }).click();
  await expect(toast.getByText("Bookmark added.", { exact: true })).toBeVisible();
  await question.getByRole("button", { name: /^Remove bookmark for question / }).click();
  await expect(toast.getByText("Bookmark removed.", { exact: true })).toBeVisible();

  await question.getByRole("link", { name: /^Question \d+$/ }).click();
  await page.getByText("Study note", { exact: true }).click();
  await page.getByRole("textbox", { name: "Study note" }).fill("Review this approach later.");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(toast.getByText("Study note saved", { exact: true })).toBeVisible();
});
