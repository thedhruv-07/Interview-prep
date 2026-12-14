import { ApiError, GoogleGenAI, Type } from "@google/genai";
import { getPrompts } from "./prompts";
import { parseAnswerScore, parseQuestions, type AnswerScore, type GeneratedQuestion } from "./schemas";

// Types live in schemas.ts (next to the validators); re-exported so existing imports keep working.
export type { AnswerScore, GeneratedQuestion };

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// Free-tier-eligible Flash model. Google renames/retires Flash versions
// periodically — if this starts 404ing, check the model picker at
// aistudio.google.com and swap the string.
export const MODEL = "gemini-2.5-flash";

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

// The free tier gets transient 503 "model overloaded" errors more often
// than paid traffic (lower priority under load). Both callers below hit
// the same model, so retry once here rather than duplicating backoff logic
// in each of them.
async function generateWithRetry(
  params: Parameters<typeof ai.models.generateContent>[0],
  retries = 3
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await ai.models.generateContent(params);
      if (!response.text) throw new Error("No text response from model");
      return response.text;
    } catch (e) {
      const retryable = e instanceof ApiError && RETRYABLE_STATUSES.has(e.status);
      if (!retryable || attempt >= retries) throw e;
      await new Promise((r) => setTimeout(r, 2 ** attempt * 1000)); // 1s, 2s, 4s
    }
  }
}

/**
 * Generates questions anchored to the SPECIFIC gap/overlap between this resume
 * and this JD — not a generic "top 10 interview questions" list. The
 * relevance_reason is what makes this defensible in an interview: it's not
 * just an LLM wrapper, it's targeted retrieval-style reasoning over two
 * documents.
 */
export async function generateQuestions(
  resumeText: string,
  jobDescription: string
): Promise<GeneratedQuestion[]> {
  const text = await generateWithRetry({
    model: MODEL,
    contents: getPrompts().questions(resumeText, jobDescription),
    // thinkingBudget: 0 disables Gemini's default "thinking" pass — without
    // it, the model burns part of maxOutputTokens on internal reasoning
    // before writing the JSON, which was truncating the output mid-string.
    // This task is straightforward extraction, not reasoning-heavy, so no
    // quality loss from skipping it.
    config: {
      responseMimeType: "application/json",
      // A prompt example ("return JSON shaped like...") only shows the
      // model a shape — it doesn't enforce one. responseSchema does, so a
      // field can't drift into some other structure the model decides is
      // more helpful (see scoreAnswer's weak_areas below for exactly that
      // happening).
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            category: { type: Type.STRING, enum: ["technical", "behavioral", "system_design"] },
            question: { type: Type.STRING },
            relevance_reason: { type: Type.STRING },
          },
          required: ["category", "question", "relevance_reason"],
        },
      },
      maxOutputTokens: 2000,
      thinkingConfig: { thinkingBudget: 0 },
    },
  });

  return parseQuestions(text);
}

/**
 * Scores against specificity/evidence, not vibes. The prompt explicitly asks
 * for concrete, actionable feedback rather than generic encouragement —
 * that's the difference between a useful practice tool and a toy.
 */
export async function scoreAnswer(
  question: string,
  userAnswer: string
): Promise<AnswerScore> {
  const text = await generateWithRetry({
    model: MODEL,
    contents: getPrompts().score(question, userAnswer),
    config: {
      responseMimeType: "application/json",
      // weak_areas drifted into an array of {part, improvement} objects
      // without this — the prompt's "point to the exact part... and what
      // to add or cut" line gave the model an implicit two-field shape it
      // ran with, even though the example just above shows plain strings.
      // responseSchema makes "array of strings" load-bearing instead of
      // just suggested. maxLength keeps them short enough to actually
      // work as UI badges — a later run returned full markdown-formatted
      // paragraphs per item without this, breaking the badge layout.
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          score: { type: Type.INTEGER },
          feedback: { type: Type.STRING },
          weak_areas: {
            type: Type.ARRAY,
            items: { type: Type.STRING, maxLength: "40" },
          },
        },
        required: ["score", "feedback", "weak_areas"],
      },
      maxOutputTokens: 1000,
      thinkingConfig: { thinkingBudget: 0 },
    },
  });

  return parseAnswerScore(text);
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

/**
 * Lets the candidate keep discussing one specific scored answer — "why was
 * this weak", "how should I have said this instead" — with the same coach
 * persona that produced the original feedback. Scoped to a single
 * question/answer/feedback triple, not a general-purpose chatbot: the whole
 * point is staying anchored to context the candidate is already looking at.
 */
export async function discussFeedback(
  question: string,
  userAnswer: string,
  feedback: string,
  messages: ChatMessage[]
): Promise<string> {
  const history = messages
    .map((m) => `${m.role === "user" ? "Candidate" : "Coach"}: ${m.content}`)
    .join("\n\n");

  const text = await generateWithRetry({
    model: MODEL,
    contents: getPrompts().discuss(question, userAnswer, feedback, history),
    config: {
      maxOutputTokens: 500,
      thinkingConfig: { thinkingBudget: 0 },
    },
  });

  return text.trim();
}
