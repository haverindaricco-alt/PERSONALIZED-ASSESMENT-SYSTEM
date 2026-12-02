# Validasi Jawaban oleh Agnes AI — Rencana Implementasi

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Menjadikan Agnes AI validator makna jawaban, sehingga jawaban yang esensinya setara dengan kunci dinilai benar meski tulisannya berbeda atau tertanam di uraian langkah.

**Architecture:** `grade_and_save` tetap menjadi pra-nilai cepat dan fallback. Setelah submit, browser memanggil Cloudflare Function `/api/validate-answers`; fungsi itu mengambil hasil + bank soal dengan service role, meminta Agnes menilai kesetaraan, lalu menerapkan verdict lewat RPC `apply_answer_validation` yang hanya boleh dipanggil service role. Skor dan peta indikator dihitung ulang di database.

**Tech Stack:** React 18 + TypeScript + Vite, Supabase PostgreSQL, Cloudflare Pages Functions, Agnes AI (`agnes-2.5-flash`), Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-01-validasi-jawaban-agnes-design.md`

## Global Constraints

- Penilaian akhir tetap di server; browser tidak boleh mengirim verdict benar/salah.
- Kunci jawaban tidak boleh dikirim ke browser sebelum `grade_and_save`.
- Verdict AI hanya menaikkan salah→benar dengan keyakinan ≥ 0,60; menurunkan benar→salah hanya dengan keyakinan ≥ 0,85.
- Kunci numerik yang sudah cocok kanonik tidak dikirim ke AI.
- Kegagalan validasi (env kosong, timeout, rate limit, JSON rusak) tidak boleh menggagalkan submit atau membuat retry tanpa henti.
- Bahasa UI dan komentar mengikuti gaya proyek: Bahasa Indonesia, ringkas.
- Env server: `AGNES_API_KEY`, `AGNES_BASE_URL`, `AGNES_MODEL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`. Jangan memakai awalan `VITE_` untuk service role.

## Review Focus

- Jawaban uraian panjang dengan jawaban akhir di baris terakhir (`y=3x+3`) harus diterima, bukan dipotong ke baris pertama.
- Kunci numerik dengan bentuk setara (`5/6`, `0,833`, `lima per enam`) harus tetap bisa diselamatkan.
- Jawaban yang hanya berbeda tanda (`y=3x-3` vs `y=3x+3`) harus tetap salah.
- Endpoint validasi mati/timeout/rate limit: submit tetap sukses, hasil kanonik dipakai, retry halaman hasil maksimal sekali.
- Jawaban ambigu atau balasan AI rusak: jangan mengarang verdict, jangan crash, pertahankan verdict kanonik.

---

### Task 1: Perbaiki `canonical_answer` agar mempertahankan tanda dan pengelompokan

**Files:**
- Modify: `src/lib/answerFormat.ts:54`
- Modify: `supabase/security-patch.sql:192-193`
- Test: `tests/answerFormat.test.ts`

**Interfaces:**
- Produces: `canonicalAnswer(raw: string): string` dengan perilaku baru untuk teks non-numerik: spasi dihapus, hanya `a-z0-9+*/=().^-` dipertahankan.
- Consumes: tidak ada.

- [ ] **Step 1: Tulis tes yang gagal**

Ganti tes `"rumus pecahan dengan huruf dan operasi disetarakan"` di `tests/answerFormat.test.ts` dengan:

```ts
test("rumus dengan huruf mempertahankan tanda dan pengelompokan", () => {
  assert.equal(canonicalAnswer("(y2 - y1)/(x2 - x1)"), "(y2-y1)/(x2-x1)");
  assert.equal(canonicalAnswer("y2-y1 / x2-x1"), "y2-y1/x2-x1");
  assert.notEqual(
    canonicalAnswer("(y2 - y1)/(x2 - x1)"),
    canonicalAnswer("y2-y1 / x2-x1"),
  );
  assert.equal(canonicalAnswer("y2/x2"), "y2/x2");
});

