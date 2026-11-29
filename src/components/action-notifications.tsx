"use client";

import { useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { toast } from "sonner";

export function useActionToast(result: { error?: string }, success?: string, failure = "Please check the form") {
  const shown = useRef<object | null>(null);
  useEffect(() => {
    if (shown.current === result || (!result.error && !success)) return;
    shown.current = result;
    if (result.error) toast.error(failure);
    else if (success) toast.success(success);
  }, [result, success, failure]);
}

export function RouteToast({ parameter, message, description, type = "success" }: {
  parameter: string; message: string; description?: string; type?: "success" | "error" | "info";
}) {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(parameter)) return;
    url.searchParams.delete(parameter);
    window.history.replaceState(null, "", url);
    toast[type](message, { description });
  }, [parameter, message, description, type]);
  return null;
}

export function ImportProcessingToast({ status, id }: { status: string; id: string }) {
  const previous = useRef({ status, id });
  useEffect(() => {
    const last = previous.current;
    previous.current = { status, id };
    if (last.id !== id || !["queued", "processing"].includes(last.status)) return;
    if (status === "ready") toast.success("PDF processing complete", { description: "The drafts are ready for review." });
    if (status === "failed") toast.error("PDF processing failed", { description: "Use Try Again on the import page to reuse the uploaded PDFs." });
  }, [status, id]);
  return null;
}

export function StudyActionForm({ action, success, children, className }: {
  action: () => Promise<boolean>; success: string; children: React.ReactNode; className?: string;
}) {
  return <form className={className} action={async () => {
    try {
      if (await action()) toast.success(success);
      else toast.error("This question is unavailable.");
    } catch {
      toast.error("The change could not be saved. Try again.");
    }
  }}><PendingFields>{children}</PendingFields></form>;
}

function PendingFields({ children }: { children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return <fieldset disabled={pending}>{children}</fieldset>;
}
