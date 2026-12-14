/**
 * Live eval harness: runs the app's real scoreAnswer / generateQuestions code
 * (same prompts, schema, retry and validation) against evals/dataset.json and
 * reports measurable quality numbers.
 *
 *   npm run eval                       # current PROMPT_VERSION (default v1)
 *   PROMPT_VERSION=v2 npm run eval     # measure a candidate prompt
 *   npm run eval:compare               # side-by-side table of the latest run per version
 *
 * Options:  --runs N (default 3, repeats per answer for the consistency metric)
 *           --only scoring|generation
 * Env:      GEMINI_API_KEY (loaded from .env.local by the npm script)
 *           EVAL_DELAY_MS  (pause between calls, default 6500: stays under the free tier's ~10 requests/minute)
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MODEL, generateQuestions, scoreAnswer } from "../src/lib/ai";
import { DEFAULT_PROMPT_VERSION, getPrompts } from "../src/lib/prompts";
import { ModelOutputError } from "../src/lib/schemas";
import {
  TIER_BANDS,
  checkGeneration,
  summarizeScoring,
  type GenerationCheck,
  type ScoringRecord,
  type ScoringSummary,
  type Tier,
} from "./metrics";

interface Dataset {
  scoring: Array<{ id: string; questionId: string; tier: Tier; question: string; answer: string }>;
  generation: Array<{ id: string; resume: string; jobDescription: string }>;
}

interface GenerationResult {
  id: string;
  error?: string;
  check?: GenerationCheck;
}

interface EvalResult {
  version: string;
  model: string;
  date: string;
  runs: number;
  scoring?: { summary: ScoringSummary; records: ScoringRecord[] };
  generation?: GenerationResult[];
}

const RESULTS_DIR = join("evals", "results");
const delayMs = Number(process.env.EVAL_DELAY_MS ?? 6500);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const pct = (x: number) => (Number.isNaN(x) ? "n/a" : `${(x * 100).toFixed(0)}%`);
const num = (x: number, digits = 1) => (Number.isNaN(x) ? "n/a" : x.toFixed(digits));

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = Date.now();
  const value = await fn();
  return { value, ms: Date.now() - start };
}

async function runScoring(dataset: Dataset, runs: number): Promise<ScoringRecord[]> {
  const records: ScoringRecord[] = [];
  let first = true;
  for (const item of dataset.scoring) {
    const record: ScoringRecord = {
      id: item.id,
      questionId: item.questionId,
      tier: item.tier,
      scores: [],
      feedbacks: [],
      latenciesMs: [],
      schemaFailures: 0,
      apiErrors: 0,
    };
    for (let run = 1; run <= runs; run++) {
      if (!first) await sleep(delayMs);
      first = false;
      try {
        const { value, ms } = await timed(() => scoreAnswer(item.question, item.answer));
        record.scores.push(value.score);
        record.feedbacks.push(value.feedback);
        record.latenciesMs.push(ms);
        console.error(`  ${item.id} run ${run}/${runs}: ${value.score} (${ms} ms)`);
      } catch (e) {
        if (e instanceof ModelOutputError) record.schemaFailures += 1;
        else record.apiErrors += 1;
        console.error(`  ${item.id} run ${run}/${runs}: ${e instanceof ModelOutputError ? "schema failure" : "API error"}: ${(e as Error).message}`);
      }
    }
    records.push(record);
  }
  return records;
}

async function runGeneration(dataset: Dataset): Promise<GenerationResult[]> {
  const results: GenerationResult[] = [];
  for (const item of dataset.generation) {
    await sleep(delayMs);
    try {
      const questions = await generateQuestions(item.resume, item.jobDescription);
      const check = checkGeneration(questions, item.resume, item.jobDescription);
      results.push({ id: item.id, check });
      console.error(`  ${item.id}: ${check.passed ? "pass" : "FAIL"} (${check.count} questions, ${pct(check.groundedReasonRate)} grounded)`);
    } catch (e) {
      results.push({ id: item.id, error: (e as Error).message });
      console.error(`  ${item.id}: error: ${(e as Error).message}`);
    }
  }
  return results;
}

function renderReport(r: EvalResult): string {
  const lines = [
    `# Eval results: prompt ${r.version}`,
    ``,
    `Model \`${r.model}\` · ${r.date} · ${r.runs} runs per answer`,
    ``,
  ];

  if (r.scoring) {
    const s = r.scoring.summary;
    lines.push(
      `## Answer scoring`,
      ``,
      `| Metric | Value |`,
      `|---|---|`,
      `| Calls (ok / schema failures / API errors) | ${s.calls - s.schemaFailures - s.apiErrors} / ${s.schemaFailures} / ${s.apiErrors} |`,
      `| Schema validity | ${pct(s.schemaValidity)} |`,
      `| Score inside expected tier band | ${pct(s.bandAccuracy)} |`,
      `| Mean score weak / ok / strong | ${num(s.tierMeans.weak ?? NaN)} / ${num(s.tierMeans.ok ?? NaN)} / ${num(s.tierMeans.strong ?? NaN)} |`,
      `| Separation (strong − weak) | ${num(s.separation)} |`,
      `| Questions where strong > ok > weak | ${pct(s.orderingPassRate)} (${s.orderingQuestions} questions) |`,
      `| Consistency: mean std-dev across runs (lower is better) | ${num(s.meanStdev)} |`,
      `| Largest score spread on one answer | ${num(s.maxRange, 0)} |`,
      `| Actionable feedback | ${pct(s.actionableFeedbackRate)} |`,
      `| Latency mean / p95 | ${num(s.latencyMeanMs, 0)} ms / ${num(s.latencyP95Ms, 0)} ms |`,
      ``,
      `Expected bands: weak ${TIER_BANDS.weak.join("–")}, ok ${TIER_BANDS.ok.join("–")}, strong ${TIER_BANDS.strong.join("–")}.`,
      ``,
      `| Answer | Scores |`,
      `|---|---|`,
      ...r.scoring.records.map((rec) => `| ${rec.id} | ${rec.scores.join(", ") || "none"} |`),
      ``
    );
  }

  if (r.generation) {
    lines.push(`## Question generation`, ``, `| Case | Result | Questions | Category mix | Grounded reasons | Duplicates |`, `|---|---|---|---|---|---|`);
    for (const g of r.generation) {
      if (g.error || !g.check) {
        lines.push(`| ${g.id} | error | - | - | - | ${g.error ?? ""} |`);
        continue;
      }
      const c = g.check;
      lines.push(`| ${g.id} | ${c.passed ? "pass" : "FAIL"} | ${c.count} | ${c.categories.join(", ")} | ${pct(c.groundedReasonRate)} | ${c.hasDuplicates ? "yes" : "no"} |`);
    }
    lines.push(``);
  }
  return lines.join("\n");
}

function printComparison(): void {
  if (!existsSync(RESULTS_DIR)) {
    console.log("No results yet. Run `npm run eval` first (and `PROMPT_VERSION=v2 npm run eval` for a candidate).");
    return;
  }
  const results = readdirSync(RESULTS_DIR)
    .filter((f) => /^latest-.*\.json$/.test(f))
    .map((f) => JSON.parse(readFileSync(join(RESULTS_DIR, f), "utf8")) as EvalResult)
    .filter((r) => r.scoring)
    .sort((a, b) => a.version.localeCompare(b.version));

  if (results.length < 2) {
    console.log(`Need results for at least two prompt versions to compare (found ${results.length}).`);
    return;
  }

  const rows: Array<[string, (s: ScoringSummary) => string]> = [
    ["Schema validity", (s) => pct(s.schemaValidity)],
    ["Score inside expected band", (s) => pct(s.bandAccuracy)],
    ["Separation (strong − weak)", (s) => num(s.separation)],
    ["Strong > ok > weak (per question)", (s) => pct(s.orderingPassRate)],
    ["Consistency: mean std-dev (lower better)", (s) => num(s.meanStdev)],
    ["Largest spread on one answer (lower better)", (s) => num(s.maxRange, 0)],
    ["Actionable feedback", (s) => pct(s.actionableFeedbackRate)],
    ["Latency p95 (ms)", (s) => num(s.latencyP95Ms, 0)],
  ];

  const header = `| Metric | ${results.map((r) => `${r.version} (${r.date.slice(0, 10)})`).join(" | ")} |`;
  const sep = `|---|${results.map(() => "---").join("|")}|`;
  console.log([header, sep, ...rows.map(([label, f]) => `| ${label} | ${results.map((r) => f(r.scoring!.summary)).join(" | ")} |`)].join("\n"));
}

async function main() {
  if (process.argv.includes("--compare")) return printComparison();

  const version = process.env.PROMPT_VERSION || DEFAULT_PROMPT_VERSION;
  getPrompts(version); // fail fast on an unknown version

  if (!process.env.GEMINI_API_KEY) {
    console.error("GEMINI_API_KEY is not set. Put it in .env.local (the npm script loads it) and run `npm run eval`.");
    process.exit(1);
  }

  const runs = Math.max(1, Number(argValue("--runs") ?? 3));
  const only = argValue("--only");
  const dataset = JSON.parse(readFileSync(join("evals", "dataset.json"), "utf8")) as Dataset;

  const result: EvalResult = { version, model: MODEL, date: new Date().toISOString(), runs };
  const total = (only === "generation" ? 0 : dataset.scoring.length * runs) + (only === "scoring" ? 0 : dataset.generation.length);
  console.error(`Prompt ${version} · ${MODEL} · ~${total} calls, ${delayMs} ms apart (≈${Math.round((total * delayMs) / 60000)} min)`);

  if (only !== "generation") {
    console.error("Scoring…");
    const records = await runScoring(dataset, runs);
    result.scoring = { summary: summarizeScoring(records), records };
  }
  if (only !== "scoring") {
    console.error("Question generation…");
    result.generation = await runGeneration(dataset);
  }

  mkdirSync(RESULTS_DIR, { recursive: true });
  const report = renderReport(result);
  writeFileSync(join(RESULTS_DIR, `latest-${version}.json`), JSON.stringify(result, null, 2));
  writeFileSync(join(RESULTS_DIR, `latest-${version}.md`), report);
  console.log(report);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
