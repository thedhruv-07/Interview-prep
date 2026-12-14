import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { createServerSupabaseClient } from "./supabase";

export async function requireUser() {
  const { userId, getToken } = await auth();
  if (!userId) return null;
  return {
    userId,
    supabase: async () => createServerSupabaseClient(await getToken({ template: "supabase" })),
  };
}

export const unauthorized = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 });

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
