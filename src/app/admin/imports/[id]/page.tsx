import { requireAdmin } from "@/modules/editorial-auth";
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, Eye, FileScan, FileText, History, Pencil, Send, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { EditorialHistory } from "@/components/editorial-history";
import { Button } from "@/components/ui/button";
import { DetailedExplanation } from "@/components/detailed-explanation";
import { DeleteImport } from "@/components/delete-import";
import { UnpublishPaper } from "@/components/unpublish-paper";
import { SourcePdf } from "@/components/source-pdf";
import { OptionContent } from "@/components/option-content";
import { QuestionContent } from "@/components/question-content";
import { EditForm, RefreshImport, RetryImportButton } from "@/components/import-forms";
import { WorkerLog } from "@/components/worker-log";
import { ImportProgress } from "@/components/import-progress";
import { ImportStatus } from "@/components/import-list";
import { ImportProcessingToast, RouteToast } from "@/components/action-notifications";
import { choiceIds } from "@/lib/choice-selection";
import { isRanked } from "@/lib/ranked-answer";
import { isWritten } from "@/lib/written-answer";
import { rankedLabels } from "@/components/ranked-fields";
import { displayText } from "@/modules/study";
import { getTaxonomy } from "@/modules/editorial-settings";
import { draftPublicationIssues, explanationPDF, getDrafts, getImport, getPaperCodeWarning, isPDFImport, paperCodeMismatch, paperPublicationBlocker } from "@/modules/imports";
import { publishImport, retryImport } from "../../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Import results" };

