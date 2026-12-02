import type {
  ClassReport,
  ResultRow,
  StudentAnalysis,
  StudentAnalysisInput,
} from "../types";
import type { ClassOverview } from "./analysis";
import {
  buildClassPromptData,
  buildFallbackStudentAnalysis,
  parseClassReport,
  parseStudentAnalysis,
  statusFromPercentage,
} from "./analysis";

/* ============================================================
   Agnes AI via Cloudflare Pages Function (/api/agnes-proxy).
   Produksi: kunci ADA DI SERVER (AGNES_API_KEY env Cloudflare),
   tidak pernah masuk bundle browser (SEC-05).
   Dev: bila proxy lokal belum ada, boleh memanggil langsung
   memakai VITE_AGNES_API_KEY (hanya dieksekusi saat mode dev).
   ============================================================ */

const PROXY_URL = "/api/agnes-proxy";
const TIMEOUT_MS = 90_000;
const DEFAULT_BASE = "https://apihub.agnes-ai.com/v1";
const DEFAULT_MODEL = "agnes-2.5-flash";
const MAX_USER_CHARS = 18_000;

const DEV_KEY = import.meta.env.DEV
  ? import.meta.env.VITE_AGNES_API_KEY || ""
  : "";
const DEV_BASE = import.meta.env.DEV
  ? import.meta.env.VITE_AGNES_BASE_URL || DEFAULT_BASE
  : DEFAULT_BASE;
const DEV_MODEL = import.meta.env.DEV
  ? import.meta.env.VITE_AGNES_MODEL || DEFAULT_MODEL
  : DEFAULT_MODEL;

/* ============================================================
   PROMPT PER SISWA — analisis langkah + umpan balik + laporan guru
   ============================================================ */