test("tanda pada persamaan garis tidak dibuang", () => {
  assert.equal(canonicalAnswer("y = 3x + 3"), canonicalAnswer("y=3x+3"));
  assert.notEqual(canonicalAnswer("y=3x+3"), canonicalAnswer("y=3x-3"));
});
```

- [ ] **Step 2: Jalankan tes untuk memastikan gagal**

Run: `node --test tests/answerFormat.test.ts`
Expected: FAIL pada tes baru (`y2x2` vs `y2/x2`, atau `y3x3` sama dengan `y3x3`).

- [ ] **Step 3: Ubah fallback di `src/lib/answerFormat.ts`**

Ganti baris:

```ts
return s.replace(/[^a-z0-9]/g, "");
```

dengan:

```ts
return s.replace(/[^a-z0-9+*\/=().^-]/g, "");
```

- [ ] **Step 4: Jalankan tes untuk memastikan lulus**

Run: `node --test tests/answerFormat.test.ts`
Expected: PASS semua.

- [ ] **Step 5: Samakan perilaku di `supabase/security-patch.sql`**

Ganti baris:

```sql
return regexp_replace(s, '[^a-z0-9]', '', 'g');
```

dengan:

```sql
-- Tanda operasi dan pengelompokan dipertahankan agar y=3x-3
-- tidak dianggap sama dengan y=3x+3.
return regexp_replace(s, '[^a-z0-9+*\/=().^-]', '', 'g');
```

- [ ] **Step 6: Commit**

```bash
git add src/lib/answerFormat.ts supabase/security-patch.sql tests/answerFormat.test.ts
git commit -m "fix: pertahankan tanda dan kurung pada kanonik jawaban"
```

---

### Task 2: Tambah kolom validasi dan RPC `apply_answer_validation`

**Files:**
- Modify: `supabase/schema.sql:29-45`
- Modify: `supabase/security-patch.sql:108-109` dan setelah `grade_and_save`

**Interfaces:**
- Produces: kolom `results.answers_validation_json jsonb`; RPC `public.apply_answer_validation(p_id uuid, p_token text, p_validation jsonb) returns public.results`, hanya untuk `service_role`.
- Consumes: `results.answers_correct_json`, `results.answers_json`, `public.questions`.

- [ ] **Step 1: Tambah kolom di `supabase/schema.sql`**

Sisipkan setelah `answers_key_json JSONB,`:

```sql
    answers_validation_json JSONB,
```

- [ ] **Step 2: Tambah kolom idempoten di `supabase/security-patch.sql`**

Setelah baris `alter table public.results add column if not exists answers_key_json jsonb;`, tambahkan:

```sql
alter table public.results add column if not exists answers_validation_json jsonb;
```

- [ ] **Step 3: Tambah RPC setelah fungsi `grade_and_save`**

Tambahkan blok berikut sebelum komentar `-- 6. RPC: tempel rekomendasi AI`:

```sql
-- 5b. RPC: terapkan validasi kesetaraan dari Agnes (server saja) -----
-- Hanya service_role yang boleh memanggil. Verdict AI dapat menaikkan
-- salah->benar (keyakinan >= 0.60) atau menurunkan benar->salah
-- (keyakinan >= 0.85); ambang diputuskan di Cloudflare Function.
create or replace function public.apply_answer_validation(
  p_id uuid, p_token text, p_validation jsonb)
returns public.results
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.results%rowtype;
  v_validation jsonb;
begin
  if coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', '')
       <> 'service_role' then
    raise exception 'Validasi hanya boleh diterapkan oleh server.';
  end if;
  if p_id is null or p_token is null or btrim(p_token) = '' then
    raise exception 'Hasil tidak ditemukan.';
  end if;
  if jsonb_typeof(p_validation) is distinct from 'object' then
    raise exception 'Format validasi tidak valid.';
  end if;

  select * into v_row
  from public.results
  where id = p_id and token_used = upper(btrim(p_token))
  limit 1;
  if v_row.id is null then
    raise exception 'Hasil tidak ditemukan.';
  end if;

  v_validation := coalesce(v_row.answers_validation_json, '{}'::jsonb)
                  || p_validation;

  with graded as (
    select q.indicator,
           q.id::text as qid,
           q.question_number,
           case
             when v_validation ? q.id::text
                  and coalesce(
                    (v_validation -> q.id::text ->> 'diputuskan')::boolean,
                    false)
               then coalesce(
                 (v_validation -> q.id::text ->> 'setara')::boolean,
                 false)
             else coalesce(
               (v_row.answers_correct_json ->> q.id::text)::boolean,
               false)
           end as ok
    from public.questions q
    where coalesce(v_row.answers_correct_json, '{}'::jsonb) ? q.id::text
  ),
  agg as (
    select indicator,
           count(*) as total,
           count(*) filter (where ok) as correct,
           min(question_number) as first_num
    from graded
    group by indicator
  )
  update public.results r
  set score = (
        select case when count(*) = 0 then 0
                    else round(100.0 * count(*) filter (where ok) / count(*), 2)
               end
        from graded
      ),
      correct_count = (select count(*) filter (where ok) from graded),
      wrong_count = (select count(*) filter (where not ok) from graded),
      answers_correct_json = (
        select coalesce(jsonb_object_agg(qid, ok), '{}'::jsonb) from graded
      ),
      indicator_summary_json = (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'indicator', indicator,
                 'total', total,
                 'correct', correct,
                 'percentage', case when total = 0 then 0
                                    else round(100.0 * correct / total, 14) end)
               order by first_num), '[]'::jsonb)
        from agg
      ),
      answers_validation_json = v_validation
  where r.id = p_id
  returning * into v_row;

  return v_row;
end $$;

