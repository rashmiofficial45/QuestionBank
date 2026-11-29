/** The worker announces each page or question before processing it. */
export function ImportProgress({ stage }: { stage: string }) {
  const counts = /(?:page|question) (\d+) of (\d+)$/i.exec(stage);
  const total = counts ? Number(counts[2]) : 0;
  const completed = counts ? Number(counts[1]) - 1 : 0;
  const percent = total > 0 && completed >= 0 && completed < total
    ? Math.floor(100 * completed / total) : undefined;

  return <span className="import-progress">
    <span>{stage}{percent !== undefined && <strong>{percent}%</strong>}</span>
    <progress aria-label={stage} aria-valuetext={percent === undefined ? stage : `${completed} of ${total} completed in this stage`}
      max={100} value={percent} />
  </span>;
}
