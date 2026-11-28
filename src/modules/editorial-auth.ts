import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/database";
import { editorialAccounts, editorialLoginLimit, editorialSessions } from "@/database/schema";
import { verifyEditorialPassword } from "@/lib/editorial-password";

const secure = process.env.NODE_ENV === "production";
const cookieName = secure ? "__Host-study_atlas_editor" : "study_atlas_editor";
const sessionSeconds = 12 * 60 * 60;
const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

export async function adminHostEnabled() {
  if (process.env.ENABLE_PRIVATE_ADMIN !== "1") return false;
  return /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test((await headers()).get("host") ?? "");
}

async function sessionToken() {
  const token = (await cookies()).get(cookieName)?.value;
  return token && /^[a-f0-9]{64}$/.test(token) ? token : null;
}

export const editorialAccount = cache(async () => {
  if (!await adminHostEnabled()) return null;
  const token = await sessionToken();
  if (!token) return null;
  const [account] = await db.select({ id: editorialAccounts.id, username: editorialAccounts.username, role: editorialAccounts.role })
    .from(editorialSessions).innerJoin(editorialAccounts, eq(editorialSessions.accountId, editorialAccounts.id))
    .where(and(eq(editorialSessions.tokenHash, tokenHash(token)), gt(editorialSessions.expiresAt, sql`now()`)));
  return account ?? null;
});

export async function adminEnabled() {
  return Boolean(await editorialAccount());
}

export async function requireAdmin() {
  if (!await adminHostEnabled()) notFound();
  const account = await editorialAccount();
  if (!account) redirect("/admin-login");
  return account;
}

export async function requireOwner() {
  const account = await requireAdmin();
  if (account.role !== "owner") notFound();
  return account;
}

export async function authenticateEditor(username: string, password: string) {
  // A shared database budget caps concurrent password hashing even for unknown usernames.
  const expired = sql`${editorialLoginLimit.startedAt} <= now() - interval '1 minute'`;
  const [slot] = await db.insert(editorialLoginLimit).values({ id: 1, attempted: 1, startedAt: sql`now()` })
    .onConflictDoUpdate({
      target: editorialLoginLimit.id,
      set: { attempted: sql`case when ${expired} then 1 else ${editorialLoginLimit.attempted} + 1 end`,
        startedAt: sql`case when ${expired} then now() else ${editorialLoginLimit.startedAt} end` },
      setWhere: sql`${expired} or ${editorialLoginLimit.attempted} < 12`,
    }).returning({ id: editorialLoginLimit.id });
  if (!slot) return "limited";

  const [account] = await db.select({ id: editorialAccounts.id, hash: editorialAccounts.passwordHash }).from(editorialAccounts)
    .where(eq(editorialAccounts.username, username));
  const valid = await verifyEditorialPassword(password, account?.hash);
  if (!valid || !account) return "invalid";

  const previous = await sessionToken();
  const token = randomBytes(32).toString("hex");
  const created = await db.transaction(async (tx) => {
    const [current] = await tx.select({ id: editorialAccounts.id }).from(editorialAccounts)
      .where(and(eq(editorialAccounts.id, account.id), eq(editorialAccounts.passwordHash, account.hash))).for("key share");
    if (!current) return false;
    await tx.delete(editorialSessions).where(lt(editorialSessions.expiresAt, sql`now()`));
    if (previous) await tx.delete(editorialSessions).where(eq(editorialSessions.tokenHash, tokenHash(previous)));
    await tx.insert(editorialSessions).values({
      tokenHash: tokenHash(token), accountId: account.id, expiresAt: new Date(Date.now() + sessionSeconds * 1000),
    });
    return true;
  });
  if (!created) return "invalid";
  (await cookies()).set(cookieName, token, { httpOnly: true, secure, sameSite: "strict", maxAge: sessionSeconds, path: "/" });
  return "signed-in";
}

export async function destroyEditorialSession() {
  const token = await sessionToken();
  if (token) await db.delete(editorialSessions).where(eq(editorialSessions.tokenHash, tokenHash(token)));
  (await cookies()).set(cookieName, "", { httpOnly: true, secure, sameSite: "strict", maxAge: 0, path: "/" });
}