revoke all on function public.apply_answer_validation(uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.apply_answer_validation(uuid, text, jsonb)
  to service_role;
```

- [ ] **Step 4: Periksa konsistensi SQL secara manual**

Run: `git diff supabase/security-patch.sql`
Expected: kolom baru, fungsi baru, dan grant `service_role` terlihat; tidak ada `grant ... to anon` untuk fungsi ini.

- [ ] **Step 5: Commit**

```bash
git add supabase/schema.sql supabase/security-patch.sql
git commit -m "feat: RPC validasi jawaban khusus service role"
```

---

### Task 3: Cloudflare Function validator + tes logika murni

**Files:**
- Create: `functions/api/validate-answers.js`
- Create: `tests/validation.test.ts`
- Modify: `package.json` (tambah skrip `test`)

**Interfaces:**
- Produces:
  - `isNumericKey(key: string): boolean`
  - `parseValidationResponse(raw: string, validIds: string[]): Record<string, {setara: boolean, keyakinan: number, jawaban_akhir_siswa: string, alasan: string}>`
  - `buildValidationItems(result: ResultLike, questions: QuestionLike[]): ValidationItem[]` dengan `ValidationItem = {id: string, baseOk: boolean, teks_soal: string, kunci_jawaban: string, alternatif: string[], jawaban_siswa: string}`
  - `decideValidation(items: Array<{id: string, baseOk: boolean}>, verdicts: Record<string, Verdict>): Record<string, Verdict & {status_awal: "benar" | "salah", diputuskan: boolean}>`
  - `onRequestPost({request, env}): Promise<Response>`
- Consumes: RPC `apply_answer_validation` dari Task 2.

- [ ] **Step 1: Tambah skrip tes di `package.json`**

Di dalam `"scripts"`, tambahkan:

```json
"test": "node --test tests",
```

- [ ] **Step 2: Tulis tes yang gagal**

Buat `tests/validation.test.ts`:

```ts
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildValidationItems,
  decideValidation,
  isNumericKey,
  parseValidationResponse,
} from "../functions/api/validate-answers.js";

test("kunci numerik dikenali, kunci persamaan tidak", () => {
  assert.equal(isNumericKey("5/6"), true);
  assert.equal(isNumericKey("0,5"), true);
  assert.equal(isNumericKey("12"), true);
  assert.equal(isNumericKey("y = 3x + 3"), false);
  assert.equal(isNumericKey("m = 2"), false);
});

test("butir yang perlu divalidasi dipilih dengan benar", () => {
  const result = {
    answers_json: {
      a: "y = 3x + 3\nJadi y = 3x + 3",
      b: "0,833",
      c: "lima per enam",
      d: "   ",
    },
    answers_correct_json: { a: false, b: true, c: false, d: false },
    answers_validation_json: null,
  };
  const questions = [
    { id: "a", question_text: "Soal a", answer_key: "y = 3x + 3", answer_alternatives: [] },
    { id: "b", question_text: "Soal b", answer_key: "5/6", answer_alternatives: [] },
    { id: "c", question_text: "Soal c", answer_key: "5/6", answer_alternatives: [] },
    { id: "d", question_text: "Soal d", answer_key: "2", answer_alternatives: [] },
  ];
  const items = buildValidationItems(result, questions);
  assert.deepEqual(items.map((i) => i.id), ["a", "c"]);
  assert.equal(items[0].jawaban_siswa, "y = 3x + 3\nJadi y = 3x + 3");
  assert.equal(items[0].baseOk, false);
});

test("respons validasi dibersihkan dan dibatasi ke id yang dikirim", () => {
  const raw =
    "```json\n" +
    JSON.stringify({
      hasil: [
        { id_butir: "a", setara: true, keyakinan: 0.9, jawaban_akhir_siswa: "y=3x+3", alasan: "setara" },
        { id_butir: "b", setara: false, keyakinan: 2, jawaban_akhir_siswa: "y=3x-3", alasan: "beda tanda" },
        { id_butir: "z", setara: true, keyakinan: 1, jawaban_akhir_siswa: "x", alasan: "asing" },
      ],
    }) +
    "\n```";
  const out = parseValidationResponse(raw, ["a", "b"]);
  assert.equal(out.a.setara, true);
  assert.equal(out.a.keyakinan, 0.9);
  assert.equal(out.b.keyakinan, 1);
  assert.equal(out.z, undefined);
});

test("balasan AI rusak menghasilkan objek kosong", () => {
  assert.deepEqual(parseValidationResponse("bukan json", ["a"]), {});
  assert.deepEqual(parseValidationResponse("", ["a"]), {});
});

test("ambang naik dan turun berbeda", () => {
  const items = [
    { id: "naik", baseOk: false },
    { id: "turun", baseOk: true },
    { id: "turun_yakin", baseOk: true },
  ];
  const verdicts = {
    naik: { setara: true, keyakinan: 0.6, jawaban_akhir_siswa: "y=3x+3", alasan: "" },
    turun: { setara: false, keyakinan: 0.7, jawaban_akhir_siswa: "y=3x-3", alasan: "" },
    turun_yakin: { setara: false, keyakinan: 0.9, jawaban_akhir_siswa: "y=3x-3", alasan: "" },
  };
  const out = decideValidation(items, verdicts);
  assert.equal(out.naik.diputuskan, true);
  assert.equal(out.naik.status_awal, "salah");
  assert.equal(out.turun.diputuskan, false);
  assert.equal(out.turun_yakin.diputuskan, true);
  assert.equal(out.turun_yakin.status_awal, "benar");
});
```

- [ ] **Step 3: Jalankan tes untuk memastikan gagal**

Run: `npm test`
Expected: FAIL karena `functions/api/validate-answers.js` belum ada.

- [ ] **Step 4: Buat `functions/api/validate-answers.js` — bagian logika murni**

Tulis file dengan konstanta dan fungsi berikut (isi `onRequestPost` ditambahkan di Step 6):

```js
const DEFAULT_BASE = "https://apihub.agnes-ai.com/v1";
const DEFAULT_MODEL = "agnes-2.5-flash";
const TIMEOUT_MS = 25_000;
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 60;
const hits = new Map();

