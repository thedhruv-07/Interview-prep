export function formatWeakArea(w: unknown): string {
  if (typeof w === "string") return w;
  if (w && typeof w === "object") return flattenWeakAreaObject(w) || JSON.stringify(w);
  return String(w);
}

export function flattenWeakAreaObject(w: object): string {
  const obj = w as Record<string, unknown>;
  return [obj.part, obj.improvement].filter((v) => typeof v === "string").join(" — ");
}
