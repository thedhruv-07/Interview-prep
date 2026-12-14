import { NextResponse } from "next/server";
import { dbError, requireUser, unauthorized } from "@/lib/api";

// Full detail for one application — question text, relevance reasoning, the
// candidate's actual answer, and full feedback per attempt. The dashboard's
// list route deliberately only pulls score + weak_areas (cheap for an
// N-application list); this route is for the "click a session to see
// everything" detail view and the practice page, so it can afford the
// fuller select.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await requireUser();
  if (!user) return unauthorized();

  const { id } = await params;
  const supabase = await user.supabase();

  // No manual ownership check needed beyond the .eq below — RLS on
  // applications/questions/attempts already scopes every row to the
  // signed-in user's own data (see supabase/schema.sql), so a mismatched id
  // just comes back as zero rows, not another user's data.
  const result = await supabase
    .from("applications")
    .select(
      `id, company_name, role_title, created_at, resume_text, job_description,
       questions ( id, question_text, category, relevance_reason, order_rank,
         attempts ( id, user_answer, ai_feedback, score, weak_areas, attempted_at ) )`
    )
    .eq("id", id)
    .maybeSingle();

  // A malformed (non-uuid) id is a 22P02 from Postgres: same answer as "no such row".
  if (result.error && result.error.code !== "22P02") return dbError(result);
  if (!result.data) {
    return NextResponse.json({ error: "Application not found" }, { status: 404 });
  }

  return NextResponse.json({ application: result.data });
}
