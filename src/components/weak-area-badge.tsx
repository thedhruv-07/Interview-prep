import { formatWeakArea } from "@/lib/format-weak-area";

export function WeakAreaBadges({ areas }: { areas: unknown[] }) {
  if (areas.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {areas.map((w, i) => {
        const label = formatWeakArea(w);
        return (
          <span
            key={i}
            title={label}
            className="max-w-50 truncate rounded-full bg-primary/10 px-2.5 py-0.5 text-xs text-foreground"
          >
            {label}
          </span>
        );
      })}
    </div>
  );
}
