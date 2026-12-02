import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { Bot, Check, X, TimerOff } from "lucide-react";
import { Card, IndicatorBar, Reveal } from "../../components/ui";
import { AppNavbar } from "../../components/nav";
import { MathText } from "../../components/MathText";
import {
  errorMessage,
  fetchStudentQuestionMap,
  getResultForStudent,
  attachRecommendation,
} from "../../lib/supabase";
import { formatIdDateTime, formatScore } from "../../lib/scoring";
import { analyzeStudent } from "../../lib/agnes";
import { requestAnswerValidation } from "../../lib/validation";
import {
  buildAnalysisInput,
  parseStudentAnalysis,
} from "../../lib/analysis";
import { StudentFeedbackView } from "../../components/StudentFeedbackView";
import {
  classifyCompletion,
  type AnswerValidationEntry,
  type ResultRow,
  type StudentAnalysis,
  type StudentQuestion,
} from "../../types";

const btnPrimaryLink =
  "press focus-ring inline-flex items-center justify-center rounded-pill bg-primary px-[22px] py-[11px] text-body text-white";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface LocState {
  row?: ResultRow;
}

export default function Result() {
  const [params] = useSearchParams();
  const navigateState = useLocation().state as LocState | null;
  const id = params.get("id");
  const tokenParam = params.get("t");

  const [result, setResult] = useState<ResultRow | null>(
    navigateState?.row ?? null,
  );
  const [questionMap, setQuestionMap] = useState<Map<string, StudentQuestion>>(
    () => new Map(),
  );
  const [questionMapReady, setQuestionMapReady] = useState(false);
  const [loading, setLoading] = useState(!navigateState?.row);
  const [error, setError] = useState<string | null>(null);
  const [recPending, setRecPending] = useState(false);
  const [validationSettled, setValidationSettled] = useState(false);
  const [validationUnavailable, setValidationUnavailable] = useState(false);
  const [reanalyzeAfterValidation, setReanalyzeAfterValidation] = useState(false);
  const validationTried = useRef(false);

  useEffect(() => {
    document.title = "Hasil Ujian — Personalized Assessment";
    /* Bila dibuka dengan id yang tak valid, langsung pesan tanpa mengenal */
    if (navigateState?.row) return;
    let alive = true;
    async function load() {
      if (!id || !UUID_RE.test(id) || !tokenParam) {
        setError(
          "Tautan hasil tidak valid. Buka hasil dari halaman ujian Anda.",
        );
        return;
      }
      try {
        const row = await getResultForStudent(id, tokenParam);
        if (alive) setResult(row);
      } catch (err) {
        if (alive) setError(errorMessage(err));
      } finally {
        if (alive) setLoading(false);
      }
    }
    void load();
    return () => {
      alive = false;
    };
  }, [id, tokenParam, navigateState]);

  /* Peta soal (tanpa kunci) untuk tinjauan jawaban. */
  useEffect(() => {
    let alive = true;
    void fetchStudentQuestionMap()
      .then((m) => {
        if (alive) {
          setQuestionMap(m);
          setQuestionMapReady(true);
        }
      })
      .catch(() => {
        if (alive) setQuestionMapReady(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  /* Bila submit sempat gagal memvalidasi atau hasil lama belum divalidasi,
     coba sekali lagi sebelum analisis disusun agar memakai status terbaru. */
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
      if (updated) {
        const changed = Object.values(
          updated.answers_validation_json ?? {},
        ).some(
          (v) =>
            v.diputuskan &&
            ((v.status_awal === "salah" && v.setara) ||
              (v.status_awal === "benar" && !v.setara)),
        );
        if (changed && (updated.ai_recommendation ?? "").length > 0) {
          setReanalyzeAfterValidation(true);
        }
        setResult(updated);
      } else {
        setValidationUnavailable(true);
      }
      setValidationSettled(true);
    });
    return () => {
      alive = false;
    };
  }, [result]);

  /* Analisis langkah & umpan balik Agnes AI menyusul setelah grading
     instan (RACE-01). Data butir lengkap dikirim agar AI dapat menelusuri
     langkah, bukan hanya skor indikator. */
  useEffect(() => {
    if (!result || !questionMapReady || !validationSettled) return;
    const existing = result.ai_recommendation ?? "";
    const brokenJson =
      existing.trim().startsWith("{") && !parseStudentAnalysis(existing);
    const staleFallback = existing.includes(
      "Belum dapat dipastikan tanpa pemeriksaan langkah oleh guru.",
    );
    if (
      existing.length > 0 &&
      !brokenJson &&
      !staleFallback &&
      !reanalyzeAfterValidation
    ) {
      return;
    }

    let alive = true;
    async function run() {
      if (!result) return;
      setRecPending(true);
      const input = buildAnalysisInput(result, questionMap);
      const analysis = await analyzeStudent(input);
      const raw = JSON.stringify(analysis);
      try {
        await attachRecommendation(result.id, result.token_used, raw);
      } catch {
        /* tetap tampilkan analisis lokal walau gagal menyimpan */
      }
      if (alive) {
        setReanalyzeAfterValidation(false);
        setResult({ ...result, ai_recommendation: raw });
        setRecPending(false);
      }
    }
    void run();
    return () => {
      alive = false;
    };
  }, [result, questionMap, questionMapReady, validationSettled, reanalyzeAfterValidation]);

  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-canvas">
        <AppNavbar title="Hasil Ujian" badge="Memuat" />
        <div className="flex flex-col items-center justify-center py-40">
          <div className="h-40 w-72 animate-pulse rounded-card bg-parchment" />
          <div className="mt-8 h-4 w-56 animate-pulse rounded-pill bg-parchment" />
        </div>
      </div>
    );
  }

  if (!result) {
    return (
      <div className="min-h-[100dvh] bg-canvas">
        <AppNavbar title="Hasil Ujian" />
        <div className="mx-auto flex max-w-md flex-col items-center px-6 py-40 text-center">
          <p className="text-body-strong text-ink">
            {error ?? "Hasil tidak ditemukan."}
          </p>
          <Link to="/" className={btnPrimaryLink + " mt-8"}>
            Kembali ke Beranda
          </Link>
        </div>
      </div>
    );
  }

  const summary = result.indicator_summary_json ?? [];
  const kind = classifyCompletion(result.completion_status);
  const analysis: StudentAnalysis | null = parseStudentAnalysis(
    result.ai_recommendation,
  );
  const rawRecommendation = result.ai_recommendation ?? "";
  const recParts =
    analysis || rawRecommendation.trim().startsWith("{")
      ? []
      : buildRecommendationParts(rawRecommendation);

  return (
    <div className="min-h-[100dvh] bg-canvas">
      <AppNavbar
        title="Hasil Ujian"
        badge="Laporan"
        actions={
          <Link
            to="/student/entry"
            className="press focus-ring inline-flex items-center rounded-full bg-primary px-3.5 py-1.5 text-caption-strong text-white hover:bg-focus shadow-xs"
          >
            Ujian Baru
          </Link>
        }
      />

      {/* Tile gelap: skor utama */}
      <section className="bg-tile-1 px-6 pb-14 pt-24 sm:pt-28 text-center sm:px-8">
        <p className="text-caption-strong text-white/60">
          Hasil Ujian {formatIdDateTime(result.created_at)}
        </p>
        <h1 className="text-display-lg mt-2 text-white">{result.student_name}</h1>

        <span
          className={
            "mt-4 inline-flex items-center gap-2 rounded-pill px-4 py-1.5 text-caption-strong " +
            (kind === "done"
              ? "bg-ok/15 text-ok"
              : kind === "timeout"
                ? "bg-warn/15 text-warn"
                : "bg-bad/15 text-bad")
          }
        >
          {kind === "done" ? (
            <Check className="size-4" />
          ) : kind === "timeout" ? (
            <TimerOff className="size-4" />
          ) : (
            <X className="size-4" />
          )}
          {result.completion_status}
        </span>

        <p className="text-hero-display mt-8 text-white tabular-nums">
          {formatScore(result.score)}
        </p>
        <p className="text-caption mt-1 text-muted-dark">
          Nilai skala 100 dari {result.total_questions} soal
        </p>

        <div className="mx-auto mt-8 grid max-w-md grid-cols-2 gap-4">
          <Card className="product-shadow p-5">
            <div className="flex items-center gap-1.5">
              <Check className="size-4 text-ok" />
              <p className="text-caption text-ink-48">Jawaban Benar</p>
            </div>
            <p className="text-display-lg mt-1 text-ok tabular-nums">
              {result.correct_count}
            </p>
          </Card>
          <Card className="product-shadow p-5">
            <div className="flex items-center gap-1.5">
              <X className="size-4 text-bad" />
              <p className="text-caption text-ink-48">Jawaban Salah</p>
            </div>
            <p className="text-display-lg mt-1 text-bad tabular-nums">
              {result.wrong_count}
            </p>
          </Card>
        </div>
      </section>

      {/* Tile putih: peta penguasaan indikator */}
      <section className="px-6 py-16 sm:px-8">
        <Reveal className="mx-auto max-w-2xl">
          <h2 className="text-display-md text-ink">Peta Penguasaan Indikator</h2>
          <p className="text-caption mt-2 text-ink-48">
            Hijau 75% ke atas, kuning 50 sampai 74%, merah di bawah 50%.
          </p>
          <div className="mt-8 flex flex-col gap-6">
            {summary.length === 0 ? (
              <p className="text-caption text-ink-48">
                Ringkasan indikator tidak tersedia untuk hasil ini.
              </p>
            ) : (
              summary.map((item) => (
                <IndicatorBar key={item.indicator} item={item} />
              ))
            )}
          </div>
        </Reveal>
      </section>

      {/* Tile gelap: umpan balik belajar Agnes AI */}
      <section className="bg-tile-2 px-6 py-16 sm:px-8">
        <div className="mx-auto max-w-2xl">
          <div className="flex items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-full bg-white/10">
              <Bot className="size-5 text-link-dark" strokeWidth={1.5} />
            </span>
            <div>
              <p className="text-body-strong text-white">
                Umpan Balik Belajar
              </p>
              <p className="text-caption text-muted-dark">
                Analisis langkah dan indikator oleh Agnes AI (agnes-2.5-flash)
              </p>
            </div>
          </div>

          <Reveal delay={100}>
            {analysis ? (
              <div className="mt-8">
                <StudentFeedbackView
                  feedback={analysis.umpan_balik_siswa}
                  tone="dark"
                />
              </div>
            ) : recParts.length === 0 ? (
              <p className="text-lead-airy mt-8 text-white">
                {recPending
                  ? "Umpan balik belajar Agnes AI sedang disiapkan…"
                  : "Umpan balik belum tersedia untuk hasil ini."}
              </p>
            ) : (
              <div className="mt-8 flex flex-col gap-4">
                {recParts.map((part, i) => (
                  <RecommendationRow key={i} part={part} />
                ))}
              </div>
            )}
          </Reveal>
        </div>
      </section>

      {/* Tile putih: tinjauan jawaban */}
      <section className="px-6 py-16 sm:px-8">
        <div className="mx-auto max-w-2xl">
          <Reveal>
            <h2 className="text-display-md text-ink">Tinjauan Jawaban</h2>
          </Reveal>
          {validationUnavailable && (
            <p className="text-caption mt-3 text-ink-48">
              Validasi kesetaraan Agnes AI belum tersedia. Jawaban dinilai
              dengan pencocokan bentuk baku.
            </p>
          )}

          <div className="mt-8 flex flex-col">
            {buildReviewRows(result, questionMap).map((row) => (
              <div
                key={row.number}
                className={"py-6 border-t border-hairline"}
              >
                <div className="flex items-start gap-4">
                  <span className="text-caption-strong mt-1 w-6 shrink-0 text-ink-48 tabular-nums">
                    {row.number || "·"}
                  </span>
                  <div className="grow">
                    <p className="text-body text-ink">{row.text}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-1">
                      <span
                        className={
                          "rounded-pill px-3 py-1 text-caption-strong " +
                          (row.isCorrect
                            ? "bg-ok/10 text-ok"
                            : "bg-bad/10 text-bad")
                        }
                      >
                        {row.isCorrect ? "Benar" : "Salah"}
                      </span>
                      <p className="text-caption text-ink-48">
                        Jawabanmu:{" "}
                        <MathText
                          text={row.yourAnswer}
                          className={row.isCorrect ? "text-ok" : "text-bad"}
                        />
                      </p>
                      {!row.isCorrect && row.key && (
                        <p className="text-caption text-ink-48">
                          Kunci: <MathText text={row.key} className="text-ink" />
                        </p>
                      )}
                      {row.validation?.diputuskan &&
                      ((row.validation.status_awal === "salah" &&
                        row.validation.setara) ||
                        (row.validation.status_awal === "benar" &&
                          !row.validation.setara)) ? (
                        <p className="text-caption w-full text-ink-48">
                          {row.validation.setara ? (
                            <>
                              Agnes membaca jawaban akhirmu:{" "}
                              <MathText
                                text={row.validation.jawaban_akhir_siswa}
                                className="text-ink"
                              />{" "}
                              — esensinya setara dengan kunci.
                            </>
                          ) : (
                            <>
                              Agnes menilai esensi jawaban ini belum setara
                              dengan kunci.
                              {row.validation.alasan
                                ? ` ${row.validation.alasan}`
                                : ""}
                            </>
                          )}
                        </p>
                      ) : (
                        !row.isCorrect &&
                        row.validation?.alasan && (
                          <p className="text-caption w-full text-ink-48">
                            Catatan Agnes: {row.validation.alasan}
                          </p>
                        )
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-10 flex">
            <Link to="/" className={btnPrimaryLink}>
              Kembali ke Beranda
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}

/* ---------- Render rekomendasi ---------- */

/**
 * Satu baris rekomendasi dipetakan ke tiga bentuk tampilan:
 * - "panel": bagian naratif (Kekuatan/Fokus) dengan chip label di atas
 * - "step":  langkah aksi (Langkah 1-3 atau "1)" legacy) dengan nomor lingkar
 * - "prose": teks bebas gaya lama, dirender apa adanya
 */
interface RecPart {
  kind: "panel" | "step" | "prose";
  label?: string;
  step?: number;
  text: string;
}

const LABELED_LINE_RE = /^(Kekuatan|Fokus|Langkah ([1-3])):\s*(.*)$/;
const LEGACY_STEP_RE = /^([1-3])\)\s*(.*)$/;

function buildRecommendationParts(model: string): RecPart[] {
  const parts: RecPart[] = [];
  for (const line of model.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const labeled = LABELED_LINE_RE.exec(trimmed);
    if (labeled) {
      parts.push({
        kind: labeled[1] === "Kekuatan" || labeled[1] === "Fokus" ? "panel" : "step",
        label: labeled[1],
        step: labeled[2] ? Number(labeled[2]) : undefined,
        text: labeled[3].trim(),
      });
      continue;
    }
    const legacy = LEGACY_STEP_RE.exec(trimmed);
    if (legacy) {
      parts.push({ kind: "step", step: Number(legacy[1]), text: legacy[2].trim() });
      continue;
    }
    parts.push({ kind: "prose", text: trimmed });
  }
  return parts;
}

const chipLabelClass =
  "inline-flex items-center rounded-chip bg-white/10 px-3.5 py-1.5 text-caption-strong text-white/80";

function RecommendationRow({ part }: { part: RecPart }) {
  if (!part.text) return null;

  if (part.kind === "panel") {
    return (
      <div className="rounded-card border border-white/10 bg-white/5 p-5 sm:p-6">
        <span className={chipLabelClass}>{part.label}</span>
        <p className="text-body mt-3 text-white/90">{part.text}</p>
      </div>
    );
  }

  if (part.kind === "step") {
    return (
      <div className="flex items-start gap-4 rounded-card border border-white/10 bg-white/5 p-5 sm:p-6 sm:gap-5">
        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-white/10 text-caption-strong text-link-dark tabular-nums">
          {part.step ?? ""}
        </span>
        <p className="text-body text-white/90">{part.text}</p>
      </div>
    );
  }

  return <p className="text-lead-airy text-white">{part.text}</p>;
}

/* ---------- Utilitas tinjauan ---------- */

interface ReviewRow {
  number: number;
  text: string;
  isCorrect: boolean;
  yourAnswer: string;
  key?: string;
  validation?: AnswerValidationEntry;
}

function buildReviewRows(
  result: ResultRow,
  questionMap: Map<string, StudentQuestion>,
): ReviewRow[] {
  /* Benar/salah dan kunci datang dari grading server (answers_correct_json
     + answers_key_json) — bank di klien tidak pernah memegang kunci. */
  const answerMap = result.answers_json ?? {};
  const correctMap = result.answers_correct_json ?? {};
  const keyMap = result.answers_key_json ?? {};
  const validationMap = result.answers_validation_json ?? {};
  const rows: ReviewRow[] = [];

  for (const [qid, answer] of Object.entries(answerMap)) {
    const q = questionMap.get(qid);
    rows.push({
      number: q?.question_number ?? 0,
      text: q?.question_text ?? "(Soal ini sudah tidak tersedia di bank.)",
      isCorrect: correctMap[qid] === true,
      yourAnswer: answer.trim() || "—",
      key: keyMap[qid],
      validation: validationMap[qid],
    });
  }

  /* Tampilkan nomor soal asli, bukan urutan acak saat ujian. */
  return rows.sort((a, b) => a.number - b.number);
}