const VALIDATION_PROMPT = `PERAN
Kamu adalah validator jawaban matematika untuk asesmen Persamaan Garis Lurus kelas VIII SMP. Tugasmu memahami jawaban siswa, menentukan jawaban akhir yang dimaksud, lalu menilai apakah MAKNA matematisnya setara dengan kunci. Jangan mencocokkan tulisan secara harfiah.

PRINSIP
1. Fokus pada jawaban akhir, bukan langkah antara. Jika siswa menulis uraian, ambil jawaban akhir yang paling jelas disimpulkan (baris terakhir atau setelah "jadi").
2. Terima bentuk yang setara secara matematis: urutan suku berbeda (3x+3 = 3+3x), persamaan ekuivalen (y=3x+3, y-3x=3, 2y=6x+6), pecahan/desimal setara, perbedaan spasi/huruf besar/kecil, serta satuan atau teks tambahan yang tidak mengubah makna.
3. Tolak jika nilai, konstanta, tanda, atau variabelnya berbeda. Contoh: y=3x-3 TIDAK setara dengan y=3x+3.
4. Jika ada beberapa jawaban, gunakan jawaban akhir yang paling jelas. Jika ambigu, setara=false dengan keyakinan rendah.
5. Jangan mengarang. Kutip jawaban akhir siswa persis seperti yang tertulis.
6. Kunci adalah jawaban benar; semua alternatif yang diberikan juga benar.

FORMAT KELUARAN (JSON valid, tanpa markdown)
{"hasil":[{"id_butir":"...","setara":true,"keyakinan":0.95,"jawaban_akhir_siswa":"...","alasan":"..."}]}`;

export function isNumericKey(key) {
  const s = String(key ?? "").trim().replace(/\s+/g, " ");
  return (
    /^-?\d+([.,]\d+)?$/.test(s) ||
    /^[-+]?\.\d+$/.test(s) ||
    /^-?\d+\s*\/\s*-?\d+$/.test(s) ||
    /^-?\d+\s+\d+\s*\/\s*\d+$/.test(s)
  );
}

export function parseValidationResponse(raw, validIds) {
  const allowed = new Set(validIds);
  const out = {};
  const clean = String(raw ?? "")
    .replace(/```(?:json)?/gi, "")
    .replace(/```/g, "")
    .trim();
  const start = clean.indexOf("{");
  const end = clean.lastIndexOf("}");
  if (start < 0 || end <= start) return out;
  let parsed;
  try {
    parsed = JSON.parse(clean.slice(start, end + 1));
  } catch {
    return out;
  }
  const rows = Array.isArray(parsed?.hasil) ? parsed.hasil : [];
  for (const row of rows) {
    const id = typeof row?.id_butir === "string" ? row.id_butir : "";
    if (!allowed.has(id) || typeof row?.setara !== "boolean") continue;
    const confidence = Number(row?.keyakinan);
    out[id] = {
      setara: row.setara,
      keyakinan: Number.isFinite(confidence)
        ? Math.min(1, Math.max(0, confidence))
        : 0,
      jawaban_akhir_siswa: String(row?.jawaban_akhir_siswa ?? "").trim().slice(0, 400),
      alasan: String(row?.alasan ?? "").trim().slice(0, 300),
    };
  }
  return out;
}

export function buildValidationItems(result, questions) {
  const answers = result?.answers_json ?? {};
  const correct = result?.answers_correct_json ?? {};
  const existing = result?.answers_validation_json ?? {};
  const items = [];
  for (const q of questions ?? []) {
    const answer = typeof answers[q.id] === "string" ? answers[q.id].trim() : "";
    if (!answer) continue;
    if (!Object.prototype.hasOwnProperty.call(correct, q.id)) continue;
    if (existing && existing[q.id]) continue;
    const baseOk = correct[q.id] === true;
    if (isNumericKey(q.answer_key) && baseOk) continue;
    items.push({
      id: q.id,
      baseOk,
      teks_soal: String(q.question_text ?? "").slice(0, 400),
      kunci_jawaban: String(q.answer_key ?? "").slice(0, 200),
      alternatif: Array.isArray(q.answer_alternatives)
        ? q.answer_alternatives.slice(0, 5).map((a) => String(a).slice(0, 80))
        : [],
      jawaban_siswa: answer.slice(0, 900),
    });
  }
  return items;
}

