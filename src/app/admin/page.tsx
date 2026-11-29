import { ArrowRight, BookOpenCheck, CircleAlert, FileStack, FileUp, ListChecks, Timer, Workflow } from "lucide-react";
import Link from "next/link";
import { and, desc, eq, isNull, ne, notExists } from "drizzle-orm";
import { requireAdmin } from "@/modules/editorial-auth";
import { ImportList } from "@/components/import-list";
import { Button } from "@/components/ui/button";
import { db } from "@/database";
import { drafts, imports, questions } from "@/database/schema";
import { recentImports } from "@/modules/imports";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin overview" };

export default async function AdminOverview() {
  await requireAdmin();
  const [papers, total, draftCount, published, queued, processing, failed, latestFailures] = await Promise.all([
    recentImports(),
    db.$count(imports, ne(imports.status, "deleted")),
    db.$count(drafts, notExists(db.select({ id: questions.id }).from(questions).where(and(
      eq(questions.draftId, drafts.id),
      eq(questions.draftGeneration, drafts.generation),
      isNull(questions.archivedAt),
    )))),
    db.$count(questions, isNull(questions.archivedAt)),
    db.$count(imports, eq(imports.status, "queued")),
    db.$count(imports, eq(imports.status, "processing")),
    db.$count(imports, eq(imports.status, "failed")),
    db.select({ id: imports.id, title: imports.title }).from(imports)
      .where(eq(imports.status, "failed")).orderBy(desc(imports.createdAt)).limit(3),
  ]);
  const metrics = [
    { label: "Import batches", value: total, icon: FileStack },
    { label: "Unpublished drafts", value: draftCount, icon: ListChecks },
    { label: "Published questions", value: published, icon: BookOpenCheck },
  ];

  return <div className="editorial-dashboard">
    <header className="editorial-intro">
      <div>
        <h1>Editorial overview</h1>
        <p>Import question papers, review drafts, and publish to the student bank.</p>
      </div>
      <div className="editorial-actions">
        <Button variant="outline" asChild><Link href="/admin/imports/data?mode=manual">Create question</Link></Button>
        <Button asChild><Link href="/admin/imports/new"><FileUp aria-hidden="true" />New import</Link></Button>
      </div>
    </header>

    <dl className="editorial-metrics" aria-label="Editorial counts">
      {metrics.map(({ label, value, icon: Icon }) => <div key={label}>
        <dt><Icon size={17} aria-hidden="true" />{label}</dt>
        <dd>{value.toLocaleString("en-IN")}</dd>
      </div>)}
    </dl>

    <div className="editorial-columns">
      <section className="editorial-panel" aria-labelledby="recent-imports-heading">
        <div className="editorial-panel-head">
          <h2 id="recent-imports-heading">Recent imports</h2>
          <Link className="editorial-text-link" href="/admin/imports">View all imports <ArrowRight size={16} aria-hidden="true" /></Link>
        </div>
        <ImportList items={papers.slice(0, 8)} active={queued + processing > 0} />
      </section>

      <section className="editorial-panel editorial-queue" aria-labelledby="import-queue-heading">
        <div className="editorial-panel-head"><h2 id="import-queue-heading">Import queue</h2></div>
        <dl>
          <div><dt><Timer size={16} aria-hidden="true" />Queued</dt><dd>{queued}</dd></div>
          <div><dt><Workflow size={16} aria-hidden="true" />Processing</dt><dd>{processing}</dd></div>
          <div data-failed={failed > 0 || undefined}><dt><CircleAlert size={16} aria-hidden="true" />Failed</dt><dd>{failed}</dd></div>
        </dl>
        {latestFailures.length > 0 ? <div className="editorial-queue-failures">
          <h3>Needs a retry</h3>
          <ul>{latestFailures.map(({ id, title }) => <li key={id}>
            <Link className="editorial-text-link" href={`/admin/imports/${id}`}><span>{title}</span><ArrowRight size={15} aria-hidden="true" /></Link>
          </li>)}</ul>
        </div> : <p className="editorial-queue-note">{queued || processing ? "Open an import to follow its progress." : "The queue is clear."}</p>}
      </section>
    </div>
  </div>;
}
