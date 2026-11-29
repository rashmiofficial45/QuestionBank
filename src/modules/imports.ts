import { and, desc, eq, getTableColumns, inArray, ne, sql } from "drizzle-orm";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { db } from "@/database";
import { drafts, editorialEvents, imports, questions, questionVersions } from "@/database/schema";
import { publicationIssues, questionSchema } from "@/lib/content";

export { adminEnabled, requireAdmin } from "./editorial-auth";

export const paperCodeMismatch = "The paper code on the detailed answer PDF differs from the question paper.";

export const storageRoot = () => resolve(process.env.STORAGE_DIR ?? ".data");

async function findSourcePDF(id: string, names: readonly string[]) {
  for (const name of names) {
    if (await stat(resolve(storageRoot(), id, name)).then((file) => file.isFile() && file.size > 0, () => false)) return name;
  }
  return null;
}

export function explanationPDF(id: string) {
  return findSourcePDF(id, ["answers.pdf", "detailed.pdf", "explanations.pdf"]);
}

type Paper = typeof imports.$inferSelect;
type Draft = typeof drafts.$inferSelect;

export function isPDFImport(paper: Pick<Paper, "paperName" | "keyName">) {
  return Boolean(paper.keyName) || /\.pdf$/i.test(paper.paperName);
}

export function draftPublicationIssues(draft: Draft) {
  const parsed = questionSchema.safeParse(draft.content);
  return [...new Set([...draft.issues, ...(parsed.success ? publicationIssues(parsed.data) : ["Draft content needs correction."])])];
}

export async function paperPublicationBlocker(paper: Paper, rows: Draft[], hasFlaggedDrafts: boolean) {
  if (!isPDFImport(paper)) return null;
  const [questionsPDF, answersPDF] = await Promise.all([
    findSourcePDF(paper.id, ["paper.pdf"]),
    findSourcePDF(paper.id, ["answers.pdf", "detailed.pdf", "key.pdf"]),
  ]);
  if (!questionsPDF || !answersPDF) return "Publish requires both a questions PDF and a separate answers PDF. Upload both files in a new import.";
  if (!rows.length) return "No questions were extracted from the questions PDF.";
  const missingQuestion = rows.find((row) => !row.page || !row.original.blocks.some((block) => block.type !== "source_crop"));
  if (missingQuestion) return `Question ${missingQuestion.number} needs readable question content extracted from the questions PDF.`;
  const missingAnswer = rows.find((row) => !row.original.answer || (Array.isArray(row.original.answer) && !row.original.answer.length));
  if (missingAnswer) return `Question ${missingAnswer.number} needs an answer extracted from the answers PDF. Upload a readable, complete answer key.`;
  if (paper.error) return `${paper.error} Upload a new import with matching questions and answers PDFs.`;
  return hasFlaggedDrafts ? "Resolve every flagged question before publishing the whole paper." : null;
}

export function recentImports() {
  const paperId = sql`${imports}.${sql.identifier("id")}`;
  return db.select({
    ...getTableColumns(imports),
    draftCount: sql<number>`(select count(*) from ${drafts} d where d.import_id = ${paperId})`.mapWith(Number),
    liveCount: sql<number>`(select count(*) from ${questions} q where q.import_id = ${paperId} and q.archived_at is null)`.mapWith(Number),
    wasPublished: sql<boolean>`exists (select 1 from ${questions} q where q.import_id = ${paperId})`,
  }).from(imports).where(ne(imports.status, "deleted")).orderBy(desc(imports.createdAt)).limit(100);
}

export function paperPublicationHistory() {
  const paperId = sql`${imports}.${sql.identifier("id")}`;
  const lastPublished = sql`greatest(
    (select max(v.created_at) from ${questionVersions} v join ${questions} q on q.id = v.question_id where q.import_id = ${paperId}),
    (select max(e.created_at) from ${editorialEvents} e where e.import_id = ${paperId} and e.type = 'Paper published')
  )`.mapWith(imports.createdAt);
  return db.select({
    id: imports.id, title: imports.title, subject: imports.subject, status: imports.status,
    total: sql<number>`greatest(
      (select count(*) from ${drafts} d where d.import_id = ${paperId}),
      (select count(*) from ${questions} q where q.import_id = ${paperId})
    )`.mapWith(Number),
    active: sql<number>`(select count(*) from ${questions} q where q.import_id = ${paperId} and q.archived_at is null)`.mapWith(Number),
    lastPublished,
  }).from(imports).where(sql`(${imports.keyName} <> '' or lower(${imports.paperName}) like '%.pdf')
    and exists (select 1 from ${questions} q where q.import_id = ${paperId})`)
    .orderBy(desc(lastPublished), desc(imports.createdAt));
}

export async function getImport(id: string) {
  return (await db.select().from(imports).where(eq(imports.id, id)))[0];
}

export function getDrafts(id: string) {
  return db.select({
    ...getTableColumns(drafts),
    published: questions.id,
    publishedGeneration: questions.draftGeneration,
    publishedRevision: questions.revision,
    archivedAt: questions.archivedAt,
  }).from(drafts).leftJoin(questions, and(eq(questions.draftId, drafts.id), eq(questions.importId, id)))
    .where(eq(drafts.importId, id)).orderBy(drafts.number);
}

export function workerActivity(importId: string) {
  return db.select().from(editorialEvents).where(and(eq(editorialEvents.importId, importId),
    inArray(editorialEvents.type, ["Worker started", "Worker progress", "Worker interrupted", "Worker retry",
      "Worker failed", "Worker completed", "Paper code warning", "Retry queued"])))
    .orderBy(desc(editorialEvents.createdAt), desc(editorialEvents.id)).limit(100);
}

export function importActivity(importId: string) {
  return db.select().from(editorialEvents).where(eq(editorialEvents.importId, importId))
    .orderBy(desc(editorialEvents.createdAt), sql`(${editorialEvents.questionNumber} is null) desc`, desc(editorialEvents.id)).limit(100);
}

export async function getPaperCodeWarning(importId: string) {
  const [event] = await db.select({ detail: editorialEvents.detail }).from(editorialEvents)
    .where(and(eq(editorialEvents.importId, importId), eq(editorialEvents.type, "Paper code warning")))
    .orderBy(desc(editorialEvents.createdAt)).limit(1);
  return event?.detail;
}

export function versionHistory(questionId: string) {
  return db.select().from(questionVersions).where(eq(questionVersions.questionId, questionId))
    .orderBy(desc(questionVersions.revision));
}
