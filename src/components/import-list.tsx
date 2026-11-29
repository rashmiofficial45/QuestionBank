import { RefreshImport } from "@/components/import-forms";
import { ImportProgress } from "@/components/import-progress";
import Link from "next/link";
import { Check, ChevronRight, FileText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { recentImports } from "@/modules/imports";

const statuses: Record<string, string> = {
  queued: "Queued", processing: "Processing", ready: "Drafts ready", failed: "Failed", deleted: "Draft deleted",
  published: "Published", partial: "Partially published", unpublished: "Unpublished",
};
const importDate = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

export function ImportStatus({ value, live = 0, total = 0, wasPublished = false }: {
  value: string; live?: number; total?: number; wasPublished?: boolean;
}) {
  const status = value !== "ready" ? value : live > 0 ? (live < total ? "partial" : "published") : wasPublished ? "unpublished" : "ready";
  return <Badge className="import-status" data-status={status} variant="outline">
    {status === "published" ? <Check aria-hidden="true" /> : <span aria-hidden="true" />}
    {statuses[status] ?? status}
  </Badge>;
}

export function ImportList({ items, active = items.some((item) => ["queued", "processing"].includes(item.status)) }: { items: Awaited<ReturnType<typeof recentImports>>; active?: boolean }) {
  return <div className="admin-table">
    {active && <RefreshImport />}
    {items.length === 0 && <p className="empty">Uploaded papers will appear here.</p>}
    {items.length > 0 && <div className="import-table-head" aria-hidden="true">
      <span>Paper</span><span>Uploaded</span><span>Questions</span><span>Status</span>
    </div>}
    {items.map((item) => <Link className="import-row" href={`/admin/imports/${item.id}`} key={item.id}>
      <span className="import-row-paper">
        <span className="tile-icon" aria-hidden="true"><FileText size={17} /></span>
        <span className="import-row-title"><strong>{item.title}</strong><small>{item.subject}{item.liveCount > 0 && ` · ${item.liveCount} live`}</small>
          {["queued", "processing"].includes(item.status) && <ImportProgress stage={item.stage} />}
        </span>
      </span>
      <time className="import-row-date" dateTime={item.createdAt.toISOString()}>{importDate.format(item.createdAt)}</time>
      <span className="import-row-count"><span className="sr-only">Extracted questions </span>{item.draftCount.toLocaleString("en-IN")}</span>
      <ImportStatus value={item.status} live={item.liveCount} total={item.draftCount} wasPublished={item.wasPublished} /><ChevronRight className="import-row-arrow" size={16} aria-hidden="true" />
    </Link>)}
  </div>;
}
