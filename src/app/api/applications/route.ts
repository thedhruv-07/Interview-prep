import { NextRequest, NextResponse } from "next/server";
import { dbError, requireUser, unauthorized } from "@/lib/api";
import { generateQuestions } from "@/lib/ai";

export async function GET() {
  const user = await requireUser();
  if (!user) return unauthorized();
  const supabase = await user.supabase();

  const userResult = await supabase
    .from("users")
    .select("id")
    .eq("clerk_id", user.userId)
    .maybeSingle();

  if (userResult.error) return dbError(userResult);
  if (!userResult.data) {
    return NextResponse.json({ applications: [] });
  }

  // Pull applications with their questions + attempts nested, so the
  // dashboard can compute per-application average score and weak-area
  // trends without N+1 round trips.
  const result = await supabase
    .from("applications")
    .select(
      `id, company_name, role_title, created_at,
       questions ( id, category, attempts ( score, weak_areas, attempted_at ) )`
    )
    .eq("user_id", userResult.data.id)
    .order("created_at", { ascending: false });

  if (result.error) return dbError(result);

  return NextResponse.json({ applications: result.data });
}

export async function POST(req: NextRequest) {
  const user = await requireUser();
  if (!user) return unauthorized();

  const { resumeText, jobDescription, companyName, roleTitle } = await req.json();

  if (!resumeText || !jobDescription) {
    return NextResponse.json(
      { error: "resumeText and jobDescription are required" },
      { status: 400 }
    );
  }

  // Generate before any DB write, so a model failure can't leave an
  // application row with no questions behind.
  let generated;
  try {
    generated = await generateQuestions(resumeText, jobDescription);
  } catch (e) {
    return NextResponse.json(
      { error: `Question generation failed: ${(e as Error).message}` },
      { status: 502 }
    );
  }

  const supabase = await user.supabase();

  // Ensure a users row exists for this Clerk user (first-time login upsert)
  const userResult = await supabase
    .from("users")
    .upsert({ clerk_id: user.userId }, { onConflict: "clerk_id" })
    .select("id")
    .single();

  if (userResult.error || !userResult.data) return dbError(userResult);

  const appResult = await supabase
    .from("applications")
    .insert({
      user_id: userResult.data.id,
      company_name: companyName ?? null,
      role_title: roleTitle ?? null,
      job_description: jobDescription,
      resume_text: resumeText,
    })
    .select("id")
    .single();

  if (appResult.error || !appResult.data) return dbError(appResult);
  const applicationId = appResult.data.id;

  const rows = generated.map((q, i) => ({
    application_id: applicationId,
    question_text: q.question,
    category: q.category,
    relevance_reason: q.relevance_reason,
    order_rank: i,
  }));

  const qResult = await supabase.from("questions").insert(rows).select("*");

  if (qResult.error) return dbError(qResult);

  return NextResponse.json({ applicationId, questions: qResult.data });
}
