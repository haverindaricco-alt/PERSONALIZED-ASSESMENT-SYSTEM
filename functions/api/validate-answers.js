import {
  DEFAULT_AGNES_BASE,
  DEFAULT_AGNES_MODEL,
  isRateLimited,
  runAnswerValidation,
} from "../../supabase/functions/validate-answers/validationCore.js";

const hits = new Map();

function json(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export async function onRequestPost({ request, env }) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (isRateLimited(hits, ip)) {
    return json(429, { error: "Terlalu banyak validasi. Coba lagi sebentar." });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: "Isi permintaan tidak valid." });
  }

  const out = await runAnswerValidation({
    id: typeof body?.id === "string" ? body.id : "",
    token: typeof body?.token === "string" ? body.token : "",
    supabaseUrl: env.SUPABASE_URL || "",
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY || "",
    agnesApiKey: env.AGNES_API_KEY || "",
    agnesBaseUrl: env.AGNES_BASE_URL || DEFAULT_AGNES_BASE,
    agnesModel: env.AGNES_MODEL || DEFAULT_AGNES_MODEL,
  });

  return json(out.status, out.body);
}
