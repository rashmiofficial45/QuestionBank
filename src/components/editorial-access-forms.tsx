"use client";

import { useActionState } from "react";
import { grantAdminAccess, revokeAdminAccess } from "@/app/admin/access/actions";
import { signInEditor } from "@/app/admin-login/actions";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function EditorLoginForm() {
  const [state, action, pending] = useActionState(signInEditor, {});
  return <form action={action} className="grid gap-4">
    <label className="field">Username<Input name="username" autoComplete="username" required maxLength={40} /></label>
    <label className="field">Password<Input name="password" type="password" autoComplete="current-password" required maxLength={128} /></label>
    {state.error && <p className="form-error" role="alert">{state.error}</p>}
    <div><Button disabled={pending} type="submit">{pending ? "Signing in…" : "Sign in"}</Button></div>
  </form>;
}

export function AdminGrantForm() {
  const [state, action, pending] = useActionState(grantAdminAccess, {});
  return <form action={action} className="grid max-w-2xl gap-4">
    <div className="field-grid">
      <label className="field">New admin username<Input name="username" required minLength={3} maxLength={40} autoComplete="off" /></label>
      <label className="field">New admin password<Input name="password" type="password" required minLength={16} maxLength={128} autoComplete="new-password" /></label>
    </div>
    {state.error && <p className="form-error" role="alert">{state.error}</p>}
    {state.success && <p className="notice" role="status">{state.success}</p>}
    <div><Button disabled={pending} type="submit">{pending ? "Granting access…" : "Grant access"}</Button></div>
  </form>;
}

export function AdminRevokeForm({ id, username }: { id: string; username: string }) {
  return <AlertDialog>
    <AlertDialogTrigger asChild><Button type="button" size="sm" variant="outline">Revoke access</Button></AlertDialogTrigger>
    <AlertDialogContent>
      <AlertDialogTitle className="text-lg font-semibold">Revoke access for {username}?</AlertDialogTitle>
      <AlertDialogDescription className="text-sm text-muted-foreground">This signs them out of the editorial workspace on all devices.</AlertDialogDescription>
      <form action={revokeAdminAccess.bind(null, id)} className="flex flex-wrap justify-end gap-2">
        <AlertDialogCancel asChild><Button type="button" variant="outline">Cancel</Button></AlertDialogCancel>
        <Button type="submit" variant="destructive">Revoke access</Button>
      </form>
    </AlertDialogContent>
  </AlertDialog>;
}
