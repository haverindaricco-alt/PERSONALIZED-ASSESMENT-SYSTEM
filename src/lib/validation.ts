import type { ResultRow } from "../types";

const VALIDATION_URL = "/api/validate-answers";
const TIMEOUT_MS = 35_000;

export interface ValidationTransport {
  fetchLocal: (
    id: string,
    token: string,
    signal: AbortSignal,
  ) => Promise<Response>;
  invokeEdge: (
    id: string,
    token: string,
  ) => Promise<{ data: unknown; error: unknown }>;
}

const defaultTransport: ValidationTransport = {
  fetchLocal: (id, token, signal) =>
    fetch(VALIDATION_URL, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, token }),
    }),
  invokeEdge: async (id, token) => {
    const { supabase } = await import("./supabase");
    return supabase.functions.invoke("validate-answers", {
      body: { id, token },
    });
  },
};

function extractResult(payload: unknown): ResultRow | null {
  if (!payload || typeof payload !== "object") return null;
  const row = (payload as { result?: unknown }).result;
  return row && typeof row === "object" ? (row as ResultRow) : null;
}

/** Minta server (endpoint lokal/Cloudflare atau Supabase Edge Function)
    memvalidasi kesetaraan makna jawaban. Gagal = null (fallback kanonik). */
export async function requestAnswerValidationWith(
  id: string,
  token: string,
  transport: ValidationTransport = defaultTransport,
): Promise<ResultRow | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    let tryEdge = false;
    try {
      const res = await transport.fetchLocal(id, token, ctrl.signal);
      if (res.ok) {
        const contentType = res.headers.get("Content-Type") || "";
        if (contentType.includes("application/json")) {
          const parsed = extractResult(await res.json());
          if (parsed) return parsed;
        }
        /* SPA fallback mengembalikan HTML 200 saat dev tanpa middleware. */
        tryEdge = true;
      } else if (res.status === 404 || res.status === 405 || res.status >= 500) {
        tryEdge = true;
      } else {
        return null;
      }
    } catch {
      tryEdge = !ctrl.signal.aborted;
    }

    if (!tryEdge) return null;
    const { data, error } = await transport.invokeEdge(id, token);
    if (error) return null;
    return extractResult(data);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function requestAnswerValidation(
  id: string,
  token: string,
): Promise<ResultRow | null> {
  return requestAnswerValidationWith(id, token);
}
