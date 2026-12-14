export async function fetchJson<T>(input: RequestInfo, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(input, init);
  } catch {
    throw new Error("Couldn't reach the server. Check your connection and try again.");
  }

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
  }

  if (!res.ok) {
    const serverMessage = (data as { error?: string } | null)?.error;
    throw new Error(
      serverMessage ??
        `The server had a problem (HTTP ${res.status}). The database or AI service may be temporarily unavailable — please try again shortly.`
    );
  }
  if (data === null) {
    throw new Error(`The server sent an empty response (HTTP ${res.status}). Please try again.`);
  }
  return data as T;
}
