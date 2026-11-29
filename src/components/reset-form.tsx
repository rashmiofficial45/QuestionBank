"use client";

import { Button } from "@/components/ui/button";
import { resetProgress } from "@/app/(student)/actions";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";

export function ResetForm() {
  const [open, setOpen] = useState(false);
  const [pending, reset] = useTransition();
  return <AlertDialog open={open} onOpenChange={(next) => { if (!pending) setOpen(next); }}>
    <AlertDialogTrigger asChild><Button variant="outline" type="button">Reset progress</Button></AlertDialogTrigger>
    <AlertDialogContent>
      <AlertDialogTitle>Reset study progress?</AlertDialogTitle>
      <AlertDialogDescription>This clears attempts, test history, bookmarks, and study notes for this browser.</AlertDialogDescription>
      <div className="flex justify-end gap-2">
        <AlertDialogCancel asChild><Button type="button" variant="outline" disabled={pending}>Cancel</Button></AlertDialogCancel>
        <Button variant="destructive" type="button" disabled={pending} onClick={() => reset(async () => {
          try {
            if (await resetProgress()) toast.success("Study progress reset.");
            else toast.info("There is no study progress to reset.");
          } catch {
            toast.error("Study progress could not be reset. Try again.");
          }
          setOpen(false);
        })}>{pending ? "Resetting…" : "Reset progress"}</Button>
      </div>
    </AlertDialogContent>
  </AlertDialog>;
}
