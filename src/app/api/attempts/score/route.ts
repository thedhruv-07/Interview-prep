import { NextRequest, NextResponse } from "next/server";
import { dbError, requireUser, unauthorized } from "@/lib/api";
import { scoreAnswer } from "@/lib/ai";

export async function POST(req: NextRequest) {
  const user = await requireUser();
  if (!user) return unauthorized();

  const { questionId, questionText, userAnswer } = await req.json();

  if (!questionId || !questionText || !userAnswer) {
    return NextResponse.json(
      { error: "questionId, questionText, and userAnswer are required" },
      { status: 400 }
    );
  }

  let result;
  try {
    result = await scoreAnswer(questionText, userAnswer);
  } catch (e) {
    return NextResponse.json(
      { error: `Scoring failed: ${(e as Error).message}` },
      { status: 502 }
    );
  }

  const supabase = await user.supabase();

  const insert = await supabase
    .from("attempts")
    .insert({
      question_id: questionId,
      user_answer: userAnswer,
      ai_feedback: result.feedback,
      score: result.score,
      weak_areas: result.weak_areas,
    })
    .select("*")
    .single();

  if (insert.error) return dbError(insert);

  return NextResponse.json({ attempt: insert.data, ...result });
}
