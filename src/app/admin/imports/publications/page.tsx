import { requireAdmin } from "@/modules/editorial-auth";
import { ArrowLeft, History } from "lucide-react";
import Link from "next/link";
import { ImportStatus } from "@/components/import-list";
import { UnpublishPaper } from "@/components/unpublish-paper";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { paperPublicationHistory } from "@/modules/imports";

export const metadata = { title: "Publication history" };

const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

export default async function PublicationHistoryPage() {
  await requireAdmin();
  const papers = await paperPublicationHistory();
  return <>
    <Link className="text-link workspace-back" href="/admin/imports"><ArrowLeft size={16} /> PDF imports</Link>
    <div className="page-heading"><span className="tile-icon"><History size={21} /></span><h1>Publication history</h1>
      <p>Review published papers and remove them from the student bank.</p></div>
    <section className="panel bank-panel">
      {!papers.length ? <p className="empty">Published PDF papers will appear here.</p> :
        <Table aria-label="Published PDF papers">
          <TableHeader><TableRow><TableHead>Paper</TableHead><TableHead>Status</TableHead><TableHead>Live questions</TableHead><TableHead>Last published</TableHead><TableHead>Actions</TableHead></TableRow></TableHeader>
          <TableBody>{papers.map((paper) => <TableRow key={paper.id}>
            <TableCell><strong>{paper.title}</strong><div className="text-muted-foreground">{paper.subject}</div></TableCell>
            <TableCell><ImportStatus value={paper.status} live={paper.active} total={paper.total} wasPublished /></TableCell>
            <TableCell>{paper.active} of {paper.total}</TableCell>
            <TableCell>{paper.lastPublished ? date.format(paper.lastPublished) : "Unavailable"}</TableCell>
            <TableCell><div className="flex flex-wrap items-center gap-3">
              <Link className="text-link" href={`/admin/imports/${paper.id}?mode=history`}>View history</Link>
              {paper.active > 0 && <UnpublishPaper id={paper.id} title={paper.title} count={paper.active} />}
              {!paper.active && paper.status === "ready" &&
                <Link className="text-link" href={`/admin/imports/${paper.id}?mode=publish`}>Open draft</Link>}
            </div></TableCell>
          </TableRow>)}</TableBody>
        </Table>}
    </section>
  </>;
}
