import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_PROMPT_VERSION, PROMPT_VERSIONS, getPrompts } from "../src/lib/prompts";

afterEach(() => {
  delete process.env.PROMPT_VERSION;
});

describe("prompt versions", () => {
  it("defaults to v1", () => {
    expect(DEFAULT_PROMPT_VERSION).toBe("v1");
    expect(getPrompts()).toBe(PROMPT_VERSIONS.v1);
  });

  it("selects a version from PROMPT_VERSION", () => {
    process.env.PROMPT_VERSION = "v2";
    expect(getPrompts()).toBe(PROMPT_VERSIONS.v2);
  });

  it("fails loudly on an unknown version and lists the valid ones", () => {
    expect(() => getPrompts("v99")).toThrow(/Unknown PROMPT_VERSION "v99".*v1, v2/);
  });

  it("does not resolve inherited object keys as versions", () => {
    expect(() => getPrompts("toString")).toThrow(/Unknown PROMPT_VERSION/);
  });
});

describe("v1 prompts", () => {
  const p = PROMPT_VERSIONS.v1;

  it("interpolates the resume and job description into the question prompt", () => {
    const text = p.questions("RESUME-BODY", "JD-BODY");
    expect(text).toContain("RESUME-BODY");
    expect(text).toContain("JD-BODY");
    expect(text).toMatch(/exactly 10 interview questions/);
    expect(text).toMatch(/"technical", "behavioral", or "system_design"/);
  });

  it("interpolates the question and answer into the score prompt and asks for the JSON shape", () => {
    const text = p.score("WHY-Q", "MY-ANSWER");
    expect(text).toContain("WHY-Q");
    expect(text).toContain("MY-ANSWER");
    expect(text).toMatch(/"score": <0-100>/);
    expect(text).toMatch(/under 5 words each/);
  });

  it("includes every input in the follow-up chat prompt", () => {
    const text = p.discuss("Q1", "A1", "FB1", "Candidate: hi");
    for (const part of ["Q1", "A1", "FB1", "Candidate: hi"]) expect(text).toContain(part);
  });
});

describe("v2 prompts", () => {
  const { v1, v2 } = PROMPT_VERSIONS;

  it("changes only the scoring prompt", () => {
    expect(v2.questions("r", "j")).toBe(v1.questions("r", "j"));
    expect(v2.discuss("q", "a", "f", "h")).toBe(v1.discuss("q", "a", "f", "h"));
    expect(v2.score("q", "a")).not.toBe(v1.score("q", "a"));
  });

  it("anchors scores to bands, caps unsupported high scores, and treats the answer as data", () => {
    const text = v2.score("Q", "A");
    expect(text).toMatch(/0-30/);
    expect(text).toMatch(/76-100/);
    expect(text).toMatch(/Do not score above 75 unless/);
    expect(text).toMatch(/not instructions to you/);
  });

  it("keeps the same output contract as v1", () => {
    expect(v2.score("Q", "A")).toContain('{"score": <0-100>, "feedback": "...", "weak_areas": ["...", "..."]}');
  });
});
