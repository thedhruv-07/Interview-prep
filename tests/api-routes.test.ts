import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const auth = vi.hoisted(() => vi.fn());
const getToken = vi.hoisted(() => vi.fn());
const scoreAnswer = vi.hoisted(() => vi.fn());
const discussFeedback = vi.hoisted(() => vi.fn());
const generateQuestions = vi.hoisted(() => vi.fn());
const createServerSupabaseClient = vi.hoisted(() => vi.fn());

vi.mock("@clerk/nextjs/server", () => ({ auth }));
vi.mock("@/lib/ai", () => ({ scoreAnswer, discussFeedback, generateQuestions }));
vi.mock("@/lib/supabase", () => ({ createServerSupabaseClient }));

import { POST as scorePost } from "@/app/api/attempts/score/route";
import { POST as chatPost } from "@/app/api/attempts/chat/route";
import { POST as applicationsPost } from "@/app/api/applications/route";

const post = (url: string, body: unknown) =>
  new NextRequest(`http://localhost${url}`, { method: "POST", body: JSON.stringify(body) });

/** Mimics the supabase-js chain used by the score route: from().insert().select().single(). */
function supabaseReturning(result: { data: unknown; error: { message: string } | null }) {
  const single = vi.fn(async () => result);
  const select = vi.fn(() => ({ single }));
  const insert = vi.fn(() => ({ select }));
  const from = vi.fn(() => ({ insert }));
  createServerSupabaseClient.mockReturnValue({ from });
  return { from, insert };
}

beforeEach(() => {
  vi.resetAllMocks();
  auth.mockResolvedValue({ userId: "user_1", getToken });
  getToken.mockResolvedValue("jwt-token");
});

describe("POST /api/attempts/score", () => {
  const body = { questionId: "q1", questionText: "Why X?", userAnswer: "Because Y." };

  it("returns 401 and never calls the model when signed out", async () => {
    auth.mockResolvedValue({ userId: null, getToken });
    const res = await scorePost(post("/api/attempts/score", body));
    expect(res.status).toBe(401);
    expect(scoreAnswer).not.toHaveBeenCalled();
  });

  it.each([
    ["questionId", { ...body, questionId: "" }],
    ["questionText", { ...body, questionText: undefined }],
    ["userAnswer", { ...body, userAnswer: "" }],
  ])("returns 400 when %s is missing, without spending a model call", async (_name, payload) => {
    const res = await scorePost(post("/api/attempts/score", payload));
    expect(res.status).toBe(400);
    expect(scoreAnswer).not.toHaveBeenCalled();
  });

  it("returns 502 with the reason when scoring fails, and writes nothing to the database", async () => {
    scoreAnswer.mockRejectedValue(new Error("model overloaded"));
    const res = await scorePost(post("/api/attempts/score", body));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("Scoring failed: model overloaded");
    expect(createServerSupabaseClient).not.toHaveBeenCalled();
  });

  it("stores the attempt through the user's own Supabase token and returns the score", async () => {
    scoreAnswer.mockResolvedValue({ score: 64, feedback: "Add numbers.", weak_areas: ["Missing metrics"] });
    const { from, insert } = supabaseReturning({ data: { id: "a1", score: 64 }, error: null });

    const res = await scorePost(post("/api/attempts/score", body));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toMatchObject({ attempt: { id: "a1" }, score: 64, feedback: "Add numbers.", weak_areas: ["Missing metrics"] });
    expect(getToken).toHaveBeenCalledWith({ template: "supabase" }); // RLS depends on the per-user JWT
    expect(createServerSupabaseClient).toHaveBeenCalledWith("jwt-token");
    expect(from).toHaveBeenCalledWith("attempts");
    expect(insert).toHaveBeenCalledWith({
      question_id: "q1",
      user_answer: "Because Y.",
      ai_feedback: "Add numbers.",
      score: 64,
      weak_areas: ["Missing metrics"],
    });
  });

  it("returns 500 when the insert fails", async () => {
    scoreAnswer.mockResolvedValue({ score: 64, feedback: "f", weak_areas: [] });
    supabaseReturning({ data: null, error: { message: "row-level security violation" } });
    const res = await scorePost(post("/api/attempts/score", body));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("row-level security violation");
  });
});

describe("POST /api/attempts/chat", () => {
  const body = {
    questionText: "Why X?",
    userAnswer: "Because Y.",
    feedback: "Add numbers.",
    messages: [{ role: "user", content: "how?" }],
  };

  it("returns 401 when signed out", async () => {
    auth.mockResolvedValue({ userId: null });
    expect((await chatPost(post("/api/attempts/chat", body))).status).toBe(401);
    expect(discussFeedback).not.toHaveBeenCalled();
  });

  it("returns 400 for an empty messages array", async () => {
    const res = await chatPost(post("/api/attempts/chat", { ...body, messages: [] }));
    expect(res.status).toBe(400);
  });

  it("returns the coach reply", async () => {
    discussFeedback.mockResolvedValue("Lead with the result.");
    const res = await chatPost(post("/api/attempts/chat", body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reply: "Lead with the result." });
    expect(discussFeedback).toHaveBeenCalledWith("Why X?", "Because Y.", "Add numbers.", body.messages);
  });

  it("returns 502 when the model call fails", async () => {
    discussFeedback.mockRejectedValue(new Error("boom"));
    const res = await chatPost(post("/api/attempts/chat", body));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("Chat failed: boom");
  });
});

describe("POST /api/applications", () => {
  it("returns 502 and writes nothing when question generation fails", async () => {
    generateQuestions.mockRejectedValue(new Error("overloaded"));
    const res = await applicationsPost(post("/api/applications", { resumeText: "r", jobDescription: "j" }));
    expect(res.status).toBe(502);
    expect(createServerSupabaseClient).not.toHaveBeenCalled(); // no orphan application row
  });
});
