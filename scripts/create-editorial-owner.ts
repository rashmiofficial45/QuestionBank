import { readFileSync } from "node:fs";
import { loadEnvConfig } from "@next/env";
import { editorialPassword, editorialUsername, hashEditorialPassword } from "../src/lib/editorial-password";

async function main() {
  if (process.stdin.isTTY) throw new Error("Pass the owner password through standard input.");
  const username = editorialUsername.safeParse(process.argv[2] ?? "owner");
  const password = editorialPassword.safeParse(readFileSync(0, "utf8").replace(/\r?\n$/, ""));
  if (!username.success || !password.success) throw new Error("Provide a valid username and a 16–128 character password.");

  loadEnvConfig(process.cwd());
  const { db, pool } = await import("../src/database");
  const { editorialAccounts } = await import("../src/database/schema");
  try {
    const [account] = await db.insert(editorialAccounts).values({
      username: username.data, passwordHash: await hashEditorialPassword(password.data), role: "owner",
    }).onConflictDoNothing().returning({ username: editorialAccounts.username });
    if (!account) throw new Error("The owner already exists or this username is in use.");
    console.log(`Created editorial owner ${account.username}.`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error && !("query" in error) ? error.message : "Could not save the owner account.");
  process.exitCode = 1;
});