export default async function ImportDetails({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ mode?: string; q?: string; published?: string; stale?: string; blocked?: string; uploaded?: string; staged?: string }> }) {
  await requireAdmin();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!z.uuid().safeParse(id).success) notFound();
  const paper = await getImport(id);
  if (!paper) notFound();
  const pdf = isPDFImport(paper);
  const [explanationSource, rows, paperCodeWarning] = await Promise.all([
    explanationPDF(id),
    paper.status === "ready" ? getDrafts(id) : [],
    paper.status === "ready" && pdf ? getPaperCodeWarning(id) : undefined,
  ]);
  const checked = rows.map((draft) => ({ ...draft, blockers: draftPublicationIssues(draft) }));
  const selectedIndex = Math.max(0, checked.findIndex((draft) => String(draft.number) === query.q));
  const selected = checked[selectedIndex];
  const published = checked.filter((draft) => draft.published && !draft.archivedAt).length;
  const previouslyPublished = checked.some((draft) => draft.published);
  const flagged = checked.filter((draft) => draft.blockers.length);
  const paperBlocker = paper.status === "ready" ? await paperPublicationBlocker(paper, rows, flagged.length > 0) : null;
  const pending = checked.filter((draft) => draft.generation !== draft.publishedGeneration || (pdf && draft.archivedAt));
  const eligible = paperBlocker ? [] : pending.filter((draft) => (pdf || !draft.archivedAt) && !draft.blockers.length);
  const fullyLive = published > 0 && published === checked.length && !pending.length;
  const needsOcrReview = flagged.some((draft) => draft.issues.some((issue) => issue.includes("OCR")));
  const tableCount = checked.flatMap((draft) => draft.content.blocks).filter((block) => block.type === "table").length;
  const base = `/admin/imports/${id}`;
  const mode = query.mode === "review" || query.mode === "edit" || query.mode === "publish" || query.mode === "history" ? query.mode : "";
  const draftLink = (number: number, kind = mode) => `${base}?mode=${kind}&q=${number}`;
  return <>
    <ImportProcessingToast id={id} status={paper.status} />
    {query.uploaded === "1" && <RouteToast parameter="uploaded" message={paper.status === "ready" ? "PDF processing complete" : paper.status === "failed" ? "PDF processing failed" : "PDFs received"} type={paper.status === "failed" ? "error" : "success"} />}
    {query.staged === "1" && <RouteToast parameter="staged" message="Question drafts created" />}
    {typeof query.published === "string" && /^\d+$/.test(query.published) && <RouteToast parameter="published" message={query.published === "0" ? "No publication changes" : "Publication complete"} type={query.published === "0" ? "info" : "success"} />}
    {query.blocked === "1" && <RouteToast parameter="blocked" type="error" message="Publication needs attention" />}
    {query.stale === "1" && <RouteToast parameter="stale" type="error" message="The draft needs to be reloaded" />}
    <Link className="text-link workspace-back" href="/admin/imports"><ArrowLeft size={16} /> PDF imports</Link>
    <div className="admin-head">
      <div className="page-heading"><span className="tile-icon"><FileText size={21} /></span><h1>{paper.title}</h1><p>{paper.subject} · {paper.paperName}</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <ImportStatus value={paper.status} live={published} total={checked.length} wasPublished={previouslyPublished} />
        {pdf && published > 0 && <UnpublishPaper id={id} title={paper.title} count={published} />}
        {paper.status !== "processing" && paper.status !== "deleted" && (!previouslyPublished || (pdf && !published)) &&
          <DeleteImport id={id} title={paper.title} historyRetained={previouslyPublished} />}
      </div>
    </div>
    {paper.status !== "ready" ? <section className="panel bank-panel" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>{paper.status === "processing" ? "Processing PDFs" : paper.status === "queued" ? "Import queued" : paper.stage}</h2>
        {paper.status === "failed" && <form action={retryImport.bind(null, id)}><RetryImportButton /></form>}
      </div>
      {paper.status === "failed" && <p className="mt-2 text-sm text-muted-foreground">Try Again processes the PDFs you already uploaded.</p>}
      {paper.error && paper.error !== paperCodeMismatch && <p className="form-error">{paper.error}</p>}
      {["queued", "processing"].includes(paper.status) && <><ImportProgress stage={paper.stage} /><RefreshImport /></>}
        <Link className="text-link mt-3" href={mode === "history" ? base : `${base}?mode=history`}>{mode === "history" ? "Hide activity" : "View editorial activity"}</Link>
      </section> : <>
      <section className="panel bank-panel import-results">
        <div className="section-heading">
          <div>
            <h2>Import results</h2>
            <p className="results-label">{checked.length} extracted · {eligible.length} ready to publish · {flagged.length} flagged · {published} published</p>
            <p className="results-label">{tableCount} structured {tableCount === 1 ? "table" : "tables"}</p>
          </div>
          <div className="import-export">
            <Button size="sm" variant="outline" asChild><a href={`/api/v1/admin/imports/${id}/export?format=csv`}>Export CSV</a></Button>
            <Button size="sm" variant="outline" asChild><a href={`/api/v1/admin/imports/${id}/export?format=json`}>Export JSON</a></Button>
          </div>
        </div>
        {paperCodeWarning && <div role="status" className="notice notice-warning flex items-start gap-2">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p><strong>The paper codes differ.</strong> {paperCodeWarning} Review the extracted answers before publishing.</p>
        </div>}
        {needsOcrReview && <div className="admin-ocr-notice"><FileScan size={19} aria-hidden="true" /><div><strong>OCR verification required</strong><p>Compare flagged drafts with the original PDF. In Edit, confirm verification before publishing.</p></div></div>}
        {pdf && previouslyPublished && !published && <p className="notice" role="status">Paper unpublished. The editable draft is available.</p>}
        {!!published && typeof query.published === "string" && /^\d+$/.test(query.published) && <p className="notice" role="status">{query.published === "0" ? "No new questions were published." : `${query.published} ${query.published === "1" ? "question" : "questions"} published to the student bank.`}</p>}
        <nav className="import-workflow" aria-label="Import workflow">
          <Button className="transition-none" variant={mode === "review" ? "default" : "outline"} asChild><Link aria-current={mode === "review" ? "page" : undefined} href={draftLink(selected?.number ?? 1, "review")}><Eye size={17} />Review</Link></Button>
          <Button className="transition-none" variant={mode === "edit" ? "default" : "outline"} asChild><Link aria-current={mode === "edit" ? "page" : undefined} href={draftLink(selected?.number ?? 1, "edit")}><Pencil size={16} />Edit</Link></Button>
          <Button className="transition-none" variant={mode === "publish" ? "default" : "outline"} asChild><Link aria-current={mode === "publish" ? "page" : undefined} href={`${base}?mode=publish&q=${selected?.number ?? 1}`}><Send size={16} />Publish</Link></Button>
          <Button className="transition-none" variant={mode === "history" ? "default" : "outline"} asChild><Link aria-current={mode === "history" ? "page" : undefined} href={draftLink(selected?.number ?? 1, "history")}><History size={16} />History</Link></Button>
        </nav>
      </section>
      {mode === "publish" && <section className="panel bank-panel admin-section"><h2>Publication summary</h2>
        {paperBlocker && !fullyLive ? <p className="form-error" role="alert">{paperBlocker}</p>
          : query.blocked === "1" && <p className="form-error" role="alert">Publication was blocked. Review the current paper and try again.</p>}
        {fullyLive
          ? <p className="notice">{published === 1 ? "This question is" : `All ${published} questions are`} live in the student bank.</p>
          : <p className="notice">{pdf ? "PDF papers are published as one batch." : `${eligible.length} questions or revisions are ready for publication.`}{flagged.length > 0 && (flagged.length === 1 ? " One flagged question needs correction." : ` ${flagged.length} flagged questions need corrections.`)}</p>}
        {!!flagged.length && <p><Link className="text-link" href={draftLink(flagged[0].number, "review")}>Go to first flagged question <ArrowRight size={16} /></Link></p>}
        <div className="form-actions">
          {(pending.length > 0 || !published) && <form action={publishImport.bind(null, id)}><Button disabled={!eligible.length} type="submit"><Send size={16} />Publish {eligible.length} {eligible.length === 1 ? "question" : "questions"}</Button></form>}
          {!pdf && selected && eligible.some((draft) => draft.id === selected.id) && <form action={publishImport.bind(null, id)}><input type="hidden" name="draft" value={selected.id} /><Button variant="outline" type="submit">Publish question {selected.number}</Button></form>}
        </div>
        {!pdf && eligible.length > 1 && <form action={publishImport.bind(null, id)} className="admin-section">
          <input name="scope" type="hidden" value="selected" />
          <fieldset className="grid gap-2"><legend className="mb-2 font-semibold">Select questions to publish</legend>
            <div className="question-index">{eligible.map((row) => <label className="flex items-center gap-2 rounded-md border px-2 py-1" key={row.id}><input type="checkbox" name="draft" value={row.id} />Question {row.number}</label>)}</div>
          </fieldset>
          <Button type="submit" variant="outline">Publish selected</Button>
        </form>}
      </section>}
      {selected && (mode === "review" || mode === "edit") && <>
        <section className="panel bank-panel admin-section">
          <div className="question-nav"><h2>{mode === "review" ? "Review extracted questions" : "Edit draft questions"}</h2>{flagged.length > 0 && <Link className="text-link" href={draftLink(flagged[0].number)} scroll={false}>First flagged <ArrowRight size={14} /></Link>}</div>
          <div className="question-index" aria-label="Question numbers">{checked.map((draft) => <Link key={draft.id} href={draftLink(draft.number)} scroll={false} aria-current={draft.id === selected.id ? "page" : undefined} aria-label={`Question ${draft.number}${draft.blockers.length ? ", flagged" : ""}`} data-flagged={Boolean(draft.blockers.length)}>{draft.number}</Link>)}</div>
        </section>
        <div className={selected.page > 0 ? "review-layout" : "admin-section"}>
          {selected.page > 0 && <section className="panel bank-panel admin-source-panel">
            <div className="section-heading"><div><h2>Original paper</h2><p>PDF page {selected.page}</p></div></div>
            <div className="admin-source-links">
              <a className="text-link" target="_blank" rel="noreferrer" href={`/api/v1/source/${id}/paper.pdf#page=${selected.page}`}>Open PDF <ArrowUpRight size={15} /></a>
              {paper.keyName && explanationSource !== "answers.pdf" && <a className="text-link" target="_blank" rel="noreferrer" href={`/api/v1/source/${id}/key.pdf`}>Open answer key <ArrowUpRight size={15} /></a>}
              {explanationSource && <a className="text-link" target="_blank" rel="noreferrer" href={`/api/v1/source/${id}/${explanationSource}`}>{explanationSource === "answers.pdf" ? "Open answers PDF" : "Open explanation PDF"} <ArrowUpRight size={15} /></a>}
            </div>
            <SourcePdf url={`/api/v1/source/${id}/paper.pdf`} sourcePage={selected.page} questionNumber={selected.number} sourceText={displayText(selected.original).split("\n")[0] ?? ""} regions={selected.original.sourceRegions ?? selected.original.blocks.flatMap((block) => block.type === "table" ? [{ page: block.page, bounds: block.bounds }] : [])} />
          </section>}
          <section className="panel bank-panel">
            <div className="section-heading"><h2>{selected.content.sourceLabel ?? `Question ${selected.number}`}</h2><span className={`pill ${selected.blockers.length ? "pill-error" : "pill-success"}`}>{selected.archivedAt ? "Archived" : selected.blockers.length ? "Flagged" : selected.published && selected.publishedGeneration === selected.generation ? `Published · v${selected.publishedRevision}` : selected.published ? "Unpublished revision" : "Validated"}</span></div>
            {selected.blockers.length > 0 && <ul className="form-error">{selected.blockers.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
            {mode === "edit" ? <>
              {selected.published && !selected.archivedAt && <p className="notice">Changes are saved to a draft. Students see revision {selected.publishedRevision} until you publish again.</p>}
              <EditForm key={selected.id} content={selected.content} importId={id} id={selected.id} issues={selected.issues} generation={selected.generation}
                catalog={await getTaxonomy()} classification={{ subject: selected.subject ?? paper.subject, topic: selected.topic ?? "General", difficulty: selected.difficulty ?? "Unrated", tags: selected.tags }} />
              <DetailedExplanation crops={selected.original.explanationCrops} importId={id} administrative />
              </> : <>
                <QuestionContent blocks={selected.content.blocks} importId={id} administrative />
                {isWritten(selected.content.interaction) ? <p className="notice whitespace-pre-wrap"><strong>Reference answer</strong> {selected.content.answer}</p>
                : isRanked(selected.content.interaction) ? <p className="notice whitespace-pre-wrap"><strong>Reference sequence</strong>{"\n"}{
                  rankedLabels(selected.content.options, choiceIds(selected.content.answer), selected.content.interaction === "pair_matching" ? selected.content.prompts : undefined)
                }</p> : <ul className="review-options">{selected.content.options.map((option, index) => {
                  const correct = choiceIds(selected.content.answer).includes(option.id);
                  return <li key={`${option.id}-${index}`} className={`review-option ${correct ? "correct" : ""}`}><strong>{option.label}.</strong> <OptionContent option={option} importId={id} administrative /> {correct && <Check size={14} className="inline" aria-label="Correct answer" />}</li>;
                })}</ul>}
                <DetailedExplanation text={selected.content.explanation} crops={selected.content.explanationCrops} importId={id} administrative open />
              </>}
            {checked.length > 1 && <nav className="question-nav admin-section" aria-label="Review question navigation">
              {selectedIndex > 0 ? <Button variant="outline" size="sm" asChild><Link href={draftLink(checked[selectedIndex - 1].number)} scroll={false} aria-label="Previous question"><ArrowLeft aria-hidden="true" />Previous</Link></Button>
                : <Button variant="outline" size="sm" disabled aria-label="Previous question"><ArrowLeft aria-hidden="true" />Previous</Button>}
              {selectedIndex + 1 < checked.length ? <Button variant="outline" size="sm" asChild><Link href={draftLink(checked[selectedIndex + 1].number)} scroll={false} aria-label="Next question">Next<ArrowRight aria-hidden="true" /></Link></Button>
                : <Button variant="outline" size="sm" disabled aria-label="Next question">Next<ArrowRight aria-hidden="true" /></Button>}
            </nav>}
          </section>
        </div>
      </>}
    </>}
    {pdf && <WorkerLog importId={id} status={paper.status} legacyError={paper.error} />}
    {mode === "history" && <>
      {pdf && <Link className="text-link mt-3" href="/admin/imports/publications">Publication history <ArrowRight size={16} /></Link>}
      <EditorialHistory importId={id} draft={selected} stale={query.stale === "1"} pdf={pdf} />
    </>}
  </>;
}
