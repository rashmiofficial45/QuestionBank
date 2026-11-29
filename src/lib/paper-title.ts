const separator = /[_]+/g;

export function filenameTitle(name: string) {
  const base = name.replace(/\.pdf$/i, "").replace(separator, " ").trim();
  return (base.replace(/[\s-]+(?:QP|question[\s-]*paper)$/i, "").trim() || base).slice(0, 120);
}

function labeledSubject(cover: string) {
  const match = cover.match(/^subject(?:[ \t]+name)?[ \t]*(?:[:–—-]\s*|\n[ \t]*)([^\n]{1,60})$/im);
  return match?.[1]?.trim() ?? "";
}

const subjects = ["General Studies", "Indian Polity", "Polity", "Geography", "History", "Economics", "Economy",
  "Environment", "Science and Technology", "Current Affairs", "Ethics", "Mathematics", "CSAT"];

export function paperSubject(lines: string[], metadataSubject: unknown, title: string, filename: string) {
  const cover = lines.join("\n").split(/\bI\s*N\s*S\s*T\s*R\s*U\s*C\s*T\s*I\s*O\s*N\s*S\b/i)[0].slice(0, 4000);
  const labeled = labeledSubject(cover);
  if (labeled) return labeled;
  const headings = cover.split("\n").map(line => line.trim().toLowerCase());
  const named = subjects.filter(subject => subject !== "General Studies" && headings.includes(subject.toLowerCase()));
  if (named.length === 1) return named[0];
  if (typeof metadataSubject === "string") {
    const value = metadataSubject.trim();
    if (value.length <= 60 && /^[\p{L}][\p{L} &+/-]*$/u.test(value) && !/^(?:untitled|none|unknown|subject|question paper)$/i.test(value)) return value;
  }
  for (const source of [title, filenameTitle(filename)]) {
    const words = source.replace(/[-_]+/g, " ");
    const matches = subjects.filter(subject => new RegExp("\\b" + subject + "\\b", "i").test(words));
    if (matches.length && matches.every(subject => matches[0].includes(subject))) return matches[0];
  }
  return "";
}

export function coverTitle(lines: string[], metadata: unknown) {
  const cover = lines.join("\n").split(/\bI\s*N\s*S\s*T\s*R\s*U\s*C\s*T\s*I\s*O\s*N\s*S\b/i)[0].slice(0, 4000);
  const subject = labeledSubject(cover);
  const pt = cover.match(/\bPT\s*[-–—:]?\s*(\d(?:[ \t]*\d){0,3})\b/i)?.[1];
  if (subject && pt) return (subject + " PT-" + pt.replace(/\s/g, "").padStart(2, "0")).slice(0, 120);
  const explicit = cover.match(/^(?:paper title|exam title|test title)\s*[:–—-]\s*([^\n]{2,120})$/im)?.[1];
  const exam = cover.match(/^([^\n]{2,80}\s[-–—]\s*test\s*[-–—:]\s*\d{1,8})$/im)?.[1];
  if (explicit || exam) return (explicit || exam)!.trim();
  const title = typeof metadata === "string" ? metadata.trim() : "";
  if (title && title.length <= 120 && !/^(?:untitled|document\d*|microsoft word.*|question paper|scan(?:ned document)?)$/i.test(title)) return title;
  return "";
}
