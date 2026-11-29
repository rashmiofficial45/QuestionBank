import { workerActivity } from "@/modules/imports";

const timestamp = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "medium", timeZone: "Asia/Kolkata" });

export async function WorkerLog({ importId, status, legacyError }: {
  importId: string; status: string; legacyError: string | null;
}) {
  const events = await workerActivity(importId);
  return <details className="panel bank-panel mt-4" open={status === "failed" || status === "processing" || undefined}>
    <summary className="cursor-pointer font-semibold">Worker log</summary>
    {events.length > 0 ? <ol aria-label="Worker log entries" className="mt-3 grid gap-3">
      {events.map((event) => <li key={event.id} className="border-t pt-2 text-sm">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <strong className={event.type === "Worker failed" ? "text-destructive" : undefined}>{event.type}</strong>
          <time className="text-xs text-muted-foreground" dateTime={event.createdAt.toISOString()}>
            {timestamp.format(event.createdAt)} IST
          </time>
        </div>
        <p className="mt-1 break-words">{event.detail}</p>
      </li>)}
    </ol> : <p className="mt-2 text-sm text-muted-foreground">
      {status === "queued" ? "Waiting for a worker to pick up the import." : legacyError || "No worker events were recorded for this import."}
    </p>}
  </details>;
}
