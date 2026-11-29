"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/database";
import { editorialAccounts } from "@/database/schema";
import { editorialPassword, editorialUsername, hashEditorialPassword } from "@/lib/editorial-password";
import { requireOwner } from "@/modules/editorial-auth";

type AccessResult = { error?: string; success?: string };

export async function grantAdminAccess(_previous: AccessResult, form: FormData): Promise<AccessResult> {
  await requireOwner();
  const username = editorialUsername.safeParse(form.get("username"));
  const password = editorialPassword.safeParse(form.get("password"));
  if (!username.success) return { error: "Use 3–40 letters, digits, dots, underscores, or hyphens for the username." };
  if (!password.success) return { error: "Use a password between 16 and 128 characters." };
  const [account] = await db.insert(editorialAccounts).values({
    username: username.data, passwordHash: await hashEditorialPassword(password.data), role: "admin",
  }).onConflictDoNothing({ target: editorialAccounts.username }).returning({ id: editorialAccounts.id });
  if (!account) return { error: "That username is already in use." };
  revalidatePath("/admin/access");
  return { success: "Admin access granted." };
}

export async function revokeAdminAccess(id: string) {
  await requireOwner();
  if (!z.uuid().safeParse(id).success) return false;
  const [removed] = await db.delete(editorialAccounts).where(and(eq(editorialAccounts.id, id), eq(editorialAccounts.role, "admin")))
    .returning({ id: editorialAccounts.id });
  revalidatePath("/admin/access");
  return Boolean(removed);
}
