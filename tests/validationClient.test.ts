import test from "node:test";
import assert from "node:assert/strict";
import { requestAnswerValidationWith } from "../src/lib/validation.ts";

test("memakai hasil dari endpoint lokal jika tersedia", async () => {
  const row = { id: "r1", score: 100 };
  const out = await requestAnswerValidationWith(
    "00000000-0000-0000-0000-000000000000",
    "UJIAN2026",
    {
      fetchLocal: async () =>
        new Response(JSON.stringify({ result: row }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      invokeEdge: async () => {
        throw new Error("should not be called");
      },
    },
  );
  assert.deepEqual(out, row);
});

test("fallback ke Supabase Edge Function saat endpoint lokal belum siap (501/404)", async () => {
  const row = { id: "r2", score: 80 };
  const out = await requestAnswerValidationWith(
    "00000000-0000-0000-0000-000000000000",
    "UJIAN2026",
    {
      fetchLocal: async () =>
        new Response(JSON.stringify({ error: "not configured" }), {
          status: 501,
          headers: { "Content-Type": "application/json" },
        }),
      invokeEdge: async () => ({ data: { result: row }, error: null }),
    },
  );
  assert.deepEqual(out, row);
});

test("kegagalan semua endpoint mengembalikan null, bukan melempar", async () => {
  const out = await requestAnswerValidationWith(
    "00000000-0000-0000-0000-000000000000",
    "UJIAN2026",
    {
      fetchLocal: async () => {
        throw new Error("offline");
      },
      invokeEdge: async () => ({
        data: null,
        error: new Error("edge unavailable"),
      }),
    },
  );
  assert.equal(out, null);
});
