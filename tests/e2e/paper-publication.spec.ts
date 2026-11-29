import { expect, test, type Page } from "@playwright/test";
import { textPdfFixture } from "./detailed-fixture";

const questions = ["1. Which number is even?", "(a) One", "(b) Two",
  "2. Which number is odd?", "(a) Three", "(b) Four"];

async function upload(page: Page, title: string, answers: string[]) {
  await page.goto("/admin/imports/new");
  await page.getByLabel("Paper title").fill(title);
  await page.getByLabel("Subject").fill("General");
  await page.getByLabel("Questions PDF", { exact: true }).setInputFiles(textPdfFixture(questions, "questions.pdf"));
  await page.getByLabel("Answers PDF", { exact: true }).setInputFiles(textPdfFixture(["Answer Key", ...answers], "answers.pdf"));
  await page.getByRole("button", { name: "Upload and process" }).click();
  await expect(page.getByText(/2 extracted/)).toBeVisible({ timeout: 35_000 });
  return page.url();
}

async function verifyDraft(page: Page, url: string, number: number, answer?: string) {
  await page.goto(`${url}?mode=edit&q=${number}`);
  if (answer) await page.getByRole("combobox", { name: "Correct answer" }).selectOption(answer);
  await page.getByRole("checkbox", { name: /verified this draft/ }).check();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved.")).toBeVisible();
}

