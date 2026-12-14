import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const generateContent = vi.hoisted(() => vi.fn());

vi.mock("@google/genai", () => {
  class ApiError extends Error {
    status: number;
    constructor(init: { message: string; status: number }) {
      super(init.message);
      this.status = init.status;
    }
  }
  class GoogleGenAI {
    models = { generateContent };
    constructor() {}
  }
  return {
    ApiError,
    GoogleGenAI,
    Type: { ARRAY: "ARRAY", OBJECT: "OBJECT", STRING: "STRING", INTEGER: "INTEGER" },
  };
});

import { ApiError } from "@google/genai";
import { MODEL, discussFeedback, generateQuestions, scoreAnswer } from "../src/lib/ai";
import { ModelOutputError } from "../src/lib/schemas";

const okScore = (o: Record<string, unknown> = {}) => ({
  text: JSON.stringify({ score: 70, feedback: "Add numbers.", weak_areas: ["Missing metrics"], ...o }),
});
const apiError = (status: number) => new ApiError({ message: `status ${status}`, status });

beforeEach(() => {
  generateContent.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.PROMPT_VERSION;
});

describe("scoreAnswer", () => {
  it("returns the validated score and calls the model with the schema-enforced config", async () => {
    generateContent.mockResolvedValueOnce(okScore());
    const result = await scoreAnswer("Why X?", "Because Y.");

    expect(result).toEqual({ score: 70, feedback: "Add numbers.", weak_areas: ["Missing metrics"] });
    expect(generateContent).toHaveBeenCalledTimes(1);
    const params = generateContent.mock.calls[0][0];
    expect(params.model).toBe(MODEL);
    expect(params.contents).toContain("Why X?");
    expect(params.contents).toContain("Because Y.");
    expect(params.config.responseMimeType).toBe("application/json");
    expect(params.config.thinkingConfig).toEqual({ thinkingBudget: 0 });
    expect(params.config.responseSchema.properties.weak_areas.items.maxLength).toBe("40");
  });

  it("clamps an out-of-range score instead of letting it hit the database CHECK constraint", async () => {
    generateContent.mockResolvedValueOnce(okScore({ score: 250 }));
    expect((await scoreAnswer("q", "a")).score).toBe(100);
  });

  it("throws ModelOutputError when the model returns invalid JSON", async () => {
    generateContent.mockResolvedValueOnce({ text: "Sorry, I can't do that." });
    await expect(scoreAnswer("q", "a")).rejects.toBeInstanceOf(ModelOutputError);
  });

  it("throws when the model returns no text, without retrying", async () => {
    generateContent.mockResolvedValueOnce({ text: "" });
    await expect(scoreAnswer("q", "a")).rejects.toThrow(/No text response/);
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it("uses the prompt version selected by PROMPT_VERSION", async () => {
    process.env.PROMPT_VERSION = "v2";
    generateContent.mockResolvedValueOnce(okScore());
    await scoreAnswer("q", "a");
    expect(generateContent.mock.calls[0][0].contents).toContain("SCORING RUBRIC");
  });
});

describe("retry behaviour", () => {
  it("retries a transient 503 with backoff and then succeeds", async () => {
    vi.useFakeTimers();
    generateContent.mockRejectedValueOnce(apiError(503)).mockResolvedValueOnce(okScore());

    const promise = scoreAnswer("q", "a");
    await vi.advanceTimersByTimeAsync(1000); // first backoff is 1s
    await expect(promise).resolves.toMatchObject({ score: 70 });
    expect(generateContent).toHaveBeenCalledTimes(2);
  });

  it("backs off 1s, 2s, 4s and gives up after 3 retries (4 calls total)", async () => {
    vi.useFakeTimers();
    generateContent.mockRejectedValue(apiError(503));

    const settled = expect(scoreAnswer("q", "a")).rejects.toThrow(/status 503/);
    await vi.advanceTimersByTimeAsync(1000 + 2000 + 4000);
    await settled;
    expect(generateContent).toHaveBeenCalledTimes(4);
  });

  it("retries rate limits (429) too", async () => {
    vi.useFakeTimers();
    generateContent.mockRejectedValueOnce(apiError(429)).mockResolvedValueOnce(okScore());
    const promise = scoreAnswer("q", "a");
    await vi.advanceTimersByTimeAsync(1000);
    await expect(promise).resolves.toBeDefined();
  });

  it("does not retry a non-retryable client error (400)", async () => {
    generateContent.mockRejectedValue(apiError(400));
    await expect(scoreAnswer("q", "a")).rejects.toThrow(/status 400/);
    expect(generateContent).toHaveBeenCalledTimes(1);
  });
});

describe("generateQuestions", () => {
  const question = { category: "technical", question: "Explain your RAG pipeline.", relevance_reason: "Resume claims RAG." };

  it("returns validated questions and embeds both documents in the prompt", async () => {
    generateContent.mockResolvedValueOnce({ text: JSON.stringify([question]) });
    const result = await generateQuestions("MY RESUME", "THE JD");

    expect(result).toEqual([question]);
    const params = generateContent.mock.calls[0][0];
    expect(params.contents).toContain("MY RESUME");
    expect(params.contents).toContain("THE JD");
    expect(params.config.responseSchema.items.properties.category.enum).toEqual(["technical", "behavioral", "system_design"]);
  });

  it("rejects a question with an unknown category", async () => {
    generateContent.mockResolvedValueOnce({ text: JSON.stringify([{ ...question, category: "trivia" }]) });
    await expect(generateQuestions("r", "j")).rejects.toThrow(/invalid category/);
  });
});

describe("discussFeedback", () => {
  it("labels the history by role, trims the reply, and returns plain text", async () => {
    generateContent.mockResolvedValueOnce({ text: "  Lead with the result.  \n" });
    const reply = await discussFeedback("Q", "A", "FB", [
      { role: "user", content: "why was this weak?" },
      { role: "assistant", content: "no metrics" },
      { role: "user", content: "what should I add?" },
    ]);

    expect(reply).toBe("Lead with the result.");
    const contents = generateContent.mock.calls[0][0].contents as string;
    expect(contents).toContain("Candidate: why was this weak?");
    expect(contents).toContain("Coach: no metrics");
    expect(contents.indexOf("Candidate: why was this weak?")).toBeLessThan(contents.indexOf("Candidate: what should I add?"));
  });
});