export function decideValidation(items, verdicts) {
  const out = {};
  for (const item of items) {
    const v = verdicts?.[item.id];
    if (!v) continue;
    const threshold = item.baseOk ? 0.85 : 0.6;
    out[item.id] = {
      ...v,
      status_awal: item.baseOk ? "benar" : "salah",
      diputuskan: v.keyakinan >= threshold,
    };
  }
  return out;
}
```

- [ ] **Step 5: Jalankan tes untuk memastikan lulus**

Run: `npm test`
Expected: PASS semua, termasuk tes lama.

- [ ] **Step 6: Tambahkan handler `onRequestPost` dan helper HTTP**

Tambahkan di bawah `decideValidation`:

```js
function json(res, status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function rateLimited(ip) {
  const now = Date.now();
  const window = hits.get(ip) || [];
  while (window.length > 0 && now - window[0] > WINDOW_MS) window.shift();
  window.push(now);
  hits.set(ip, window);
  if (hits.size > 5000) {
    for (const [k, v] of hits) {
      if (now - v[v.length - 1] > WINDOW_MS) hits.delete(k);
    }
  }
  return window.length > MAX_PER_WINDOW;
}

function supabaseHeaders(env) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
  };
}

async function fetchResult(env, id, token) {
  const base = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
  const url =
    `${base}/rest/v1/results?id=eq.${encodeURIComponent(id)}` +
    `&token_used=eq.${encodeURIComponent(token.trim().toUpperCase())}` +
    `&select=id,token_used,answers_json,answers_correct_json,answers_validation_json`;
  const res = await fetch(url, { headers: supabaseHeaders(env) });
  if (!res.ok) throw new Error(`Supabase results ${res.status}`);
  const rows = await res.json();
  return Array.isArray(rows) ? rows[0] ?? null : null;
}

async function fetchQuestions(env) {
  const base = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
  const url =
    `${base}/rest/v1/questions?select=` +
    `id,question_number,indicator,question_text,answer_key,answer_alternatives`;
  const res = await fetch(url, { headers: supabaseHeaders(env) });
  if (!res.ok) throw new Error(`Supabase questions ${res.status}`);
  const rows = await res.json();
  return Array.isArray(rows) ? rows : [];
}

async function applyValidation(env, id, token, validation) {
  const base = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
  const res = await fetch(`${base}/rest/v1/rpc/apply_answer_validation`, {
    method: "POST",
    headers: supabaseHeaders(env),
    body: JSON.stringify({
      p_id: id,
      p_token: token.trim().toUpperCase(),
      p_validation: validation,
    }),
  });
  if (!res.ok) throw new Error(`Supabase RPC ${res.status}`);
  return res.json();
}

