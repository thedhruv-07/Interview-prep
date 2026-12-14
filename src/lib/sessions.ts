import type { QuestionCategory } from "./schemas";

/** Row shapes as the API routes return them (nested Supabase selects). */
export interface Attempt {
  id?: string;
  user_answer?: string;
  ai_feedback?: string | null;
  score: number | null;
  /** Nullable column; rows scored before validation may also hold non-strings. */
  weak_areas: unknown[] | null;
  attempted_at: string;
}

export interface Question {
  id: string;
  question_text: string;
  category: QuestionCategory;
  relevance_reason: string;
  order_rank: number;
  attempts?: Attempt[];
}

export interface Application {
  id: string;
  company_name: string | null;
  role_title: string | null;
  created_at: string;
  questions: Question[];
}

/** Re-submitting adds a new attempt row and nested rows come back unordered. */
export function latestAttempt(attempts: Attempt[] = []): Attempt | undefined {
  return attempts.reduce<Attempt | undefined>(
    (latest, a) => (!latest || a.attempted_at > latest.attempted_at ? a : latest),
    undefined
  );
}

/** Latest attempt per question: retries replace an answer rather than dilute it. */
export function latestAttempts(apps: Application[]): Attempt[] {
  return apps.flatMap((app) =>
    app.questions.map((q) => latestAttempt(q.attempts)).filter((a): a is Attempt => !!a)
  );
}

export function averageScore(attempts: Attempt[]): number | null {
  const scores = attempts.map((a) => a.score).filter((s): s is number => s !== null);
  if (scores.length === 0) return null;
  return Math.round(scores.reduce((sum, s) => sum + s, 0) / scores.length);
}

export function sessionTitle(app: Pick<Application, "role_title" | "company_name">): string {
  return `${app.role_title ?? "Untitled role"}${app.company_name ? ` — ${app.company_name}` : ""}`;
}