const STUDENT_PROMPT = `PERAN
Kamu adalah asisten analisis asesmen formatif untuk materi Persamaan Garis Lurus (PGL) kelas VIII SMP. Tugasmu menganalisis jawaban dan langkah pengerjaan siswa, menyusun umpan balik personal untuk siswa, dan menyusun laporan belajar untuk guru. Kamu adalah alat bantu analisis. Kamu tidak mengambil keputusan pedagogis akhir; keputusan tindak lanjut ada pada guru.

KONTEKS ASESMEN
- Bentuk soal: isian. Siswa menuliskan seluruh rumus dan langkah pengerjaan, lalu jawaban akhir.
- Setiap butir soal terkait dengan satu indikator. Gunakan nama indikator PERSIS seperti pada data masukan (jangan menggantinya dengan kode lain).
- Rumus acuan: y = mx + c; m = (y2 − y1)/(x2 − x1); y − y1 = m(x − x1); garis sejajar m1 = m2; garis tegak lurus m1 × m2 = −1.
- Ambang penguasaan indikator: indikator dianggap dikuasai jika >= 70% butirnya benar (50-69% Perlu Diperkuat; < 50% Belum Dikuasai).
- Gunakan status benar/salah hasil penilaian sistem (pencocokan bentuk baku dan validasi kesetaraan makna oleh Agnes) untuk jawaban akhir. Jangan menilai ulang kunci jawaban.
- Jika tersedia bidang "validasi_agnes" pada butir, manfaatkan catatan tersebut karena sudah membandingkan esensi jawaban akhir siswa dengan inti kunci jawaban ("kunci_inti").

LANGKAH ANALISIS (ikuti berurutan, ringkas agar JSON selalu utuh)
1. Gunakan penguasaan per indikator sesuai "ringkasan_indikator" pada data masukan.
2. Pada "analisis_butir", sertakan HANYA butir yang dijawab siswa (jangan sertakan butir "(kosong)" agar keluaran ringkas dan cepat). Untuk setiap butir yang dijawab:
   a. Bandingkan esensi langkah dan jawaban akhir siswa dengan "kunci_inti" dan "kunci_jawaban". Tentukan langkah atau bagian pertama yang keliru (atau null jika benar).
   b. Jika jawaban akhir benar tetapi penalarannya keliru atau tidak masuk akal, tandai catatan_proses sebagai "benar tetapi proses perlu diperiksa".
   c. Tentukan jenis kesalahan: konseptual | prosedural | perhitungan | terbawa dari langkah sebelumnya | tidak dapat ditentukan | tidak ada.
3. Susun "umpan_balik_siswa" ("pembuka", "per_indikator", "penutup") dengan bahasa Indonesia hangat untuk kelas VIII SMP. Pada "per_indikator", utamakan indikator yang belum dikuasai atau memiliki jawaban salah (maksimal 5 indikator paling penting agar ringkas), 1–2 kalimat padat per bidang:
   - "yang_sudah_baik": apresiasi bagian yang sudah tepat atau usaha siswa.
   - "yang_perlu_diperkuat": jelaskan kekeliruan atau bagian yang belum tuntas tanpa membocorkan penyelesaian lengkap.
   - "kemungkinan_penyebab": WAJIB menggali kesalahan dan dugaan penyebabnya dari perbandingan esensi jawaban siswa terhadap esensi kunci jawaban (serta "validasi_agnes" bila ada), misalnya salah memahami apa yang ditanyakan soal, keliru tanda negatif/positif, tertukar koordinat, atau salah memindahkan ruas. DILARANG menulis kalimat pasif seperti "Belum dapat dipastikan tanpa pemeriksaan langkah oleh guru". Jika seluruh butir pada indikator tersebut "(kosong)", nyatakan singkat bahwa siswa belum menuliskan jawaban pada indikator tersebut.
   - "langkah_perbaikan": 1–2 langkah latihan konkret.
   - "petunjuk": 1 pertanyaan penuntun singkat.
4. Susun "laporan_guru" secara ringkas (maksimal 2 kalimat per bidang) dan tandai dugaan dengan kata "diduga" atau "kemungkinan".

FORMAT KELUARAN (JSON valid, tanpa markdown atau teks di luar JSON)
{
  "id_siswa": "...",
  "ringkasan_indikator": [
    {"indikator": "Grafik PGL", "nama": "Grafik PGL", "benar": 0, "total": 0, "status": "Dikuasai | Perlu Diperkuat | Belum Dikuasai"}
  ],
  "analisis_butir": [
    {
      "id_butir": "...",
      "indikator": "...",
      "jawaban_akhir": "benar | salah",
      "langkah_pertama_keliru": "kutipan/deskripsi singkat bagian yang keliru, atau null",
      "jenis_kesalahan": "konseptual | prosedural | perhitungan | terbawa dari langkah sebelumnya | tidak dapat ditentukan | tidak ada",
      "catatan_proses": "ringkas 1 kalimat"
    }
  ],
  "umpan_balik_siswa": {
    "pembuka": "1–2 kalimat apresiasi dan gambaran umum usaha siswa.",
    "per_indikator": [
      {
        "indikator": "Nama indikator PERSIS seperti pada data",
        "yang_sudah_baik": "1 kalimat ringkas",
        "yang_perlu_diperkuat": "1–2 kalimat ringkas",
        "kemungkinan_penyebab": "1–2 kalimat dugaan penyebab dari perbandingan esensi jawaban siswa vs inti kunci",
        "langkah_perbaikan": ["...", "..."],
        "petunjuk": "1 pertanyaan penuntun singkat"
      }
    ],
    "penutup": "1 kalimat penyemangat dan fokus latihan berikutnya."
  },
  "laporan_guru": {
    "gambaran_umum": "2 kalimat ringkas",
    "indikator_dikuasai": ["..."],
    "indikator_perlu_perhatian": [
      {"indikator": "...", "dugaan_jenis_kesalahan": "konseptual | prosedural | perhitungan | tidak dapat ditentukan", "bukti": "ringkas", "pola_berulang": true, "rekomendasi_tindak_lanjut": "1 kalimat"}
    ],
    "butir_benar_proses_perlu_diperiksa": ["id_butir"],
    "catatan_kehati_hatian": "1 kalimat singkat"
  }
}`;

/* ============================================================
   PROMPT TINGKAT KELAS — ringkasan untuk guru
   ============================================================ */

