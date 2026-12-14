
export type Tier = "weak" | "ok" | "strong";

export const TIER_BANDS: Record<Tier, readonly [number, number]> = {
  weak: [0, 40],
  ok: [41, 70],
  strong: [71, 100],
};

export const mean = (xs: number[]): number => (xs.length === 0 ? NaN : xs.reduce((a, b) => a + b, 0) / xs.length);

export function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
}

export function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return NaN;
  const sorted = [...xs].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

export function inBand(score: number, tier: Tier): boolean {
  const [lo, hi] = TIER_BANDS[tier];
  return score >= lo && score <= hi;
}

export function orderingHolds(means: Partial<Record<Tier, number>>): boolean {
  const { weak, ok, strong } = means;
  if (weak === undefined || ok === undefined || strong === undefined) return false;
  return strong > ok && ok > weak;
}


export interface ScoringRecord {
  id: string;
  questionId: string;
  tier: Tier;
  scores: number[];
  feedbacks: string[];
  latenciesMs: number[];
  schemaFailures: number;
  apiErrors: number;
}

const GENERIC_FEEDBACK = [/be more confident/i, /keep (it )?up/i, /great job/i, /good answer overall/i];

export function isActionableFeedback(feedback: string): boolean {
  return feedback.trim().length >= 80 && !GENERIC_FEEDBACK.some((re) => re.test(feedback));
}

export interface ScoringSummary {
  calls: number;
  apiErrors: number;
  schemaFailures: number;
  schemaValidity: number;
  bandAccuracy: number;
  tierMeans: Partial<Record<Tier, number>>;
  separation: number;
  orderingPassRate: number;
  orderingQuestions: number;
  meanStdev: number;
  maxRange: number;
  actionableFeedbackRate: number;
  latencyMeanMs: number;
  latencyP95Ms: number;
}

export function summarizeScoring(records: ScoringRecord[]): ScoringSummary {
  const apiErrors = records.reduce((n, r) => n + r.apiErrors, 0);
  const schemaFailures = records.reduce((n, r) => n + r.schemaFailures, 0);
  const allScores = records.flatMap((r) => r.scores);
  const calls = allScores.length + apiErrors + schemaFailures;

  const inBandCount = records.reduce((n, r) => n + r.scores.filter((s) => inBand(s, r.tier)).length, 0);

  const tierMeans: Partial<Record<Tier, number>> = {};
  for (const tier of ["weak", "ok", "strong"] as const) {
    const scores = records.filter((r) => r.tier === tier).flatMap((r) => r.scores);
    if (scores.length > 0) tierMeans[tier] = mean(scores);
  }

  const questionIds = [...new Set(records.map((r) => r.questionId))];
  let orderingPass = 0;
  for (const qid of questionIds) {
    const means: Partial<Record<Tier, number>> = {};
    for (const tier of ["weak", "ok", "strong"] as const) {
      const scores = records.filter((r) => r.questionId === qid && r.tier === tier).flatMap((r) => r.scores);
      if (scores.length > 0) means[tier] = mean(scores);
    }
    if (orderingHolds(means)) orderingPass += 1;
  }

  const perAnswer = records.filter((r) => r.scores.length >= 2);
  const feedbacks = records.flatMap((r) => r.feedbacks);
  const latencies = records.flatMap((r) => r.latenciesMs);

  return {
    calls,
    apiErrors,
    schemaFailures,
    schemaValidity: allScores.length + schemaFailures === 0 ? NaN : allScores.length / (allScores.length + schemaFailures),
    bandAccuracy: allScores.length === 0 ? NaN : inBandCount / allScores.length,
    tierMeans,
    separation: (tierMeans.strong ?? NaN) - (tierMeans.weak ?? NaN),
    orderingPassRate: questionIds.length === 0 ? NaN : orderingPass / questionIds.length,
    orderingQuestions: questionIds.length,
    meanStdev: perAnswer.length === 0 ? NaN : mean(perAnswer.map((r) => stdev(r.scores))),
    maxRange: perAnswer.length === 0 ? NaN : Math.max(...perAnswer.map((r) => Math.max(...r.scores) - Math.min(...r.scores))),
    actionableFeedbackRate: feedbacks.length === 0 ? NaN : feedbacks.filter(isActionableFeedback).length / feedbacks.length,
    latencyMeanMs: mean(latencies),
    latencyP95Ms: percentile(latencies, 95),
  };
}


const STOPWORDS = new Set(
  "about above after again also another because before being between could does doing during each every from have having into more most only other over same should since some such than that their them then there these they this those through under until very were what when where which while who whom will with would your yours".split(
    " "
  )
);

const words = (text: string): string[] => text.toLowerCase().match(/[a-z0-9+#.]+/g) ?? [];

export function distinctiveTokens(text: string): Set<string> {
  return new Set(words(text).filter((w) => w.length >= 5 && !STOPWORDS.has(w)));
}

export function jaccard(a: string, b: string): number {
  const sa = new Set(words(a));
  const sb = new Set(words(b));
  if (sa.size === 0 && sb.size === 0) return 1;
  let shared = 0;
  for (const w of sa) if (sb.has(w)) shared += 1;
  return shared / (sa.size + sb.size - shared);
}

export function hasDuplicateQuestions(questions: string[], threshold = 0.8): boolean {
  for (let i = 0; i < questions.length; i++) {
    for (let j = i + 1; j < questions.length; j++) {
      if (jaccard(questions[i], questions[j]) >= threshold) return true;
    }
  }
  return false;
}

export interface GenerationCheck {
  count: number;
  hasExpectedCount: boolean;
  categories: string[];
  hasCategoryMix: boolean;
  groundedReasonRate: number;
  hasDuplicates: boolean;
  passed: boolean;
}

export function checkGeneration(
  questions: Array<{ category: string; question: string; relevance_reason: string }>,
  resume: string,
  jobDescription: string,
  expectedCount = 10
): GenerationCheck {
  const source = new Set([...distinctiveTokens(resume), ...distinctiveTokens(jobDescription)]);
  const grounded = questions.filter((q) => [...distinctiveTokens(q.relevance_reason)].some((t) => source.has(t))).length;
  const categories = [...new Set(questions.map((q) => q.category))];

  const hasExpectedCount = questions.length === expectedCount;
  const hasCategoryMix = categories.length >= 2;
  const groundedReasonRate = questions.length === 0 ? 0 : grounded / questions.length;
  const hasDuplicates = hasDuplicateQuestions(questions.map((q) => q.question));

  return {
    count: questions.length,
    hasExpectedCount,
    categories,
    hasCategoryMix,
    groundedReasonRate,
    hasDuplicates,
    passed: hasExpectedCount && hasCategoryMix && groundedReasonRate >= 0.8 && !hasDuplicates,
  };
}
