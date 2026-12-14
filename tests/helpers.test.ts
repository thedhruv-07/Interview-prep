import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchJson } from "../src/lib/fetch-json";
import { formatWeakArea } from "../src/lib/format-weak-area";
import { averageScore, latestAttempt, latestAttempts, sessionTitle } from "../src/lib/sessions";
import { dbError } from "../src/lib/api";

describe("formatWeakArea", () => {
  it("passes strings through", () => {
    expect(formatWeakArea("Missing metrics")).toBe("Missing metrics");
  });

  it("flattens the {part, improvement} shape that once crashed the UI", () => {
    expect(formatWeakArea({ part: "Intro", improvement: "lead with the result" })).toBe("Intro — lead with the result");
    expect(formatWeakArea({ part: "Intro" })).toBe("Intro");
  });

  it("falls back to JSON for unknown objects and String() for everything else", () => {
    expect(formatWeakArea({ other: 1 })).toBe('{"other":1}');
    expect(formatWeakArea(42)).toBe("42");
    expect(formatWeakArea(null)).toBe("null");
  });
});

describe("fetchJson", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const respond = (status: number, body: string) =>
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));

  it("returns parsed JSON on success", async () => {
    respond(200, JSON.stringify({ ok: true }));
    await expect(fetchJson<{ ok: boolean }>("/api/x")).resolves.toEqual({ ok: true });
  });

  it("explains a network failure instead of leaking the raw fetch error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(fetchJson("/api/x")).rejects.toThrow(/Couldn't reach the server/);
  });

  it("surfaces the server's own error message", async () => {
    respond(502, JSON.stringify({ error: "Scoring failed: overloaded" }));
    await expect(fetchJson("/api/x")).rejects.toThrow("Scoring failed: overloaded");
  });

  it("reports the HTTP status when an error response is not JSON (e.g. a platform error page)", async () => {
    respond(504, "<html>Gateway Timeout</html>");
    await expect(fetchJson("/api/x")).rejects.toThrow(/HTTP 504/);
  });

  it("rejects an empty successful body instead of failing with 'Unexpected end of JSON input'", async () => {
    respond(200, "");
    await expect(fetchJson("/api/x")).rejects.toThrow(/empty response \(HTTP 200\)/);
  });
});

describe("session helpers", () => {
  const attempt = (score: number | null, attempted_at: string) => ({ score, weak_areas: [], attempted_at });

  it("latestAttempt picks the newest row regardless of order", () => {
    expect(latestAttempt([attempt(85, "2026-01-01T10:00"), attempt(5, "2026-01-01T11:00"), attempt(40, "2026-01-01T09:00")])?.score).toBe(5);
    expect(latestAttempt([])).toBeUndefined();
    expect(latestAttempt(undefined)).toBeUndefined();
  });

  it("averages only the latest attempt per question, skipping unanswered ones and null scores", () => {
    const app = {
      id: "a", company_name: null, role_title: null, created_at: "",
      questions: [
        { id: "q1", question_text: "", category: "technical" as const, relevance_reason: "", order_rank: 0,
          attempts: [attempt(85, "2026-01-01T10:00"), attempt(5, "2026-01-01T11:00")] },
        { id: "q2", question_text: "", category: "technical" as const, relevance_reason: "", order_rank: 1,
          attempts: [attempt(60, "2026-01-01T10:00")] },
        { id: "q3", question_text: "", category: "technical" as const, relevance_reason: "", order_rank: 2, attempts: [] },
      ],
    };
    const latest = latestAttempts([app]);
    expect(latest).toHaveLength(2);
    expect(averageScore(latest)).toBe(33); // (5 + 60) / 2 rounded
    expect(averageScore([attempt(null, "x")])).toBeNull();
  });

  it("sessionTitle joins role and company", () => {
    expect(sessionTitle({ role_title: "Dev", company_name: "Acme" })).toBe("Dev — Acme");
    expect(sessionTitle({ role_title: null, company_name: null })).toBe("Untitled role");
  });
});

describe("dbError", () => {
  it("passes a real Postgres message through", async () => {
    const res = dbError({ error: { message: "row-level security violation" }, status: 403 });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("row-level security violation");
  });

  it("replaces an HTML or missing message (paused project) with the HTTP status", async () => {
    expect((await dbError({ error: { message: "<!DOCTYPE html>..." }, status: 526 }).json()).error).toMatch(/HTTP 526.*paused/);
    expect((await dbError({ error: {}, status: 526 }).json()).error).toMatch(/HTTP 526/);
  });
});
