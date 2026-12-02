export const DEFAULT_AGNES_BASE = "https://apihub.agnes-ai.com/v1";
export const DEFAULT_AGNES_MODEL = "agnes-2.5-flash";
export const VALIDATION_TIMEOUT_MS = 25_000;
export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const VALIDATION_PROMPT = `PERAN
Kamu adalah validator jawaban matematika untuk asesmen Persamaan Garis Lurus kelas VIII SMP. Tugasmu memahami maksud jawaban siswa dan inti kunci jawaban, lalu menilai apakah ESENSI matematis keduanya setara. Jangan mencocokkan tulisan secara harfiah.

PRINSIP
1. Pahami apa yang ditanyakan soal dan inti kunci jawaban ("kunci_inti" serta konteks "pembahasan_kunci" dan "alternatif").
2. Jika siswa menulis langkah pengerjaan atau uraian panjang, pahami alurnya dan ekstrak jawaban akhir atau kesimpulan yang dimaksud siswa (misalnya baris terakhir, nilai setelah tanda "=", atau kalimat setelah "jadi").
3. Cocokkan esensi matematisnya:
   - Terima bentuk setara: nilai desimal atau pecahan setara (4 = 4/1 = 4,0; 1/2 = 0,5 = 2/4), penyertaan nama variabel, satuan, atau kalimat pengantar yang benar (mis. "m=4", "4 cm/minggu", "gradiennya adalah 4" setara dengan kunci "4"), urutan suku setara (y=3+3x setara dengan y=3x+3), persamaan ekuivalen (y-3x=3 atau 2y=6x+6 setara dengan y=3x+3), koordinat setara ("x=6, y=23" atau "(6,23)" setara dengan "(6, 23)"), serta perbedaan spasi atau huruf besar/kecil.
   - Tolak jika esensi atau nilainya berbeda: tanda negatif/positif berbeda (y=3x-3 TIDAK setara dengan y=3x+3; m=-4 TIDAK setara dengan 4), urutan koordinat terbalik ((23, 6) TIDAK setara dengan (6, 23)), koefisien/konstanta berbeda, atau jawaban belum menjawab apa yang ditanyakan soal (mis. soal menanyakan gradien m pada y=4x+12, siswa hanya menyalin "y=4x+12" tanpa menyebutkan m=4 atau 4).
4. Jika ada beberapa jawaban akhir yang saling bertentangan atau terlalu ambigu sehingga tidak dapat dipastikan maksudnya, beri setara=false dengan keyakinan rendah (< 0.5).
5. Jangan mengarang. Pada "jawaban_akhir_siswa", kutip bagian jawaban akhir siswa yang kamu baca apa adanya secara singkat, dan beri alasan singkat pada "alasan".

FORMAT KELUARAN (JSON valid, tanpa markdown atau teks lain di luar JSON)
{"hasil":[{"id_butir":"...","setara":true,"keyakinan":0.95,"jawaban_akhir_siswa":"...","alasan":"..."}]}`;

/** Ambil inti kunci jawaban bila teks berisi blok pembahasan berlabel Kunci Jawaban. */
export function extractCoreAnswerKey(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  const match = text.match(/(?:^|[\r\n])\s*kunci\s*jawaban\s*:\s*([^\r\n]+)/i);
  if (match && match[1].trim()) {
    return match[1].trim();
  }
  return text;
}

