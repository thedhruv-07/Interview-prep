import { ApiError, GoogleGenAI, Type } from "@google/genai";
import { getPrompts } from "./prompts";
import { parseAnswerScore, parseQuestions, type AnswerScore, type GeneratedQuestion } from "./schemas";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export const MODEL = "gemini-2.5-flash";

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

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
      await new Promise((r) => setTimeout(r, 2 ** attempt * 1000));
    }
  }
}

export async function generateQuestions(
  resumeText: string,
  jobDescription: string
): Promise<GeneratedQuestion[]> {
  const text = await generateWithRetry({
    model: MODEL,
    contents: getPrompts().questions(resumeText, jobDescription),
    config: {
      responseMimeType: "application/json",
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

export async function scoreAnswer(
  question: string,
  userAnswer: string
): Promise<AnswerScore> {
  const text = await generateWithRetry({
    model: MODEL,
    contents: getPrompts().score(question, userAnswer),
    config: {
      responseMimeType: "application/json",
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
