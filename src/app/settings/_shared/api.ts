export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let message = text || `Request failed (${res.status})`;
    if (text) {
      try {
        const parsed = JSON.parse(text) as unknown;
        if (parsed && typeof parsed === "object") {
          const maybeError = (parsed as any).error;
          const maybeMessage = (parsed as any).message;
          if (typeof maybeError === "string" && maybeError.trim()) message = maybeError;
          else if (typeof maybeMessage === "string" && maybeMessage.trim()) message = maybeMessage;
        }
      } catch {
        // ignore JSON parse errors
      }
    }
    throw new Error(message);
  }

  return (await res.json()) as T;
}

