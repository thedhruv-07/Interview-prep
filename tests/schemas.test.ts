import { describe, expect, it } from "vitest";
import {
  MAX_WEAK_AREA_LENGTH,
  ModelOutputError,
  parseAnswerScore,
  parseQuestions,
} from "../src/lib/schemas";

const scoreJson = (o: unknown) => JSON.stringify(o);

describe("parseAnswerScore", () => {
  it("accepts a well-formed response", () => {
    const r = parseAnswerScore(scoreJson({ score: 72, feedback: "Add a metric.", weak_areas: ["Missing metrics"] }));
    expect(r).toEqual({ score: 72, feedback: "Add a metric.", weak_areas: ["Missing metrics"] });
  });

  it("clamps scores into 0-100 and rounds (attempts.score has a CHECK 0..100 constraint)", () => {
    expect(parseAnswerScore(scoreJson({ score: 130, feedback: "x", weak_areas: [] })).score).toBe(100);
    expect(parseAnswerScore(scoreJson({ score: -5, feedback: "x", weak_areas: [] })).score).toBe(0);
    expect(parseAnswerScore(scoreJson({ score: 71.6, feedback: "x", weak_areas: [] })).score).toBe(72);
  });

  it("rejects a missing or non-numeric score", () => {
    expect(() => parseAnswerScore(scoreJson({ feedback: "x", weak_areas: [] }))).toThrow(ModelOutputError);
    expect(() => parseAnswerScore(scoreJson({ score: "80", feedback: "x", weak_areas: [] }))).toThrow(/numeric score/);
  });

  it("rejects missing feedback or weak_areas", () => {
    expect(() => parseAnswerScore(scoreJson({ score: 50, feedback: "  ", weak_areas: [] }))).toThrow(/feedback/);
    expect(() => parseAnswerScore(scoreJson({ score: 50, feedback: "x" }))).toThrow(/weak_areas/);
  });

  it("strips markdown from weak_areas and caps their length (they render as UI badges)", () => {
    const long = "A".repeat(100);
    const r = parseAnswerScore(scoreJson({ score: 50, feedback: "x", weak_areas: ["**Vague** on specifics", "## Heading", long] }));
    expect(r.weak_areas[0]).toBe("Vague on specifics");
    expect(r.weak_areas[1]).toBe("Heading");
    expect(r.weak_areas[2]).toHaveLength(MAX_WEAK_AREA_LENGTH);
  });

  it("flattens the {part, improvement} object shape that once crashed the UI", () => {
    const r = parseAnswerScore(
      scoreJson({ score: 50, feedback: "x", weak_areas: [{ part: "Intro", improvement: "state the result first" }] })
    );
    expect(r.weak_areas).toEqual(["Intro — state the result first"]);
  });

  it("drops empty labels and limits how many are kept", () => {
    const r = parseAnswerScore(scoreJson({ score: 50, feedback: "x", weak_areas: ["", "  ", "a", "b", "c", "d", "e", "f", "g", "h"] }));
    expect(r.weak_areas).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("raises ModelOutputError carrying the raw text for invalid JSON, and tolerates a code fence", () => {
    expect(() => parseAnswerScore("not json")).toThrow(ModelOutputError);
    try {
      parseAnswerScore("not json");
    } catch (e) {
      expect((e as ModelOutputError).raw).toBe("not json");
    }
    const fenced = "```json\n" + scoreJson({ score: 60, feedback: "ok", weak_areas: [] }) + "\n```";
    expect(parseAnswerScore(fenced).score).toBe(60);
  });

  it("rejects non-object JSON", () => {
    expect(() => parseAnswerScore("[1,2]")).toThrow(/not a JSON object/);
    expect(() => parseAnswerScore("null")).toThrow(ModelOutputError);
  });
});

describe("parseQuestions", () => {
  const good = { category: "technical", question: " How did you design X? ", relevance_reason: "Resume claims X." };

  it("accepts and trims valid questions", () => {
    expect(parseQuestions(JSON.stringify([good]))).toEqual([
      { category: "technical", question: "How did you design X?", relevance_reason: "Resume claims X." },
    ]);
  });

  it("rejects an empty array or a non-array", () => {
    expect(() => parseQuestions("[]")).toThrow(/non-empty/);
    expect(() => parseQuestions('{"a":1}')).toThrow(/non-empty/);
  });

  it("rejects an invalid category, naming the offending item", () => {
    expect(() => parseQuestions(JSON.stringify([good, { ...good, category: "trivia" }]))).toThrow(/Question 2 has an invalid category/);
  });

  it("rejects missing question text or relevance_reason", () => {
    expect(() => parseQuestions(JSON.stringify([{ ...good, question: "" }]))).toThrow(/no question text/);
    expect(() => parseQuestions(JSON.stringify([{ ...good, relevance_reason: undefined }]))).toThrow(/relevance_reason/);
  });

  it("rejects non-object items", () => {
    expect(() => parseQuestions(JSON.stringify(["a string"]))).toThrow(/not an object/);
  });
});
