"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { unpublishPaper } from "@/app/admin/actions";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

export function UnpublishPaper({ id, title, count }: { id: string; title: string; count: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startUnpublish] = useTransition();
  const [error, setError] = useState("");

  function confirm() {
    setError("");
    startUnpublish(async () => {
      try {
        const result = await unpublishPaper(id);
        if (result.error) {
          setError(result.error);
          toast.error("The paper could not be unpublished");
          return;
        }
        setOpen(false);
        toast.success("Paper unpublished.");
        router.refresh();
      } catch {
        setError("Could not unpublish this paper. Try again.");
        toast.error("The paper could not be unpublished");
      }
    });
  }

  return <AlertDialog open={open} onOpenChange={(next) => { if (!pending) { setOpen(next); setError(""); } }}>
    <AlertDialogTrigger asChild><Button type="button" size="sm" variant="outline">Unpublish paper</Button></AlertDialogTrigger>
    <AlertDialogContent onEscapeKeyDown={(event) => { if (pending) event.preventDefault(); }}>
      <div className="grid gap-2">
        <AlertDialogTitle className="text-lg font-semibold">Unpublish this paper?</AlertDialogTitle>
        <AlertDialogDescription className="break-words text-sm text-muted-foreground">
          Remove {count} {count === 1 ? "question" : "questions"} from “{title}” in the student bank. The draft and past attempts will be kept.
        </AlertDialogDescription>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <AlertDialogCancel asChild><Button type="button" variant="outline" disabled={pending}>Cancel</Button></AlertDialogCancel>
        <Button type="button" variant="destructive" disabled={pending} onClick={confirm}>{pending ? "Unpublishing…" : "Unpublish paper"}</Button>
      </div>
    </AlertDialogContent>
  </AlertDialog>;
}
