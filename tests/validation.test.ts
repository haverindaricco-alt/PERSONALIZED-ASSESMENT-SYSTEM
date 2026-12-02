import test from "node:test";
import assert from "node:assert/strict";
import {
  buildValidationItems,
  decideValidation,
  extractCoreAnswerKey,
  isNumericKey,
  parseValidationResponse,
  runAnswerValidation,
} from "../supabase/functions/validate-answers/validationCore.js";

test("ekstraksi inti kunci mengenali format pembahasan maupun kunci langsung", () => {
  assert.equal(
    extractCoreAnswerKey(
      "Pembahasan Soal 5\nKunci Jawaban: 4\nRumus Utama: Pada bentuk y=mx+c...",
    ),
    "4",
  );
  assert.equal(
    extractCoreAnswerKey("Pembahasan Soal 10\nKunci Jawaban: y = 3x + 3\n..."),
    "y = 3x + 3",
  );
  assert.equal(extractCoreAnswerKey("5/6"), "5/6");
});

test("kunci numerik dikenali dari inti kunci, persamaan tidak", () => {
  assert.equal(isNumericKey("5/6"), true);
  assert.equal(isNumericKey("0,5"), true);
  assert.equal(isNumericKey("12"), true);
  assert.equal(isNumericKey("Pembahasan Soal 5\nKunci Jawaban: 4\nRumus: ..."), true);
  assert.equal(isNumericKey("y = 3x + 3"), false);
  assert.equal(isNumericKey("Pembahasan Soal 10\nKunci Jawaban: y = 3x + 3\n..."), false);
});

test("butir yang perlu divalidasi dipilih dan menyertakan pembahasan utuh", () => {
  const longDiscussion =
    "Pembahasan Soal 5\nKunci Jawaban: 4\nRumus Utama: Pada bentuk y=mx+c, gradien (m) adalah koefisien variabel x.\n" +
    "Langkah Penyelesaian:\nPersamaan dari soal adalah y=4x+12.\n" +
    "Karena koefisien variabel y sudah bernilai 1, maka gradien m adalah angka yang melekat pada variabel x.\n" +
    "Diperoleh nilai gradien m=4.\nMetode Alternatif (Laju Perubahan Dua Titik Sampel): Saat minggu ke-0 (x=0), y=12 (0,12). Saat minggu ke-1 (x=1), y=16 (1,16). m = (16-12)/(1-0) = 4/1 = 4.";

  const result = {
    answers_json: {
      a: "y=4x + 12\nm=4",
      b: "4",
      c: "lima per enam",
      d: "   ",
      e: "y = 3x + 3",
    },
    answers_correct_json: { a: false, b: true, c: false, d: false, e: true },
    answers_validation_json: null,
  };

  const questions = [
    { id: "a", question_text: "Nilai gradien (m)...", answer_key: longDiscussion, answer_alternatives: [] },
    { id: "b", question_text: "Nilai gradien (m)...", answer_key: longDiscussion, answer_alternatives: [] },
    { id: "c", question_text: "Hitung 5/6", answer_key: "5/6", answer_alternatives: [] },
    { id: "d", question_text: "Kosong", answer_key: "2", answer_alternatives: [] },
    { id: "e", question_text: "Persamaan garis", answer_key: "y = 3x + 3", answer_alternatives: [] },
  ];

  const items = buildValidationItems(result, questions);
  assert.deepEqual(
    items.map((i) => i.id),
    ["a", "c", "e"],
  );
  assert.equal(items[0].kunci_inti, "4");
  assert.ok(items[0].pembahasan_kunci.includes("Metode Alternatif"));
  assert.equal(items[0].jawaban_siswa, "y=4x + 12\nm=4");
  assert.equal(items[0].baseOk, false);
});

test("respons validasi dibersihkan dan dibatasi ke id yang dikirim", () => {
  const raw =
    "```json\n" +
    JSON.stringify({
      hasil: [
        {
          id_butir: "a",
          setara: true,
          keyakinan: 0.95,
          jawaban_akhir_siswa: "m=4",
          alasan: "Nilai gradien 4 sama dengan inti kunci.",
        },
        {
          id_butir: "b",
          setara: false,
          keyakinan: 2,
          jawaban_akhir_siswa: "y=3x-3",
          alasan: "Tanda konstanta berbeda.",
        },
        {
          id_butir: "z",
          setara: true,
          keyakinan: 1,
          jawaban_akhir_siswa: "x",
          alasan: "asing",
        },
      ],
    }) +
    "\n```";

  const out = parseValidationResponse(raw, ["a", "b"]);
  assert.equal(out.a.setara, true);
  assert.equal(out.a.keyakinan, 0.95);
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
    naik: { setara: true, keyakinan: 0.6, jawaban_akhir_siswa: "m=4", alasan: "" },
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

test("pipeline validasi mengambil data, memanggil Agnes, dan menerapkan RPC", async () => {
  const calls = [];
  const fakeFetch = async (url, init = {}) => {
    calls.push({ url: String(url), headers: init.headers, body: init.body });
    const u = String(url);
    if (u.includes("/rest/v1/results")) {
      return new Response(
        JSON.stringify([
          {
            id: "00000000-0000-0000-0000-000000000001",
            token_used: "UJIAN2026",
            answers_json: { q5: "y=4x + 12\nm=4" },
            answers_correct_json: { q5: false },
            answers_validation_json: null,
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (u.includes("/rest/v1/questions")) {
      return new Response(
        JSON.stringify([
          {
            id: "q5",
            question_number: 5,
            indicator: "Gradien",
            question_text: "Nilai gradien (m) dari y=4x+12 adalah...",
            answer_key: "Pembahasan Soal 5\nKunci Jawaban: 4\nRumus: y=mx+c",
            answer_alternatives: [],
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (u.includes("/chat/completions")) {
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  hasil: [
                    {
                      id_butir: "q5",
                      setara: true,
                      keyakinan: 0.96,
                      jawaban_akhir_siswa: "m=4",
                      alasan: "Esensi nilai gradien 4 sama dengan kunci.",
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (u.includes("/rest/v1/rpc/apply_answer_validation")) {
      return new Response(
        JSON.stringify({
          id: "00000000-0000-0000-0000-000000000001",
          score: 100,
          correct_count: 1,
          wrong_count: 0,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  };

  const res = await runAnswerValidation({
    id: "00000000-0000-0000-0000-000000000001",
    token: "ujian2026",
    supabaseUrl: "https://example.supabase.co",
    serviceKey: "sb_secret_test",
    agnesApiKey: "agnes_test",
    fetchImpl: fakeFetch,
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.result.score, 100);
  /* sb_secret_ tidak boleh dikirim pada header Authorization: Bearer */
  assert.equal(calls[0].headers.Authorization, undefined);
  assert.equal(calls[0].headers.apikey, "sb_secret_test");
  const rpcBody = JSON.parse(calls[3].body);
  assert.equal(rpcBody.p_validation.q5.setara, true);
  assert.equal(rpcBody.p_validation.q5.diputuskan, true);
});
