"use server";

import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { editorialUsername } from "@/lib/editorial-password";
import { adminHostEnabled, authenticateEditor, destroyEditorialSession } from "@/modules/editorial-auth";

export async function signInEditor(_previous: { error?: string }, form: FormData): Promise<{ error?: string }> {
  if (!await adminHostEnabled()) notFound();
  const username = editorialUsername.safeParse(form.get("username"));
  const password = z.string().min(1).max(128).safeParse(form.get("password"));
  const invalid = { error: "The username or password is incorrect." };
  if (!username.success || !password.success) return invalid;
  const result = await authenticateEditor(username.data, password.data);
  if (result === "limited") return { error: "Too many sign-in attempts. Try again in one minute." };
  if (result !== "signed-in") return invalid;
  redirect("/admin");
}

export async function signOutEditor() {
  if (!await adminHostEnabled()) notFound();
  await destroyEditorialSession();
  redirect("/admin-login");
}
