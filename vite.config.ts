import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { onRequestPost as validateAnswers } from "./functions/api/validate-answers.js";

async function readBody(req: import("node:http").IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const serverEnv = {
    AGNES_API_KEY: env.AGNES_API_KEY || env.VITE_AGNES_API_KEY || "",
    AGNES_BASE_URL: env.AGNES_BASE_URL || env.VITE_AGNES_BASE_URL || "",
    AGNES_MODEL: env.AGNES_MODEL || env.VITE_AGNES_MODEL || "",
    SUPABASE_URL: env.SUPABASE_URL || env.VITE_SUPABASE_URL || "",
    SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY || "",
  };

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: "validate-answers-dev",
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            if (!req.url?.startsWith("/api/validate-answers")) return next();
            if (req.method !== "POST") {
              res.statusCode = 405;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ error: "Metode tidak didukung." }));
              return;
            }
            try {
              const headers = new Headers();
              for (const [key, value] of Object.entries(req.headers)) {
                if (typeof value === "string") headers.set(key, value);
                else if (Array.isArray(value))
                  headers.set(key, value.join(", "));
              }
              const request = new Request(`http://localhost${req.url}`, {
                method: "POST",
                headers,
                body: await readBody(req),
              });
              const response = await validateAnswers({
                request,
                env: serverEnv,
              });
              res.statusCode = response.status;
              res.setHeader(
                "Content-Type",
                response.headers.get("Content-Type") || "application/json",
              );
              res.end(await response.text());
            } catch {
              res.statusCode = 502;
              res.setHeader("Content-Type", "application/json");
              res.end(
                JSON.stringify({ error: "Validasi AI gagal di server dev." }),
              );
            }
          });
        },
      },
    ],
  };
});
