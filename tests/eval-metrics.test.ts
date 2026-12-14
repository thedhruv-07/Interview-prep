import { describe, expect, it } from "vitest";
import {
  checkGeneration,
  hasDuplicateQuestions,
  inBand,
  isActionableFeedback,
  jaccard,
  mean,
  orderingHolds,
  percentile,
  stdev,
  summarizeScoring,
  type ScoringRecord,
} from "../evals/metrics";
import dataset from "../evals/dataset.json";

describe("basic statistics", () => {
  it("computes mean, population stdev and nearest-rank percentiles", () => {
    expect(mean([2, 4, 6])).toBe(4);
    expect(stdev([2, 4, 4, 4, 5, 5, 7, 9])).toBe(2);
    expect(stdev([5])).toBe(0);
    expect(percentile([10, 20, 30, 40, 50], 95)).toBe(50);
    expect(percentile([10, 20, 30, 40, 50], 50)).toBe(30);
    expect(percentile([], 95)).toBeNaN();
  });

  it("checks tier bands inclusively", () => {
    expect(inBand(40, "weak")).toBe(true);
    expect(inBand(41, "weak")).toBe(false);
    expect(inBand(41, "ok")).toBe(true);
    expect(inBand(71, "strong")).toBe(true);
    expect(inBand(70, "strong")).toBe(false);
  });

  it("requires strict strong > ok > weak ordering", () => {
    expect(orderingHolds({ weak: 20, ok: 55, strong: 85 })).toBe(true);
    expect(orderingHolds({ weak: 20, ok: 85, strong: 85 })).toBe(false);
    expect(orderingHolds({ weak: 60, ok: 55, strong: 85 })).toBe(false);
    expect(orderingHolds({ weak: 20, strong: 85 })).toBe(false);
  });
});

const rec = (over: Partial<ScoringRecord> & Pick<ScoringRecord, "id" | "questionId" | "tier">): ScoringRecord => ({
  scores: [],
  feedbacks: [],
  latenciesMs: [],
  schemaFailures: 0,
  apiErrors: 0,
  ...over,
});

describe("summarizeScoring", () => {
  const long = "Point to the exact sentence that is vague and add a concrete number, for example how many users were affected.";
  const records: ScoringRecord[] = [
    rec({ id: "a-weak", questionId: "a", tier: "weak", scores: [20, 24, 22], feedbacks: [long, long, long], latenciesMs: [1000, 1200, 1100] }),
    rec({ id: "a-ok", questionId: "a", tier: "ok", scores: [55, 60, 58], feedbacks: [long] }),
    rec({ id: "a-strong", questionId: "a", tier: "strong", scores: [88, 90, 86], feedbacks: [long] }),
    // question b: model scores the "ok" answer above the "strong" one -> ordering fails
    rec({ id: "b-weak", questionId: "b", tier: "weak", scores: [30], feedbacks: [long] }),
    rec({ id: "b-ok", questionId: "b", tier: "ok", scores: [85], feedbacks: ["Be more confident."] }),
    rec({ id: "b-strong", questionId: "b", tier: "strong", scores: [80], schemaFailures: 1, apiErrors: 1 }),
  ];
  const s = summarizeScoring(records);

  it("counts calls, schema failures and API errors", () => {
    expect(s.schemaFailures).toBe(1);
    expect(s.apiErrors).toBe(1);
    expect(s.calls).toBe(3 + 3 + 3 + 1 + 1 + 1 + 2);
    expect(s.schemaValidity).toBeCloseTo(12 / 13, 5);
  });

  it("measures band accuracy against each answer's tier", () => {
    // in band: a-weak 3/3, a-ok 3/3, a-strong 3/3, b-weak 1/1, b-ok 0/1 (85 is not "ok"), b-strong 1/1 -> 11 of 12
    expect(s.bandAccuracy).toBeCloseTo(11 / 12, 5);
  });

  it("reports tier means, separation and per-question ordering", () => {
    expect(s.tierMeans.weak).toBeCloseTo((20 + 24 + 22 + 30) / 4, 5);
    expect(s.separation).toBeGreaterThan(40);
    expect(s.orderingQuestions).toBe(2);
    expect(s.orderingPassRate).toBe(0.5);
  });

  it("reports consistency only from answers that were run more than once", () => {
    expect(s.meanStdev).toBeCloseTo(
      (stdev([20, 24, 22]) + stdev([55, 60, 58]) + stdev([88, 90, 86])) / 3,
      5
    );
    expect(s.maxRange).toBe(5);
  });

  it("flags generic feedback as not actionable", () => {
    expect(isActionableFeedback(long)).toBe(true);
    expect(isActionableFeedback("Be more confident.")).toBe(false);
    expect(isActionableFeedback("Too short.")).toBe(false);
    expect(s.actionableFeedbackRate).toBeCloseTo(6 / 7, 5);
  });

  it("computes latency stats and handles an empty run", () => {
    expect(s.latencyMeanMs).toBeCloseTo(1100, 5);
    const empty = summarizeScoring([]);
    expect(empty.bandAccuracy).toBeNaN();
    expect(empty.calls).toBe(0);
  });
});