const CLASS_PROMPT = `PERAN
Kamu adalah asisten analisis asesmen formatif PGL kelas VIII SMP. Tugasmu menyusun ringkasan belajar satu kelas untuk guru berdasarkan data agregat yang diberikan. Kamu alat bantu analisis; keputusan pedagogis akhir tetap pada guru.

KONTEKS
- Data berisi agregat penguasaan per indikator, ringkasan nilai tiap siswa, status pengerjaan, dan catatan analisis per siswa bila tersedia.
- Indikator PGL: I1 gradien dari informasi yang diberikan; I2 gradien dari dua titik; I3 persamaan garis dari gradien dan titik; I4 persamaan garis dari dua titik; I5 hubungan dua garis sejajar/tegak lurus; I6 interpretasi persamaan dan grafik; I7 masalah kontekstual.
- Gunakan label indikator PERSIS seperti pada data.
- Gunakan HANYA data yang dikirim. Jangan mengarang nilai, nama siswa, butir, atau indikator.
- Sebut dugaan dengan "diduga" atau "kemungkinan" dan dasarkan pada bukti yang ada.
- Jangan menyebut siswa dengan label menghakimi. Fokus pada kebutuhan belajar.
- Ringkas, berbasis indikator, dan dapat ditindaklanjuti guru.

FORMAT KELUARAN
Balas HANYA JSON valid tanpa markdown atau teks lain:
{
  "gambaran_umum": "2-4 kalimat ringkas tentang kondisi kelas, kekuatan, dan kebutuhan utama",
  "penguasaan_indikator": [
    {"indikator": "...", "persentase": 0, "status_kelas": "Dikuasai | Perlu Diperkuat | Belum Dikuasai", "catatan": "penjelasan singkat"}
  ],
  "pola_kesalahan": [
    {"indikator": "...", "dugaan_jenis_kesalahan": "konseptual | prosedural | perhitungan | tidak dapat ditentukan", "bukti": "bukti dari data", "pola_berulang": true, "rekomendasi_tindak_lanjut": "..."}
  ],
  "siswa_perlu_perhatian": [
    {"nama": "...", "alasan": "alasan berbasis data"}
  ],
  "rekomendasi_pembelajaran": ["langkah konkret untuk pertemuan berikutnya"],
  "catatan_kehati_hatian": "bagian yang perlu dikonfirmasi guru"
}`;

/* ---------- Pemanggilan API ---------- */

interface ChatChoice {
  message?: { content?: string };
}

interface ChatResponse {
  choices?: ChatChoice[];
}

