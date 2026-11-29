"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArcElement, BarController, BarElement, CategoryScale, Chart, DoughnutController, LineController,
  LineElement, LinearScale, PointElement, Tooltip, type ChartConfiguration,
} from "chart.js";

Chart.register(ArcElement, BarController, BarElement, CategoryScale, DoughnutController, LineController, LineElement, LinearScale, PointElement, Tooltip);

type ActivityDay = { day: string; attempts: number; correct: number };
type Graph = { kind: "activity" | "accuracy"; days: ActivityDay[] } | { kind: "outcomes"; correct: number; incorrect: number };
const formatDay = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

function ProgressChart({ graph, label }: { graph: Graph; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    const root = document.documentElement;
    function configuration(): ChartConfiguration {
      const styles = getComputedStyle(root);
      const label = styles.getPropertyValue("--muted-foreground").trim();
      const grid = styles.getPropertyValue("--border").trim();
      const dark = root.dataset.theme === "dark";
      const correct = dark ? "#70cca4" : "#267354";
      const incorrect = dark ? "#e8a083" : "#b8573c";
      const common = { animation: false as const, maintainAspectRatio: false };
      const doughnutOptions = { ...common, cutout: "78%" };
      if (graph.kind === "outcomes") return {
        type: "doughnut",
        data: { labels: ["Correct", "Incorrect"], datasets: [{ data: [graph.correct, graph.incorrect], backgroundColor: [correct, incorrect], borderColor: styles.getPropertyValue("--card").trim(), borderWidth: 3, borderRadius: 6 }] },
        options: doughnutOptions,
      };
      const labels = graph.days.map(({ day }) => formatDay.format(new Date(day)));
      const x = { ticks: { maxTicksLimit: 7, maxRotation: 0, color: label }, grid: { display: false } };
      const y = { beginAtZero: true, ticks: { precision: 0, color: label }, grid: { color: grid } };
      if (graph.kind === "accuracy") return {
        type: "line",
        data: { labels, datasets: [{ label: "Accuracy (%)", data: graph.days.map(({ attempts, correct }) => attempts ? Math.round(correct * 100 / attempts) : null), borderColor: correct, backgroundColor: correct, pointRadius: 4, clip: 6, spanGaps: true }] },
        options: { ...common, scales: { x, y: { ...y, max: 100, ticks: { ...y.ticks, stepSize: 25, callback: (value) => `${value}%` } } } },
      };
      return {
        type: "bar",
        data: { labels, datasets: [
          { label: "Correct", data: graph.days.map(day => day.correct), backgroundColor: correct, borderRadius: 5, maxBarThickness: 34 },
          { label: "Incorrect", data: graph.days.map(day => day.attempts - day.correct), backgroundColor: incorrect, borderRadius: 5, maxBarThickness: 34 },
        ] },
        options: { ...common, interaction: { mode: "index", intersect: false }, scales: { x: { ...x, stacked: true }, y: { ...y, stacked: true } } },
      };
    }
    let chart = new Chart(surface, configuration());
    const observer = new MutationObserver(() => {
      chart.destroy();
      chart = new Chart(surface, configuration());
    });
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => { observer.disconnect(); chart.destroy(); };
  }, [graph]);
  return <canvas ref={canvas} role="img" aria-label={label} />;
}

export function ProgressCharts({ days, correct, total }: { days: ActivityDay[]; correct: number; total: number }) {
  const [range, setRange] = useState(7);
  const router = useRouter();
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") router.refresh(); };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [router]);
  const visible = days.slice(-range);
  const count = visible.reduce((sum, day) => sum + day.attempts, 0);
  return <section className="progress-insights" aria-labelledby="progress-insights-title">
    <header>
      <div><h2 id="progress-insights-title">Study activity</h2><p>{count} {count === 1 ? "answer" : "answers"} in the last {range} days</p></div>
      <div className="progress-range" role="group" aria-label="Activity date range">
        {[7, 30].map(value => <button type="button" key={value} aria-pressed={range === value} onClick={() => setRange(value)}>{value} days</button>)}
      </div>
    </header>
    <div className="progress-graphs">
      <section className="progress-graph"><h3>Answers by day</h3>
        <p className="progress-legend"><span>Correct</span><span>Incorrect</span></p>
        {count ? <div className="progress-canvas"><ProgressChart graph={{ kind: "activity", days: visible }} label="Daily answers by result. Exact values in Daily attempt counts." /></div>
          : <p className="progress-empty">No answers in this period.</p>}
      </section>
      <section className="progress-graph"><h3>Accuracy over time</h3>
        <p>Percent correct on each study day</p>
        {count ? <div className="progress-canvas"><ProgressChart graph={{ kind: "accuracy", days: visible }} label="Daily answer accuracy. Exact values in Daily attempt counts." /></div>
          : <p className="progress-empty">Answer a question to see your accuracy here.</p>}
      </section>
      <section className="progress-graph progress-outcomes"><h3>Answer breakdown</h3><p>All time</p>
        {total ? <>
          <div className="progress-ring">
            <ProgressChart graph={{ kind: "outcomes", correct, incorrect: total - correct }} label="All-time correct and incorrect answers. Exact totals below." />
            <strong aria-hidden="true">{Math.round(correct * 100 / total)}%</strong>
          </div>
          <dl><div><dt>Correct</dt><dd>{correct}</dd></div><div><dt>Incorrect</dt><dd>{total - correct}</dd></div></dl>
        </> : <p className="progress-empty">Your first graded answer will appear here.</p>}
      </section>
    </div>
    {count > 0 && <details><summary>Daily attempt counts</summary>
      <div className="overflow-x-auto"><table aria-label="Daily attempt counts" className="progress-values">
        <thead><tr><th>Day</th><th>Answers</th><th>Correct</th><th>Incorrect</th><th>Accuracy</th></tr></thead>
        <tbody>{visible.map(({ day, attempts, correct }) => <tr key={day}>
          <td>{formatDay.format(new Date(day))}</td><td>{attempts}</td><td>{correct}</td><td>{attempts - correct}</td><td>{attempts ? `${Math.round(100 * correct / attempts)}%` : "—"}</td>
        </tr>)}</tbody>
      </table></div>
    </details>}
  </section>;
}
