import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  DEFAULT_AGNES_BASE,
  DEFAULT_AGNES_MODEL,
  isRateLimited,
  runAnswerValidation,
} from "./validationCore.js";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const hits = new Map<string, number[]>();

function json(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

function getServiceKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  const rawSecrets = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (rawSecrets) {
    try {
      const parsed = JSON.parse(rawSecrets) as Record<string, string>;
      if (parsed.default) return parsed.default;
    } catch {
      /* abaikan JSON rusak */
    }
  }
  return "";
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return json(405, { error: "Metode tidak didukung." });
  }

  const ip =
    req.headers.get("CF-Connecting-IP") ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown";
  if (isRateLimited(hits, ip)) {
    return json(429, { error: "Terlalu banyak validasi. Coba lagi sebentar." });
  }

  let body: { id?: unknown; token?: unknown };
  try {
    body = (await req.json()) as { id?: unknown; token?: unknown };
  } catch {
    return json(400, { error: "Isi permintaan tidak valid." });
  }

  const out = await runAnswerValidation({
    id: typeof body?.id === "string" ? body.id : "",
    token: typeof body?.token === "string" ? body.token : "",
    supabaseUrl: Deno.env.get("SUPABASE_URL") || "",
    serviceKey: getServiceKey(),
    agnesApiKey: Deno.env.get("AGNES_API_KEY") || "",
    agnesBaseUrl: Deno.env.get("AGNES_BASE_URL") || DEFAULT_AGNES_BASE,
    agnesModel: Deno.env.get("AGNES_MODEL") || DEFAULT_AGNES_MODEL,
  });

  return json(out.status, out.body);
});
