import Link from "next/link";
import { Check, ChevronRight, FileText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { recentImports } from "@/modules/imports";

const statuses: Record<string, string> = {
  queued: "Queued", processing: "Processing", ready: "Drafts ready", failed: "Failed", deleted: "Draft deleted",
  published: "Published", partial: "Partially published", unpublished: "Unpublished",
};

export function ImportStatus({ value, live = 0, total = 0, wasPublished = false }: {
  value: string; live?: number; total?: number; wasPublished?: boolean;
}) {
  const status = value !== "ready" ? value : live > 0 ? (live < total ? "partial" : "published") : wasPublished ? "unpublished" : "ready";
  return <Badge className="import-status" data-status={status} variant="outline">
    {status === "published" ? <Check aria-hidden="true" /> : <span aria-hidden="true" />}
    {statuses[status] ?? status}
  </Badge>;
}

export function ImportList({ items }: { items: Awaited<ReturnType<typeof recentImports>> }) {
  return <div className="admin-table">
    {items.length === 0 && <p className="empty">Uploaded papers will appear here.</p>}
    {items.map((item) => <Link className="import-row" href={`/admin/imports/${item.id}`} key={item.id}>
      <span className="tile-icon" aria-hidden="true"><FileText size={18} /></span>
      <span className="import-row-title"><strong>{item.title}</strong><small>{item.subject} · {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(item.createdAt)}{item.liveCount > 0 && ` · ${item.liveCount} live`}</small></span>
      <ImportStatus value={item.status} live={item.liveCount} total={item.draftCount} wasPublished={item.wasPublished} /><ChevronRight className="import-row-arrow" size={16} aria-hidden="true" />
    </Link>)}
  </div>;
}
