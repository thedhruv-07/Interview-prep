import { NextResponse } from "next/server";
import { dbError, requireUser, unauthorized } from "@/lib/api";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await requireUser();
  if (!user) return unauthorized();

  const { id } = await params;
  const supabase = await user.supabase();

  const result = await supabase
    .from("applications")
    .select(
      `id, company_name, role_title, created_at, resume_text, job_description,
       questions ( id, question_text, category, relevance_reason, order_rank,
         attempts ( id, user_answer, ai_feedback, score, weak_areas, attempted_at ) )`
    )
    .eq("id", id)
    .maybeSingle();

  if (result.error && result.error.code !== "22P02") return dbError(result);
  if (!result.data) {
    return NextResponse.json({ error: "Application not found" }, { status: 404 });
  }

  return NextResponse.json({ application: result.data });
}
