"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ScrollReveal } from "@/components/scroll-reveal";
import { StatTile } from "@/components/stat-tile";
import { ScoreMeter } from "@/components/score-meter";
import { PageStatus } from "@/components/page-status";
import { WeakAreaBadges } from "@/components/weak-area-badge";
import { GradientBackground } from "@/components/animate-ui/components/backgrounds/gradient";
import { formatWeakArea } from "@/lib/format-weak-area";
import { buttonVariants } from "@/components/ui/button";
import { fetchJson } from "@/lib/fetch-json";
import { averageScore, latestAttempts, sessionTitle, type Application, type Attempt } from "@/lib/sessions";

function topWeakAreas(attempts: Attempt[]): string[] {
  const counts = new Map<string, number>();
  for (const a of attempts) {
    for (const w of a.weak_areas ?? []) {
      const key = formatWeakArea(w);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([w]) => w);
}

export default function DashboardPage() {
  const [applications, setApplications] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchJson<{ applications?: Application[] }>("/api/applications")
      .then((data) => setApplications(data.applications ?? []))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <PageStatus>Loading...</PageStatus>;
  if (error) return <PageStatus error>{error}</PageStatus>;

  const answered = latestAttempts(applications);
  const overallAvg = averageScore(answered);

  return (
    <div>
      <section className="relative overflow-hidden border-b border-border/50">
        <GradientBackground className="absolute inset-0 from-amber-800/40 via-amber-700/22 to-transparent" />
        <div className="relative mx-auto max-w-3xl px-6 py-16">
          <div className="flex items-center justify-between">
            <h1 className="text-gradient-brand text-3xl font-bold tracking-tight">Your practice history</h1>
            <Link href="/setup" className={buttonVariants({ variant: "primary", size: "sm" })}>
              New session
            </Link>
          </div>

          {applications.length > 0 && (
            <div className="mt-8 grid grid-cols-3 gap-4">
              <ScrollReveal delay={0}>
                <StatTile label="Sessions" value={applications.length} />
              </ScrollReveal>
              <ScrollReveal delay={0.1}>
                <StatTile label="Average score" value={overallAvg ?? "—"} />
              </ScrollReveal>
              <ScrollReveal delay={0.2}>
                <StatTile label="Questions answered" value={answered.length} />
              </ScrollReveal>
            </div>
          )}
        </div>
      </section>

      {applications.length === 0 ? (
        <p className="mx-auto max-w-3xl px-6 py-10 text-muted-foreground">
          No practice sessions yet. Start one from &quot;New Practice&quot; above.
        </p>
      ) : (
        <div className="mx-auto max-w-3xl px-6 py-10">
          <h2 className="text-sm font-medium text-muted-foreground">Recent sessions</h2>
          <div className="mt-3 space-y-4">
            {applications.map((app, i) => {
              const attempts = latestAttempts([app]);
              const avg = averageScore(attempts);
              return (
                <ScrollReveal key={app.id} delay={i * 0.05}>
                  <Link
                    href={`/dashboard/${app.id}`}
                    className="block rounded-2xl border border-border bg-card p-4 transition-all hover:-translate-y-0.5 hover:shadow-lg hover:shadow-black/5"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-medium text-card-foreground">{sessionTitle(app)}</p>
                        <p className="text-xs text-muted-foreground">
                          {new Date(app.created_at).toLocaleDateString()} ·{" "}
                          {app.questions.length} questions
                        </p>
                      </div>
                      {avg !== null && <ScoreMeter value={avg} />}
                    </div>
                    <WeakAreaBadges areas={topWeakAreas(attempts)} />
                  </Link>
                </ScrollReveal>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