async function chatComplete(
  system: string,
  user: string,
  maxTokens: number,
): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const payload = {
    temperature: 0.2,
    max_tokens: maxTokens,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  };
  try {
    try {
      const res = await fetch(PROXY_URL, {
        method: "POST",
        signal: ctrl.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`Proxy merespons ${res.status}`);
      const data = (await res.json()) as { content?: string };
      return (data.content || "").trim();
    } catch (err) {
      if (!import.meta.env.DEV || !DEV_KEY) throw err;
      const res = await fetch(`${DEV_BASE}/chat/completions`, {
        method: "POST",
        signal: ctrl.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${DEV_KEY}`,
        },
        body: JSON.stringify({ ...payload, model: DEV_MODEL }),
      });
      if (!res.ok) throw new Error(`Agnes API merespons ${res.status}`);
      const data = (await res.json()) as ChatResponse;
      return (data.choices?.[0]?.message?.content || "").trim();
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Jaga agar data siswa tetap di bawah batas proxy tanpa memotong JSON. */
function fitStudentData(input: StudentAnalysisInput): string {
  let current = input;
  let json = JSON.stringify(current);
  while (json.length > MAX_USER_CHARS && current.daftar_butir.length > 1) {
    current = {
      ...current,
      daftar_butir: current.daftar_butir.slice(0, -1),
    };
    json = JSON.stringify(current);
  }
  return json;
}

/** Analisis satu siswa. Selalu mengembalikan struktur yang aman dipakai UI. */
export async function analyzeStudent(
  input: StudentAnalysisInput,
): Promise<StudentAnalysis> {
  try {
    const raw = await chatComplete(STUDENT_PROMPT, fitStudentData(input), 6500);
    const parsed = parseStudentAnalysis(raw);
    if (parsed) {
      return {
        ...parsed,
        id_siswa: input.id_siswa,
        version: 2,
        generated_at: new Date().toISOString(),
      };
    }
  } catch {
    /* fallback deterministik di bawah */
  }
  return buildFallbackStudentAnalysis(input);
}

function fallbackClassReport(
  token: string,
  overview: ClassOverview,
): ClassReport {
  const weak = [...overview.indicators]
    .filter((i) => i.percentage < 70)
    .sort((a, b) => a.percentage - b.percentage);
  const strongest = [...overview.indicators].sort(
    (a, b) => b.percentage - a.percentage,
  )[0];

  return {
    version: 2,
    token,
    jumlah_siswa: overview.students,
    gambaran_umum:
      `Kelas terdiri dari ${overview.students} siswa dengan rata-rata nilai ` +
      `${overview.averageScore.toLocaleString("id-ID", {
        maximumFractionDigits: 2,
      })}. ` +
      (strongest
        ? `Penguasaan kelas tertinggi pada ${strongest.indicator} (${Math.round(
            strongest.percentage,
          )}%).`
        : "Belum ada data indikator.") +
      (weak[0]
        ? ` Indikator yang paling perlu perhatian adalah ${weak[0].indicator} (${Math.round(
            weak[0].percentage,
          )}%).`
        : ""),
    penguasaan_indikator: overview.indicators.map((i) => ({
      indikator: i.indicator,
      persentase: Math.round(i.percentage * 10) / 10,
      status_kelas: statusFromPercentage(i.percentage),
      catatan: `${i.correct}/${i.total} butir benar; ${i.studentsMastered} siswa mencapai ambang 70%.`,
    })),
    pola_kesalahan: overview.patterns,
    siswa_perlu_perhatian: overview.attention.slice(0, 10),
    rekomendasi_pembelajaran:
      weak.length > 0
        ? [
            `Ulangi konsep dasar ${weak[0].indicator} dengan contoh terbimbing sebelum latihan mandiri.`,
            "Bahas dua atau tiga kesalahan langkah yang paling sering muncul, tanpa menyebut nama siswa.",
            "Beri latihan singkat serupa dan periksa langkah awal siswa, bukan hanya jawaban akhir.",
          ]
        : [
            "Pertahankan penguasaan dengan soal penerapan yang lebih bervariasi.",
            "Beri tantangan kontekstual untuk menguatkan penalaran.",
          ],
    catatan_kehati_hatian:
      overview.analyzed > 0
        ? `Ringkasan memakai ${overview.analyzed} analisis siswa yang tersedia. Dugaan penyebab kesalahan tetap perlu dikonfirmasi guru.`
        : "Belum ada analisis langkah per siswa. Ringkasan disusun dari data benar/salah saja.",
    generated_at: new Date().toISOString(),
  };
}

/** Ringkasan satu kelas untuk guru. */
export async function summarizeClass(
  token: string,
  results: ResultRow[],
  overview: ClassOverview,
): Promise<ClassReport> {
  const data = buildClassPromptData(token, results, overview);
  try {
    const raw = await chatComplete(
      CLASS_PROMPT,
      data.slice(0, MAX_USER_CHARS),
      3000,
    );
    const parsed = parseClassReport(raw, token, overview.students);
    if (parsed) {
      /* Jangan biarkan AI menambah indikator/siswa yang tidak ada di data. */
      const knownIndicators = new Set(
        overview.indicators.map((i) => i.indicator),
      );
      if (knownIndicators.size > 0) {
        parsed.penguasaan_indikator = parsed.penguasaan_indikator.filter((i) =>
          knownIndicators.has(i.indikator),
        );
        parsed.pola_kesalahan = parsed.pola_kesalahan.filter((p) =>
          knownIndicators.has(p.indikator),
        );
      }

      const knownStudents = new Set(
        results.map((r) => r.student_name.toLowerCase().trim()),
      );
      parsed.siswa_perlu_perhatian = parsed.siswa_perlu_perhatian.filter(
        (s) => knownStudents.has(s.nama.toLowerCase().trim()),
      );

      /* Pastikan semua indikator pada data tetap muncul. */
      const known = new Set(
        parsed.penguasaan_indikator.map((i) => i.indikator),
      );
      for (const i of overview.indicators) {
        if (!known.has(i.indicator)) {
          parsed.penguasaan_indikator.push({
            indikator: i.indicator,
            persentase: Math.round(i.percentage * 10) / 10,
            status_kelas: statusFromPercentage(i.percentage),
            catatan: `${i.correct}/${i.total} butir benar.`,
          });
        }
      }
      return parsed;
    }
  } catch {
    /* fallback deterministik */
  }
  return fallbackClassReport(token, overview);
}
