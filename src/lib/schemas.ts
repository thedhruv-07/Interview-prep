import { flattenWeakAreaObject } from "./format-weak-area";


export type QuestionCategory = "technical" | "behavioral" | "system_design";

export const QUESTION_CATEGORIES: readonly QuestionCategory[] = ["technical", "behavioral", "system_design"];

export interface GeneratedQuestion {
  question: string;
  category: QuestionCategory;
  relevance_reason: string;
}

export interface AnswerScore {
  score: number;
  feedback: string;
  weak_areas: string[];
}

export const MAX_WEAK_AREA_LENGTH = 40;
const MAX_WEAK_AREAS = 6;

export class ModelOutputError extends Error {
  constructor(message: string, readonly raw?: string) {
    super(message);
    this.name = "ModelOutputError";
  }
}

function parseJson(text: string): unknown {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(cleaned);
  } catch {
    throw new ModelOutputError("Model returned invalid JSON", text);
  }
}

function normalizeWeakArea(value: unknown): string {
  let s: string;
  if (typeof value === "string") {
    s = value;
  } else if (value && typeof value === "object") {
    s = flattenWeakAreaObject(value);
  } else {
    s = "";
  }
  return s.replace(/[*_`#]/g, "").replace(/\s+/g, " ").trim().slice(0, MAX_WEAK_AREA_LENGTH).trim();
}

export function parseAnswerScore(text: string): AnswerScore {
  const raw = parseJson(text);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ModelOutputError("Score response is not a JSON object", text);
  }
  const obj = raw as Record<string, unknown>;

  if (typeof obj.score !== "number" || !Number.isFinite(obj.score)) {
    throw new ModelOutputError("Score response has no numeric score", text);
  }
  if (typeof obj.feedback !== "string" || obj.feedback.trim() === "") {
    throw new ModelOutputError("Score response has no feedback text", text);
  }
  if (!Array.isArray(obj.weak_areas)) {
    throw new ModelOutputError("Score response has no weak_areas array", text);
  }

  return {
    score: Math.min(100, Math.max(0, Math.round(obj.score))),
    feedback: obj.feedback.trim(),
    weak_areas: obj.weak_areas.map(normalizeWeakArea).filter(Boolean).slice(0, MAX_WEAK_AREAS),
  };
}

export function parseQuestions(text: string): GeneratedQuestion[] {
  const raw = parseJson(text);
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ModelOutputError("Question response is not a non-empty JSON array", text);
  }

  return raw.map((item, i) => {
    if (!item || typeof item !== "object") {
      throw new ModelOutputError(`Question ${i + 1} is not an object`, text);
    }
    const q = item as Record<string, unknown>;
    if (!QUESTION_CATEGORIES.includes(q.category as QuestionCategory)) {
      throw new ModelOutputError(`Question ${i + 1} has an invalid category`, text);
    }
    if (typeof q.question !== "string" || q.question.trim() === "") {
      throw new ModelOutputError(`Question ${i + 1} has no question text`, text);
    }
    if (typeof q.relevance_reason !== "string" || q.relevance_reason.trim() === "") {
      throw new ModelOutputError(`Question ${i + 1} has no relevance_reason`, text);
    }
    return {
      category: q.category as QuestionCategory,
      question: q.question.trim(),
      relevance_reason: q.relevance_reason.trim(),
    };
  });
}
