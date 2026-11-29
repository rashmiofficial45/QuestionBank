import { RECENT_ATTEMPT_LIMIT, STUDY_LIST_PAGE_SIZE, studyListPage } from "@/lib/study-controls";
import { StudyPagination } from "@/components/study-pagination";
import "./progress.css";
import { Activity, ArrowRight, BookOpen, Flame, Target } from "lucide-react";
import Link from "next/link";
import { TopicPerformance } from "@/components/topic-performance";
import { ProgressCharts } from "@/components/activity-chart";
import { activity } from "@/modules/activity";
import { ResetForm } from "@/components/reset-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getProfile, progress, studyHistory, topicPerformance } from "@/modules/study";

export const metadata = { title: "Progress" };

const dateFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

export default async function ProgressPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const profile = await getProfile();
  const [stats, topics, usage] = await Promise.all([progress(), profile ? topicPerformance(profile) : [], activity(profile)]);
  const recentCount = Math.min(stats.total, RECENT_ATTEMPT_LIMIT);
  const { page, pageCount, offset } = studyListPage((await searchParams).page, recentCount);
  const history = recentCount ? await studyHistory(offset, STUDY_LIST_PAGE_SIZE) : [];
  const accuracy = stats.total ? Math.round(stats.correct * 100 / stats.total) + "%" : "—";
  const subjects = new Map<string, { subject: string; topic: string; correct: number; incorrect: number }>();
  for (const row of topics) {
    const subject = subjects.get(row.subject) ?? { subject: row.subject, topic: "All topics", correct: 0, incorrect: 0 };
    subject.correct += row.correct;
    subject.incorrect += row.incorrect;
    subjects.set(row.subject, subject);
  }
  const weakTopics = topics.filter(({ correct, incorrect }) => correct + incorrect >= 3 && incorrect > correct);
  const weakSubjects = Array.from(subjects.values()).filter(({ correct, incorrect }) => correct + incorrect >= 3 && incorrect > correct);

  return <div className="progress-dashboard">
    <header className="study-heading">
      <div><h1>Study progress</h1><p>Track practice and review attempts saved in this browser.</p></div>
      <Button asChild><Link href="/practice">Continue practice<ArrowRight /></Link></Button>
    </header>
    <section className="progress-summary" aria-label="Progress summary">
      {[
        { label: "Answer accuracy", value: accuracy, detail: `${stats.correct} correct out of ${stats.total}`, icon: Target },
        { label: "Total attempts", value: stats.total, detail: `${stats.practice} from practice`, icon: Activity },
        { label: "Unique questions", value: stats.unique, detail: "Different questions answered", icon: BookOpen },
        { label: "Study streak", value: `${usage.streak} ${usage.streak === 1 ? "day" : "days"}`, detail: `${usage.week} answers in the last 7 days`, icon: Flame },
      ].map(({ label, value, detail, icon: Icon }) => <div className="progress-stat" key={label}>
        <span><Icon size={16} aria-hidden="true" />{label}</span><strong>{value}</strong><p>{detail}</p>
      </div>)}
    </section>
    <ProgressCharts days={usage.recent} correct={stats.correct} total={stats.total} />
    <details className="progress-extra">
      <summary>More study stats</summary>
      <dl>{[
        ["Questions available", usage.total],
        ["Skipped in saved tests", usage.skipped],
        ["Completed untimed sets", usage.drillCount],
        ["Skipped in untimed sets", usage.drillSkipped],
        ["Time in saved tests", `${Math.floor(usage.seconds / 60)}m ${usage.seconds % 60}s`],
      ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </details>
    <Card className="shadow-none">
      <CardHeader><CardTitle><h2>Recent attempts</h2></CardTitle>
        {history.length > 0 && <p className="text-sm text-muted-foreground">Showing {offset + 1}–{offset + history.length} of {recentCount} recent attempts</p>}
      </CardHeader>
      <CardContent>
        {history.length ? <Table aria-label="Recent attempts">
          <TableHeader><TableRow><TableHead>Question</TableHead><TableHead>Mode</TableHead><TableHead>Result</TableHead><TableHead>When</TableHead></TableRow></TableHeader>
          <TableBody>{history.map((attempt) => <TableRow key={attempt.id}>
            <TableCell><Link className="text-link" href={attempt.sessionId ? `/practice/${attempt.sessionId}?review=1&q=${(attempt.manifest?.findIndex(({ id }) => id === attempt.questionId) ?? 0) + 1}` : `/questions/${attempt.slug}`}>{attempt.source} · Question {attempt.number}</Link>{attempt.revision > 1 && <span className="ml-2 text-xs text-muted-foreground">v{attempt.revision}</span>}</TableCell>
            <TableCell>{attempt.mode === "practice" ? "Practice" : attempt.mode === "bank" ? "Question bank" : "Study"}</TableCell>
            <TableCell><Badge variant={attempt.correct ? "default" : "outline"}>{attempt.correct ? "Correct" : "Incorrect"}</Badge></TableCell>
            <TableCell><time dateTime={attempt.date.toISOString()}>{dateFormat.format(attempt.date)}</time></TableCell>
          </TableRow>)}</TableBody>
        </Table> : <p className="text-sm text-muted-foreground">Answer a question to see your activity here.</p>}
        <StudyPagination path="/progress" label="Recent attempt pages" page={page} pageCount={pageCount} />
      </CardContent>
    </Card>
    <div className="min-w-0"><TopicPerformance rows={topics} /></div>
    <div className="min-w-0"><TopicPerformance rows={Array.from(subjects.values())} title="Performance by subject" /></div>
    {(weakTopics.length > 0 || weakSubjects.length > 0) && <Card className="shadow-none">
      <CardHeader><CardTitle><h2>Areas to revisit</h2></CardTitle></CardHeader>
      <CardContent className="grid gap-2 text-sm">
        {weakSubjects.length > 0 && <p><strong>Subjects</strong> {weakSubjects.map(({ subject }) => subject).join(", ")}</p>}
        {weakTopics.length > 0 && <p><strong>Topics</strong> {weakTopics.map(({ subject, topic }) => `${subject} · ${topic}`).join(", ")}</p>}
        <p className="text-muted-foreground">Shown after at least three attempts with more incorrect than correct answers.</p>
      </CardContent>
    </Card>}
    {profile && <div className="min-w-0"><ResetForm /></div>}
  </div>;
}