export function isNumericKey(key) {
  const s = extractCoreAnswerKey(key).replace(/\s+/g, " ");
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
      jawaban_akhir_siswa: String(row?.jawaban_akhir_siswa ?? "")
        .trim()
        .slice(0, 400),
      alasan: String(row?.alasan ?? "")
        .trim()
        .slice(0, 300),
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
    const coreKey = extractCoreAnswerKey(q.answer_key);
    items.push({
      id: q.id,
      baseOk,
      teks_soal: String(q.question_text ?? "").slice(0, 600),
      kunci_inti: coreKey.slice(0, 300),
      pembahasan_kunci: String(q.answer_key ?? "").trim().slice(0, 1500),
      alternatif: Array.isArray(q.answer_alternatives)
        ? q.answer_alternatives.slice(0, 5).map((a) => String(a).slice(0, 120))
        : [],
      jawaban_siswa: answer.slice(0, 1200),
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

export function buildValidationMessages(items) {
  return [
    { role: "system", content: VALIDATION_PROMPT },
    {
      role: "user",
      content: JSON.stringify({
        daftar_butir: items.map((i) => ({
          id_butir: i.id,
          teks_soal: i.teks_soal,
          kunci_inti: i.kunci_inti,
          pembahasan_kunci: i.pembahasan_kunci,
          alternatif: i.alternatif,
          jawaban_siswa: i.jawaban_siswa,
        })),
      }),
    },
  ];
}

export function isRateLimited(hits, ip, windowMs = 60_000, maxPerWindow = 60) {
  const now = Date.now();
  const list = hits.get(ip) || [];
  while (list.length > 0 && now - list[0] > windowMs) list.shift();
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) {
    for (const [k, v] of hits) {
      if (now - v[v.length - 1] > windowMs) hits.delete(k);
    }
  }
  return list.length > maxPerWindow;
}

function supabaseHeaders(serviceKey) {
  const headers = {
    apikey: serviceKey,
    "Content-Type": "application/json",
  };
  /* Kunci sb_secret_* baru tidak boleh dikirim sebagai Bearer JWT. */
  if (!String(serviceKey || "").startsWith("sb_secret_")) {
    headers.Authorization = `Bearer ${serviceKey}`;
  }
  return headers;
}

export async function runAnswerValidation({
  id,
  token,
  supabaseUrl,
  serviceKey,
  agnesApiKey,
  agnesBaseUrl = DEFAULT_AGNES_BASE,
  agnesModel = DEFAULT_AGNES_MODEL,
  timeoutMs = VALIDATION_TIMEOUT_MS,
  fetchImpl = fetch,
}) {
  if (!UUID_RE.test(String(id || "")) || !String(token || "").trim()) {
    return { status: 400, body: { error: "Permintaan validasi tidak valid." } };
  }
  if (!agnesApiKey || !supabaseUrl || !serviceKey) {
    return {
      status: 501,
      body: { error: "Validasi AI belum dikonfigurasi di server." },
    };
  }

  const base = String(supabaseUrl).replace(/\/+$/, "");
  const headers = supabaseHeaders(serviceKey);
  const cleanToken = String(token).trim().toUpperCase();

  async function fetchResult() {
    const url =
      `${base}/rest/v1/results?id=eq.${encodeURIComponent(id)}` +
      `&token_used=eq.${encodeURIComponent(cleanToken)}` +
      `&select=*`;
    const res = await fetchImpl(url, { headers });
    if (!res.ok) throw new Error(`Supabase results ${res.status}`);
    const rows = await res.json();
    return Array.isArray(rows) ? (rows[0] ?? null) : null;
  }

  async function fetchQuestions() {
    const url =
      `${base}/rest/v1/questions?select=` +
      `id,question_number,indicator,question_text,answer_key,answer_alternatives`;
    const res = await fetchImpl(url, { headers });
    if (!res.ok) throw new Error(`Supabase questions ${res.status}`);
    const rows = await res.json();
    return Array.isArray(rows) ? rows : [];
  }

  async function applyValidation(validation) {
    const res = await fetchImpl(`${base}/rest/v1/rpc/apply_answer_validation`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        p_id: id,
        p_token: cleanToken,
        p_validation: validation,
      }),
    });
    if (!res.ok) throw new Error(`Supabase RPC ${res.status}`);
    return res.json();
  }

  try {
    const result = await fetchResult();
    if (!result) {
      return { status: 404, body: { error: "Hasil tidak ditemukan." } };
    }

    const questions = await fetchQuestions();
    const items = buildValidationItems(result, questions);

    if (items.length === 0) {
      if (result.answers_validation_json != null) {
        return { status: 200, body: { result } };
      }
      const updated = await applyValidation({});
      return { status: 200, body: { result: updated } };
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let content = "";
    try {
      const aiBase = String(agnesBaseUrl || DEFAULT_AGNES_BASE).replace(
        /\/+$/,
        "",
      );
      const res = await fetchImpl(`${aiBase}/chat/completions`, {
        method: "POST",
        signal: ctrl.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${agnesApiKey}`,
        },
        body: JSON.stringify({
          model: agnesModel || DEFAULT_AGNES_MODEL,
          temperature: 0,
          max_tokens: 2500,
          messages: buildValidationMessages(items),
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
      return {
        status: 502,
        body: { error: "Agnes tidak mengembalikan verdict." },
      };
    }

    const updated = await applyValidation(decided);
    return { status: 200, body: { result: updated } };
  } catch {
    return {
      status: 502,
      body: { error: "Validasi AI gagal. Penilaian server tetap dipakai." },
    };
  }
}
