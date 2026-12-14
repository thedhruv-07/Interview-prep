import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { createServerSupabaseClient } from "./supabase";

/**
 * Signed-in user for an API route, or null. The Supabase client is created
 * lazily so routes that call the model first don't touch the DB when the
 * model fails.
 */
export async function requireUser() {
  const { userId, getToken } = await auth();
  if (!userId) return null;
  return {
    userId,
    supabase: async () => createServerSupabaseClient(await getToken({ template: "supabase" })),
  };
}

export const unauthorized = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 });

/**
 * 500 with an actionable message. supabase-js errors don't always carry a
 * usable `message`: a paused project answers with a Cloudflare HTML page
 * (or an error object with no message at all), which used to surface as a
 * vague "User upsert failed".
 */
export function dbError(result: { error: { message?: string } | null; status?: number }) {
  const message = result.error?.message?.trim();
  const usable = message && !message.startsWith("<");
  return NextResponse.json(
    {
      error: usable
        ? message
        : `Database request failed (HTTP ${result.status ?? "unknown"}). The database may be paused or unreachable.`,
    },
    { status: 500 }
  );
}