function buildMessages(items) {
  return [
    { role: "system", content: VALIDATION_PROMPT },
    {
      role: "user",
      content: JSON.stringify({
        daftar_butir: items.map((i) => ({
          id_butir: i.id,
          teks_soal: i.teks_soal,
          kunci_jawaban: i.kunci_jawaban,
          alternatif: i.alternatif,
          jawaban_siswa: i.jawaban_siswa,
        })),
      }),
    },
  ];
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function onRequestPost({ request, env }) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (!env.AGNES_API_KEY || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return json(501, {
      error: "Validasi AI belum dikonfigurasi di server.",
    });
  }
  if (rateLimited(ip)) {
    return json(429, { error: "Terlalu banyak validasi. Coba lagi sebentar." });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: "Isi permintaan tidak valid." });
  }
  const id = typeof body?.id === "string" ? body.id : "";
  const token = typeof body?.token === "string" ? body.token.trim() : "";
  if (!UUID_RE.test(id) || token.length === 0) {
    return json(400, { error: "Permintaan validasi tidak valid." });
  }

  try {
    const result = await fetchResult(env, id, token);
    if (!result) return json(404, { error: "Hasil tidak ditemukan." });

    const questions = await fetchQuestions(env);
    const items = buildValidationItems(result, questions);

    if (items.length === 0) {
      if (result.answers_validation_json != null) {
        return json(200, { result });
      }
      const updated = await applyValidation(env, id, token, {});
      return json(200, { result: updated });
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let content = "";
    try {
      const base = String(env.AGNES_BASE_URL || DEFAULT_BASE).replace(/\/+$/, "");
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        signal: ctrl.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${env.AGNES_API_KEY}`,
        },
        body: JSON.stringify({
          model: env.AGNES_MODEL || DEFAULT_MODEL,
          temperature: 0,
          max_tokens: 2500,
          messages: buildMessages(items),
        }),
      });
      if (!res.ok) throw new Error(`Agnes ${res.status}`);
      const data = await res.json();
      content = data?.choices?.[0]?.message?.content || "";
    } finally {
      clearTimeout(timer);
    }

    const verdicts = parseValidationResponse(
      content,
      items.map((i) => i.id),
    );
    const decided = decideValidation(items, verdicts);
    if (Object.keys(decided).length === 0) {
      return json(502, { error: "Agnes tidak mengembalikan verdict." });
    }
    const updated = await applyValidation(env, id, token, decided);
    return json(200, { result: updated });
  } catch {
    return json(502, { error: "Validasi AI gagal. Penilaian server tetap dipakai." });
  }
}
```

- [ ] **Step 7: Jalankan tes dan typecheck**

Run: `npm test`
Expected: PASS semua.
Run: `npm run typecheck`
Expected: tidak ada error (file `functions/` tidak termasuk `tsconfig`).

- [ ] **Step 8: Commit**

```bash
git add functions/api/validate-answers.js tests/validation.test.ts package.json
git commit -m "feat: endpoint server validasi jawaban Agnes"
```

---

### Task 4: Middleware dev untuk `/api/validate-answers`

**Files:**
- Modify: `vite.config.ts`

**Interfaces:**
- Consumes: `onRequestPost` dari `functions/api/validate-answers.js`.
- Produces: route dev `POST /api/validate-answers` dengan env dari `.env`.

- [ ] **Step 1: Ubah `vite.config.ts`**

Ganti seluruh isi dengan:

```ts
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
    plugins: [react(), tailwindcss()],
    server: {
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (!req.url?.startsWith("/api/validate-answers")) return next();
          if (req.method !== "POST") {
            res.statusCode = 405;
            res.end(JSON.stringify({ error: "Metode tidak didukung." }));
            return;
          }
          try {
            const headers = new Headers();
            for (const [key, value] of Object.entries(req.headers)) {
              if (typeof value === "string") headers.set(key, value);
              else if (Array.isArray(value)) headers.set(key, value.join(", "));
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
  };
});
```

- [ ] **Step 2: Verifikasi middleware berjalan**

Run: `npm run dev`
Lalu di terminal lain:

```powershell
curl.exe -s -X POST http://localhost:5173/api/validate-answers -H "Content-Type: application/json" -d '{\"id\":\"00000000-0000-0000-0000-000000000000\",\"token\":\"X\"}'
```

Expected: respons JSON (bukan HTML SPA). Bila env Supabase/Agenes belum diisi, status 501 dengan pesan konfigurasi; itu berarti middleware aktif.

- [ ] **Step 3: Hentikan dev server dan commit**

```bash
git add vite.config.ts
git commit -m "chore: middleware dev untuk validasi jawaban"
```

---

### Task 5: Pemanggil klien, tipe, dan integrasi submit

**Files:**
- Create: `src/lib/validation.ts`
- Modify: `src/types.ts:38-56`
- Modify: `src/pages/student/Quiz.tsx:19-22,74-90,302-311`
- Create: `tests/validationClient.test.ts`

**Interfaces:**
- Consumes: `POST /api/validate-answers` (Task 3/4).
- Produces: `requestAnswerValidation(id: string, token: string): Promise<ResultRow | null>`; `ResultRow.answers_validation_json?: Record<string, AnswerValidationEntry> | null`.

- [ ] **Step 1: Tulis tes klien yang gagal**

Buat `tests/validationClient.test.ts`:

```ts
import test from "node:test";
import assert from "node:assert/strict";
import { requestAnswerValidation } from "../src/lib/validation.ts";

test("kegagalan endpoint mengembalikan null, bukan melempar", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("offline");
  };
  try {
    assert.equal(
      await requestAnswerValidation("00000000-0000-0000-0000-000000000000", "X"),
      null,
    );
  } finally {
    globalThis.fetch = original;
  }
});
```

- [ ] **Step 2: Jalankan tes untuk memastikan gagal**

Run: `npm test`
Expected: FAIL karena `src/lib/validation.ts` belum ada.

- [ ] **Step 3: Buat `src/lib/validation.ts`**

```ts
import type { ResultRow } from "../types";

const VALIDATION_URL = "/api/validate-answers";
const TIMEOUT_MS = 35_000;

/** Minta server memvalidasi kesetaraan jawaban. Gagal = null (fallback). */
export async function requestAnswerValidation(
  id: string,
  token: string,
): Promise<ResultRow | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(VALIDATION_URL, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, token }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: ResultRow };
    return data.result ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
```

- [ ] **Step 4: Jalankan tes untuk memastikan lulus**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Tambah tipe di `src/types.ts`**

Tambahkan sebelum `ResultRow`:

```ts
/** Verdict kesetaraan dari Agnes untuk satu butir. */
export interface AnswerValidationEntry {
  setara: boolean;
  keyakinan: number;
  jawaban_akhir_siswa: string;
  alasan: string;
  status_awal: "benar" | "salah";
  diputuskan: boolean;
}
```

Tambahkan di dalam `ResultRow` setelah `answers_key_json`:

```ts
  /** Peta id soal -> verdict kesetaraan Agnes (bila sudah divalidasi). */
  answers_validation_json?: Record<string, AnswerValidationEntry> | null;
```

- [ ] **Step 6: Integrasikan di `Quiz.tsx`**

Tambahkan import:

```ts
import { requestAnswerValidation } from "../../lib/validation";
```

Di `doSubmit`, ganti blok:

```ts
const row = await gradeAndSave({
  token: session.token,
  student: session.studentName,
  answers: answersRef.current,
  status: statusRef.current,
});

clearQuizBackup();
navigate(
  `/student/result?id=${row.id}&t=${encodeURIComponent(session.token)}`,
  { state: { row }, replace: true },
);
```

dengan:

```ts
let row = await gradeAndSave({
  token: session.token,
  student: session.studentName,
  answers: answersRef.current,
  status: statusRef.current,
});

/* Validasi makna oleh Agnes. Gagal = tetap pakai hasil server. */
const validated = await requestAnswerValidation(row.id, session.token);
if (validated) row = validated;

clearQuizBackup();
navigate(
  `/student/result?id=${row.id}&t=${encodeURIComponent(session.token)}`,
  { state: { row }, replace: true },
);
```

Ganti teks modal submit menjadi:

```tsx
<p className="text-caption text-ink-48">
  Jawabanmu sedang dinilai dan dicocokkan maknanya oleh Agnes AI.
  Proses ini bisa memakan beberapa detik.
</p>
```

- [ ] **Step 7: Typecheck dan tes**

Run: `npm run typecheck`
Expected: tidak ada error.
Run: `npm test`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/lib/validation.ts src/types.ts src/pages/student/Quiz.tsx tests/validationClient.test.ts
git commit -m "feat: validasi jawaban Agnes setelah submit"
```

---

### Task 6: Retry di halaman hasil, gate analisis, dan catatan tinjauan

**Files:**
- Modify: `src/pages/student/Result.tsx:1-25,43-130,305-352,439-471`

**Interfaces:**
- Consumes: `requestAnswerValidation` (Task 5), `AnswerValidationEntry` (Task 5).
- Produces: `ReviewRow.validation?: AnswerValidationEntry`; analisis hanya berjalan setelah validasi selesai/dipastikan gagal.

- [ ] **Step 1: Tambah import dan state**

Ubah import React menjadi:

```ts
import { useEffect, useRef, useState } from "react";
```

Tambahkan import:

```ts
import { requestAnswerValidation } from "../../lib/validation";
import type { AnswerValidationEntry } from "../../types";
```

Di dalam komponen, setelah `const [recPending, setRecPending] = useState(false);`, tambahkan:

```ts
const [validationSettled, setValidationSettled] = useState(false);
const [validationUnavailable, setValidationUnavailable] = useState(false);
const validationTried = useRef(false);
```

- [ ] **Step 2: Tambah effect retry validasi**

Tambahkan sebelum effect analisis Agnes:

```ts
/* Bila submit sempat gagal memvalidasi (mis. jaringan), coba sekali lagi
   sebelum analisis disusun agar analisis memakai status terbaru. */
useEffect(() => {
  if (!result) return;
  if (result.answers_validation_json != null) {
    setValidationSettled(true);
    return;
  }
  if (validationTried.current) return;
  validationTried.current = true;
  let alive = true;
  void requestAnswerValidation(result.id, result.token_used).then((updated) => {
    if (!alive) return;
    if (updated) setResult(updated);
    else setValidationUnavailable(true);
    setValidationSettled(true);
  });
  return () => {
    alive = false;
  };
}, [result]);
```

- [ ] **Step 3: Gate effect analisis**

Di effect analisis Agnes, ubah baris pertama menjadi:

```ts
if (!result || !questionMapReady || !validationSettled) return;
```

Tambahkan `validationSettled` ke array dependency effect tersebut.

- [ ] **Step 4: Tampilkan catatan validasi di tinjauan jawaban**

Ubah interface `ReviewRow` menjadi:

```ts
interface ReviewRow {
  number: number;
  text: string;
  isCorrect: boolean;
  yourAnswer: string;
  key?: string;
  validation?: AnswerValidationEntry;
}
```

Di `buildReviewRows`, tambahkan pembacaan peta:

```ts
const validationMap = result.answers_validation_json ?? {};
```

Lalu di objek `rows.push({...})`, tambahkan:

```ts
validation: validationMap[qid],
```

Di render tinjauan, setelah blok `{!row.isCorrect && row.key && (...)}`, tambahkan:

```tsx
{row.validation?.diputuskan &&
  ((row.validation.status_awal === "salah" && row.validation.setara) ||
    (row.validation.status_awal === "benar" && !row.validation.setara)) && (
    <p className="text-caption w-full text-ink-48">
      {row.validation.setara ? (
        <>
          Agnes membaca jawaban akhirmu:{" "}
          <MathText
            text={row.validation.jawaban_akhir_siswa}
            className="text-ink"
          />{" "}
          — setara dengan kunci.
        </>
      ) : (
        <>
          Agnes menilai jawaban ini belum setara dengan kunci.
          {row.validation.alasan ? ` ${row.validation.alasan}` : ""}
        </>
      )}
    </p>
  )}
```

- [ ] **Step 5: Tampilkan catatan bila validasi tidak tersedia**

Di bawah judul `Tinjauan Jawaban`, setelah `</Reveal>`, tambahkan:

```tsx
{validationUnavailable && (
  <p className="text-caption mt-3 text-ink-48">
    Validasi kesetaraan Agnes AI belum tersedia. Jawaban dinilai dengan
    pencocokan bentuk baku.
  </p>
)}
```

- [ ] **Step 6: Typecheck dan tes**

Run: `npm run typecheck`
Expected: tidak ada error.
Run: `npm test`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/pages/student/Result.tsx
git commit -m "feat: tampilkan dan pulihkan validasi jawaban di halaman hasil"
```

---

### Task 7: Perbarui prompt analisis, dokumentasi, dan verifikasi akhir

**Files:**
- Modify: `src/lib/agnes.ts:59`
- Modify: `README.md:47-59,88-104,119-127`
- Modify: `.env.example`

**Interfaces:**
- Consumes: semua task sebelumnya.
- Produces: dokumentasi konfigurasi + prompt analisis yang tidak menilai ulang kunci.

- [ ] **Step 1: Perbarui prompt analisis**

Di `src/lib/agnes.ts`, ganti baris:

```ts
- Gunakan status benar/salah dari sistem untuk jawaban akhir. Jangan menilai ulang kunci jawaban.
```

dengan:

```ts
- Gunakan status benar/salah hasil penilaian server (pencocokan bentuk baku + validasi kesetaraan oleh Agnes). Jangan menilai ulang kunci jawaban.
```

- [ ] **Step 2: Perbarui `.env.example`**

Tambahkan di akhir file:

```bash
# --- Validasi AI (server-side, untuk middleware dev) ---
# Kunci service role hanya untuk server. JANGAN memakai awalan VITE_.
# Di produksi, isi sebagai environment variable Cloudflare Pages.
SUPABASE_SERVICE_ROLE_KEY=
```

- [ ] **Step 3: Perbarui README**

Di bagian "Menjalankan Rekomendasi AI", tambahkan setelah daftar env Agnes:

```markdown
- **Validasi kesetaraan jawaban**: setelah submit, browser memanggil
  `/api/validate-answers`. Fungsi server mengambil soal + hasil dengan
  service role, meminta Agnes menilai makna jawaban akhir, lalu menerapkan
  verdict lewat RPC `apply_answer_validation`. Tambahkan env berikut di
  Cloudflare Pages (tanpa awalan `VITE_`):
  - `SUPABASE_URL` (URL project Supabase)
  - `SUPABASE_SERVICE_ROLE_KEY` (Settings > API > service_role)
  Tanpa keduanya, validasi nonaktif dan penilaian kembali ke pencocokan
  bentuk baku.
```

Ganti bullet "Penilaian di server" agar menyebut validasi:

```markdown
- **Penilaian di server**: jawaban dikirim ke RPC `grade_and_save` dan
  dibandingkan dengan kunci serta alternatifnya setelah dibakukan oleh
  `canonical_answer`. Setelah itu Agnes memvalidasi kesetaraan makna
  jawaban akhir (mis. `y=3x+3` di baris terakhir uraian) lewat
  `/api/validate-answers`; verdict hanya dapat diterapkan server. Bila
  validasi gagal, hasil pencocokan baku tetap dipakai. Kunci tidak pernah
  dikirim ke browser sebelum grading.
```

Ganti bullet "Analisis AI terstruktur" bagian akhir:

```markdown
  Status benar/salah berasal dari penilaian server + validasi kesetaraan
  Agnes; AI analisis tidak mengubah status tersebut.
```

Di "Catatan keamanan", tambahkan:

```markdown
- `SUPABASE_SERVICE_ROLE_KEY` hanya hidup di environment Cloudflare Pages
  dan proses dev lokal. RPC `apply_answer_validation` menolak pemanggil
  selain `service_role`, sehingga browser tidak bisa memalsukan verdict.
```

- [ ] **Step 4: Verifikasi penuh**

Run: `npm run typecheck`
Expected: tidak ada error.
Run: `npm test`
Expected: PASS semua.
Run: `npm run build`
Expected: build sukses.

- [ ] **Step 5: Uji manual end-to-end**

1. Isi `.env` dengan `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_AGNES_API_KEY`, dan `SUPABASE_SERVICE_ROLE_KEY`.
2. Jalankan `npm run dev`.
3. Buat soal dengan kunci `y = 3x + 3`.
4. Sebagai siswa, jawab dengan uraian:
   ```
   m = (18-9)/(5-2) = 3
   y - 9 = 3(x - 2)
   y = 3x + 3
   ```
5. Kumpulkan. Expected: halaman hasil menampilkan **Benar**, skor ikut naik, dan catatan "Agnes membaca jawaban akhirmu: y = 3x + 3 — setara dengan kunci."
6. Ulangi dengan jawaban `y = 3x - 3`. Expected: tetap **Salah**.
7. Hapus sementara `SUPABASE_SERVICE_ROLE_KEY` dari `.env`, **restart** `npm run dev`, lalu ulangi langkah 4. Expected: submit tetap berhasil, muncul catatan validasi belum tersedia, dan tidak ada retry berulang.

- [ ] **Step 6: Commit**

```bash
git add src/lib/agnes.ts README.md .env.example
git commit -m "docs: jelaskan validasi jawaban Agnes dan konfigurasinya"
```

---

## Catatan eksekusi

- Jalankan `npm test` setelah setiap task; tes lama harus tetap lulus.
- `functions/` tidak termasuk `tsconfig`, jadi error tipe di sana tidak tertangkap `npm run typecheck`; andalkan tes Node dan review manual.
- SQL tidak punya harness Postgres lokal. Verifikasi SQL dilakukan dengan membaca diff dan menjalankannya di Supabase sebelum uji manual.
- Jangan commit `.env` atau kunci service role.