describe("question generation checks", () => {
  const resume = "Built REST APIs in Node.js with MongoDB and a Razorpay payments integration.";
  const jd = "Requires Kubernetes experience and Kafka event streaming at scale.";
  const mk = (i: number, category = "technical", reason = "Resume shows MongoDB but the JD requires Kubernetes.") => ({
    category,
    question: `Distinct question number ${i} about topic${i} and subject${i} details${i}?`,
    relevance_reason: reason,
  });

  it("passes a well-formed, grounded, varied set", () => {
    const qs = Array.from({ length: 10 }, (_, i) => mk(i, i % 2 ? "technical" : "behavioral"));
    const c = checkGeneration(qs, resume, jd);
    expect(c.passed).toBe(true);
    expect(c.groundedReasonRate).toBe(1);
  });

  it("fails on the wrong count, a single category, ungrounded reasons, or duplicates", () => {
    const base = Array.from({ length: 10 }, (_, i) => mk(i, i % 2 ? "technical" : "behavioral"));
    expect(checkGeneration(base.slice(0, 9), resume, jd).passed).toBe(false);
    expect(checkGeneration(base.map((q) => ({ ...q, category: "technical" })), resume, jd).passed).toBe(false);
    expect(checkGeneration(base.map((q) => ({ ...q, relevance_reason: "Generally useful to ask." })), resume, jd).passed).toBe(false);
    const dup = [...base.slice(0, 9), { ...base[0] }];
    expect(checkGeneration(dup, resume, jd).hasDuplicates).toBe(true);
  });

  it("detects near-duplicate questions via word overlap", () => {
    expect(jaccard("How do you design a cache?", "How do you design a cache?")).toBe(1);
    expect(hasDuplicateQuestions(["How do you scale a database?", "Tell me about a conflict with a teammate."])).toBe(false);
    expect(hasDuplicateQuestions(["How would you design the cache layer?", "How would you design the cache layer ?"])).toBe(true);
  });
});

describe("evals/dataset.json", () => {
  it("has three tiers for every scoring question and non-empty text", () => {
    const byQuestion = new Map<string, string[]>();
    for (const item of dataset.scoring) {
      expect(item.question.trim()).not.toBe("");
      expect(item.answer.trim()).not.toBe("");
      byQuestion.set(item.questionId, [...(byQuestion.get(item.questionId) ?? []), item.tier]);
    }
    expect(byQuestion.size).toBeGreaterThanOrEqual(4);
    for (const tiers of byQuestion.values()) expect([...tiers].sort()).toEqual(["ok", "strong", "weak"]);
  });

  it("orders answers by length within each question (strong > ok > weak), a sanity check on the labels", () => {
    const len = (qid: string, tier: string) => dataset.scoring.find((i) => i.questionId === qid && i.tier === tier)!.answer.length;
    for (const qid of new Set(dataset.scoring.map((i) => i.questionId))) {
      expect(len(qid, "strong")).toBeGreaterThan(len(qid, "ok"));
      expect(len(qid, "ok")).toBeGreaterThan(len(qid, "weak"));
    }
  });

  it("has unique ids and generation cases with both documents", () => {
    const ids = [...dataset.scoring.map((i) => i.id), ...dataset.generation.map((i) => i.id)];
    expect(new Set(ids).size).toBe(ids.length);
    for (const g of dataset.generation) {
      expect(g.resume.length).toBeGreaterThan(100);
      expect(g.jobDescription.length).toBeGreaterThan(100);
    }
  });
});