test.describe("PDF paper publication", () => {
  test.skip(process.env.EDITORIAL_TEST_DATABASE !== "1", "Use an isolated database and OCR worker.");

  test("requires both files before processing an import", async ({ page }) => {
    await page.goto("/admin/imports/new");
    await page.getByLabel("Paper title").fill("Missing source file");
    await page.getByLabel("Subject").fill("General");
    const paper = page.getByLabel("Questions PDF", { exact: true });
    const answers = page.getByLabel("Answers PDF", { exact: true });
    await paper.setInputFiles(textPdfFixture(questions, "questions.pdf"));
    await page.getByRole("button", { name: "Upload and process" }).click();
    expect(await answers.evaluate((input: HTMLInputElement) => input.validity.valueMissing)).toBe(true);
    await paper.setInputFiles([]);
    await answers.setInputFiles(textPdfFixture(["Answer Key", "1. B", "2. A"], "answers.pdf"));
    await page.getByRole("button", { name: "Upload and process" }).click();
    expect(await paper.evaluate((input: HTMLInputElement) => input.validity.valueMissing)).toBe(true);
    await expect(page).toHaveURL(/\/admin\/imports\/new$/);
  });

  test("blocks the whole paper when one answer is missing from the answers PDF", async ({ page }) => {
    const title = `Incomplete paper ${Date.now()}`;
    const url = await upload(page, title, ["1. B"]);
    await verifyDraft(page, url, 1);
    await verifyDraft(page, url, 2, "a");
    await page.goto(`${url}?mode=publish`);
    await expect(page.getByText(/needs an answer extracted from the answers PDF/)).toBeVisible();
    await expect(page.getByRole("button", { name: /^Publish \d+ questions?$/ })).toBeDisabled();
    await page.goto(`/questions?${new URLSearchParams({ q: title })}`);
    await expect(page.getByText("No questions match these filters.")).toBeVisible();
  });

  test("keeps the numbering mismatch after all draft flags are cleared", async ({ page }) => {
    const url = await upload(page, `Mismatched paper ${Date.now()}`, ["1. B", "2. A", "3. A"]);
    await verifyDraft(page, url, 1);
    await verifyDraft(page, url, 2);
    await page.goto(`${url}?mode=publish`);
    await expect(page.getByRole("alert").filter({ hasText: "Question numbering and the answer key differ" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Publish 0 questions" })).toBeDisabled();
  });

  for (const matchingNumbers of [true, false]) {
    test(`processes different paper codes with ${matchingNumbers ? "matching" : "mismatched"} answer numbers`, async ({ page }) => {
      await page.goto("/admin/imports/new");
      await page.getByLabel("Paper title").fill(`Paper-code warning ${matchingNumbers} ${Date.now()}`);
      await page.getByLabel("Subject").fill("General");
      await page.getByLabel("Questions PDF", { exact: true }).setInputFiles(
        textPdfFixture(["Test - PT - 01", ...questions], "questions.pdf"));
      await page.getByLabel("Answers PDF", { exact: true }).setInputFiles(
        textPdfFixture(["Test - PT", "- 02", "Answer Key", "1. B", "2. A", ...(matchingNumbers ? [] : ["3. A"])], "answers.pdf"));
      await page.getByRole("button", { name: "Upload and process" }).click();
      await expect(page.getByText(/2 extracted/)).toBeVisible({ timeout: 35_000 });
      const warning = page.getByRole("status").filter({ hasText: "The paper codes differ." });
      await expect(warning).toContainText("Question paper: 01. Answers PDF: 02.");
      await expect(warning).toHaveCSS("color", "rgb(154, 52, 18)");
      const importPath = new URL(page.url()).pathname;
      await page.getByRole("link", { name: "History", exact: true }).click();
      await expect(page.getByRole("table", { name: "Editorial activity" })).toContainText("Paper code warning");
      await verifyDraft(page, importPath, 1);
      await verifyDraft(page, importPath, 2);
      await page.getByRole("link", { name: "Publish", exact: true }).click();
      if (matchingNumbers) {
        await page.getByRole("button", { name: "Publish 2 questions" }).click();
        await expect(page.getByText("2 questions published to the student bank.", { exact: true })).toBeVisible();
      } else {
        await expect(page.getByRole("alert").filter({ hasText: "Question numbering and the answer key differ" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Publish 0 questions" })).toBeDisabled();
      }
    });
  }

  test("publishes, unpublishes, republishes and deletes the whole paper draft", async ({ page, browser, baseURL }) => {
    const title = `Complete paper ${Date.now()}`;
    const url = await upload(page, title, ["1. B", "2. A"]);
    await verifyDraft(page, url, 1);
    await page.goto(`${url}?mode=publish`);
    await expect(page.getByRole("button", { name: /^Publish \d+ questions?$/ })).toBeDisabled();
    await verifyDraft(page, url, 2);
    await page.goto(`${url}?mode=publish`);
    await page.getByRole("button", { name: "Publish 2 questions" }).click();
    await expect(page).toHaveURL(/mode=history/);
    await expect(page.locator("[data-sonner-toast]").getByText("Publication complete", { exact: true })).toBeVisible();
    await expect(page.getByText("2 questions published to the student bank.")).toBeVisible();
    await page.goto(url);
    await expect(page.getByText("Published", { exact: true })).toBeVisible();
    await page.goto(`${url}?mode=publish`);
    await expect(page.getByText("All 2 questions are live in the student bank.")).toBeVisible();
    await page.getByRole("link", { name: "Review", exact: true }).click();
    const navigation = page.getByRole("navigation", { name: "Review question navigation" });
    await expect(navigation.getByRole("button", { name: "Previous question" })).toBeDisabled();
    await navigation.getByRole("link", { name: "Next question" }).click();
    await expect(page).toHaveURL(/q=2$/);
    await navigation.getByRole("link", { name: "Previous question" }).click();
    await expect(page).toHaveURL(/q=1$/);
    await page.goto("/admin/imports");
    const importRow = page.getByRole("link").filter({ hasText: title });
    await expect(importRow.getByText("Published", { exact: true })).toBeVisible();
    await expect(importRow).toContainText("2 live");
    const student = await browser.newPage({ baseURL });
    try {
      const list = `/questions?${new URLSearchParams({ source: title })}`;
      await student.goto(list);
      await expect(student.getByRole("article")).toHaveCount(2);
      const first = student.getByRole("article").first();
      const question = await first.getByRole("link", { name: "Question 1" }).getAttribute("href");
      await first.getByRole("button", { name: "B. Two", exact: true }).click();
      await expect(first.getByRole("alert")).toContainText("Correct answer");
      await page.goto("/admin/imports/publications");
      const history = page.getByRole("row").filter({ hasText: title });
      await expect(history).toContainText("Published");
      await history.getByRole("button", { name: "Unpublish paper" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Unpublish paper" }).click();
      await expect(history).toContainText("Unpublished");
      await page.goto("/admin/imports");
      await expect(importRow.getByText("Unpublished", { exact: true })).toBeVisible();
      expect((await student.goto(question!))?.status()).toBe(404);
      await page.goto(`${url}?mode=publish`);
      await page.getByRole("button", { name: "Publish 2 questions" }).click();
      await expect(page.getByText("2 questions published to the student bank.")).toBeVisible();
      expect((await student.goto(question!))?.status()).toBe(200);
      await page.getByRole("button", { name: "Unpublish paper" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Unpublish paper" }).click();
      await expect(page.getByText("Paper unpublished. The editable draft is available.")).toBeVisible();
      await page.getByRole("button", { name: "Delete import" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Delete import" }).click();
      await expect(page).toHaveURL(/\/admin\/imports$/);
      await page.getByRole("link", { name: "Publication history" }).click();
      await expect(page.getByRole("row").filter({ hasText: title })).toContainText("Draft deleted");
      expect((await student.goto(question!))?.status()).toBe(404);
      await student.goto("/progress");
      await expect(student.getByRole("table", { name: "Recent attempts" })).toContainText(title);
    } finally {
      await student.close();
    }
  });
});
