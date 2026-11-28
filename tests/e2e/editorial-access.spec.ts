import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { textPdfFixture } from "./detailed-fixture";

async function signIn(page: Page, username: string, password: string) {
  await page.goto("/admin-login");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test.use({ storageState: { cookies: [], origins: [] } });

test("the sole owner grants editorial access and revocation signs the admin out", async ({ page, browser, baseURL }) => {
  const ownerPasswordFile = process.env.EDITORIAL_OWNER_TEST_PASSWORD_FILE;
  test.skip(!ownerPasswordFile || process.env.EDITORIAL_TEST_DATABASE !== "1", "Use an isolated database and seeded owner.");
  const owner = process.env.EDITORIAL_OWNER_TEST_USERNAME ?? "test-owner";
  const username = `friend-${randomBytes(5).toString("hex")}`;
  const password = randomBytes(24).toString("hex");
  const friend = await browser.newPage({ baseURL });
  try {
    await page.goto("/admin/imports/publications");
    await expect(page).toHaveURL(/\/admin-login$/);
    await expect(page.getByRole("heading", { name: "Editorial sign in" })).toBeVisible();
    await signIn(page, owner, readFileSync(ownerPasswordFile!, "utf8").trim());
    await expect(page).toHaveURL(/\/admin$/);
    await page.getByRole("link", { name: "Manage access" }).click();
    const accounts = page.getByRole("table", { name: "Editorial accounts" });
    await expect(accounts.getByRole("row").filter({ hasText: "Permanent owner" })).toHaveCount(1);
    await page.getByLabel("New admin username").fill(username);
    await page.getByLabel("New admin password").fill(password);
    await page.getByRole("button", { name: "Grant access" }).click();
    const granted = accounts.getByRole("row").filter({ hasText: username });
    await expect(granted).toContainText("Admin");

    await signIn(friend, username, password);
    await expect(friend).toHaveURL(/\/admin$/);
    await expect(friend.getByRole("link", { name: "Manage access" })).toHaveCount(0);
    await friend.goto("/admin/access");
    await expect(friend.getByRole("heading", { name: "Manage access" })).toHaveCount(0);
    await expect(friend.getByRole("table", { name: "Editorial accounts" })).toHaveCount(0);

    await friend.goto("/admin/imports/new");
    const title = `Admin upload ${username}`;
    await friend.getByLabel("Paper title").fill(title);
    await friend.getByLabel("Subject").fill("General");
    await friend.getByLabel("Questions PDF", { exact: true }).setInputFiles(
      textPdfFixture(["1. Which number is even?", "(a) One", "(b) Two"], "questions.pdf"));
    await friend.getByLabel("Answers PDF", { exact: true }).setInputFiles(textPdfFixture(["Answer Key", "1. B"]));
    await friend.getByRole("button", { name: "Upload and process" }).click();
    await expect(friend.getByText(/1 extracted/)).toBeVisible({ timeout: 35_000 });
    const importUrl = friend.url();
    const importId = new URL(importUrl).pathname.split("/").at(-1);
    expect((await friend.request.get(`/api/v1/source/${importId}/paper.pdf`)).status()).toBe(200);
    const anonymous = await browser.newContext({ baseURL });
    try {
      expect((await anonymous.request.get(`/api/v1/source/${importId}/paper.pdf`)).status()).toBe(404);
      expect((await anonymous.request.get(`/api/v1/admin/imports/${importId}/export?format=json`)).status()).toBe(404);
      expect((await anonymous.request.get("/questions")).status()).toBe(200);
    } finally { await anonymous.close(); }

    await friend.getByRole("link", { name: "Edit", exact: true }).click();
    await friend.getByRole("checkbox", { name: /verified this draft/ }).check();
    await friend.getByRole("button", { name: "Save draft" }).click();
    await expect(friend.getByText("Draft saved.")).toBeVisible();
    await friend.getByRole("link", { name: "Publish", exact: true }).click();
    await friend.getByRole("button", { name: "Publish 1 question", exact: true }).click();
    await expect(friend.getByText("1 question published to the student bank.")).toBeVisible();
    await friend.getByRole("button", { name: "Unpublish paper" }).click();
    await friend.getByRole("alertdialog").getByRole("button", { name: "Unpublish paper" }).click();
    await expect(friend.getByText("Paper unpublished. The editable draft is available.")).toBeVisible();

    await granted.getByRole("button", { name: "Revoke access" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Revoke access" }).click();
    await expect(granted).toHaveCount(0);
    await friend.goto(importUrl);
    await expect(friend).toHaveURL(/\/admin-login$/);
    expect((await friend.request.get(`/api/v1/source/${importId}/paper.pdf`)).status()).toBe(404);
    await signIn(friend, username, password);
    await expect(friend.getByText("The username or password is incorrect.")).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/admin-login$/);
  } finally { await friend.close(); }
});
