export const writtenFormats = {
  numeric: "Numerical answer",
  fill_blank: "Fill in the blank",
  short_answer: "Short answer",
  descriptive: "Descriptive answer",
} as const;

export type WrittenInteraction = keyof typeof writtenFormats;

export function isWritten(interaction: string): interaction is WrittenInteraction {
  return Object.hasOwn(writtenFormats, interaction);
}

type Rational = { numerator: bigint; denominator: bigint };

function numericValue(value: string): Rational | null {
  const source = value.trim().replaceAll("−", "-");
  if (source.length > 100) return null;
  const fraction = /^([+-]?\d+)\s*\/\s*(\d+)$/.exec(source);
  if (fraction) {
    const denominator = BigInt(fraction[2]);
    return denominator ? { numerator: BigInt(fraction[1]), denominator } : null;
  }

  const decimal = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d{1,3}))?$/i.exec(source);
  if (!decimal || !(decimal[2] || decimal[3])) return null;
  const digits = decimal[2] + (decimal[3] ?? "");
  const scale = (decimal[3]?.length ?? 0) - Number(decimal[4] ?? 0);
  if (Math.abs(scale) > 300) return null;
  const numerator = BigInt(decimal[1] + digits);
  return scale >= 0
    ? { numerator, denominator: 10n ** BigInt(scale) }
    : { numerator: numerator * 10n ** BigInt(-scale), denominator: 1n };
}

function difference(a: Rational, b: Rational): bigint {
  return a.numerator * b.denominator - b.numerator * a.denominator;
}

function numericBounds(rule: string): [Rational, Rational] | null {
  const interval = /^\[([^,]+),([^,]+)\]$/.exec(rule);
  if (interval) {
    const lower = numericValue(interval[1]);
    const upper = numericValue(interval[2]);
    return lower && upper && difference(upper, lower) >= 0n ? [lower, upper] : null;
  }
  const tolerance = rule.split(/±|\+\/-/);
  const center = numericValue(tolerance[0]);
  if (!center) return null;
  if (tolerance.length === 1) return [center, center];
  const radius = tolerance.length === 2 && numericValue(tolerance[1]);
  if (!radius || radius.numerator < 0n) return null;
  const denominator = center.denominator * radius.denominator;
  const origin = center.numerator * radius.denominator;
  const width = radius.numerator * center.denominator;
  return [{ numerator: origin - width, denominator }, { numerator: origin + width, denominator }];
}

export function normalizeWritten(interaction: WrittenInteraction, value: string) {
  if (interaction === "numeric") {
    const parsed = numericValue(value);
    return parsed ? value.trim() : null;
  }
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase() || null;
}

function alternatives(answer: string) {
  return answer.split("||").map((entry) => entry.trim());
}

export function validWrittenAnswer(interaction: WrittenInteraction, answer: string) {
  if (interaction === "descriptive") return Boolean(normalizeWritten(interaction, answer));
  return alternatives(answer).every((rule) => interaction === "numeric"
    ? Boolean(numericBounds(rule))
    : Boolean(normalizeWritten(interaction, rule)));
}

export function gradeWritten(interaction: WrittenInteraction, answer?: string | null, selection?: string | null) {
  if (interaction === "descriptive" || !selection?.trim()) return null;
  if (!answer || !validWrittenAnswer(interaction, answer)) return false;
  if (interaction === "numeric") {
    const selected = numericValue(selection);
    return selected !== null && alternatives(answer).some((rule) => {
      const bounds = numericBounds(rule);
      return bounds !== null && difference(selected, bounds[0]) >= 0n && difference(selected, bounds[1]) <= 0n;
    });
  }
  const selected = normalizeWritten(interaction, selection);
  return alternatives(answer).some((entry) => normalizeWritten(interaction, entry) === selected);
}
