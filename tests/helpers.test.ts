import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchJson } from "../src/lib/fetch-json";
import { formatWeakArea } from "../src/lib/format-weak-area";

describe("formatWeakArea", () => {
  it("passes strings through", () => {
    expect(formatWeakArea("Missing metrics")).toBe("Missing metrics");
  });

  it("flattens the {part, improvement} shape that once crashed the UI", () => {
    expect(formatWeakArea({ part: "Intro", improvement: "lead with the result" })).toBe("Intro — lead with the result");
    expect(formatWeakArea({ part: "Intro" })).toBe("Intro");
  });

  it("falls back to JSON for unknown objects and String() for everything else", () => {
    expect(formatWeakArea({ other: 1 })).toBe('{"other":1}');
    expect(formatWeakArea(42)).toBe("42");
    expect(formatWeakArea(null)).toBe("null");
  });
});

describe("fetchJson", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const respond = (status: number, body: string) =>
    vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));

  it("returns parsed JSON on success", async () => {
    respond(200, JSON.stringify({ ok: true }));
    await expect(fetchJson<{ ok: boolean }>("/api/x")).resolves.toEqual({ ok: true });
  });

  it("explains a network failure instead of leaking the raw fetch error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(fetchJson("/api/x")).rejects.toThrow(/Couldn't reach the server/);
  });

  it("surfaces the server's own error message", async () => {
    respond(502, JSON.stringify({ error: "Scoring failed: overloaded" }));
    await expect(fetchJson("/api/x")).rejects.toThrow("Scoring failed: overloaded");
  });

  it("reports the HTTP status when an error response is not JSON (e.g. a platform error page)", async () => {
    respond(504, "<html>Gateway Timeout</html>");
    await expect(fetchJson("/api/x")).rejects.toThrow(/HTTP 504/);
  });

  it("rejects an empty successful body instead of failing with 'Unexpected end of JSON input'", async () => {
    respond(200, "");
    await expect(fetchJson("/api/x")).rejects.toThrow(/empty response \(HTTP 200\)/);
  });
});
