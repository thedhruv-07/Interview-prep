import { NextRequest, NextResponse } from "next/server";
import { requireUser, unauthorized } from "@/lib/api";
import { discussFeedback, type ChatMessage } from "@/lib/ai";

// Ephemeral, per-question follow-up chat about a scored answer — no DB
// write. The whole conversation (question/answer/feedback + message history)
// round-trips from the client each call.
export async function POST(req: NextRequest) {
  if (!(await requireUser())) return unauthorized();

  const { questionText, userAnswer, feedback, messages } = await req.json();

  if (
    !questionText ||
    !userAnswer ||
    !feedback ||
    !Array.isArray(messages) ||
    messages.length === 0
  ) {
    return NextResponse.json(
      { error: "questionText, userAnswer, feedback, and a non-empty messages array are required" },
      { status: 400 }
    );
  }

  try {
    const reply = await discussFeedback(
      questionText,
      userAnswer,
      feedback,
      messages as ChatMessage[]
    );
    return NextResponse.json({ reply });
  } catch (e) {
    return NextResponse.json(
      { error: `Chat failed: ${(e as Error).message}` },
      { status: 502 }
    );
  }
}
