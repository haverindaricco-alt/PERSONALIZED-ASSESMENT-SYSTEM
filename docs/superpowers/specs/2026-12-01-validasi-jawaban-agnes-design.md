# Validasi Jawaban oleh Agnes AI — Desain

## Intent
Penilaian benar/salah saat ini hanya mencocokkan teks jawaban dengan kunci
lewat `canonical_answer`. Siswa yang menulis langkah pengerjaan lengkap lalu
menutup dengan jawaban akhir yang benar (mis. `y=3x+3`) tetap dianggap salah.
Perubahan ini menjadikan Agnes AI sebagai **validator makna**: Agnes membaca
jawaban siswa, mengambil jawaban akhirnya, lalu membandingkan esensi
matematisnya dengan esensi kunci — bukan mencocokkan tulisan.

## Goals
- Jawaban yang esensinya setara dengan kunci dinilai benar, termasuk bila
  jawaban akhir tertanam di dalam uraian langkah.
- Bentuk yang berbeda tetapi setara diterima: urutan suku, persamaan
  ekuivalen, pecahan/desimal, spasi, huruf besar/kecil, satuan/teks tambahan.
- Jawaban yang esensinya berbeda tetap salah (mis. `y=3x-3` vs `y=3x+3`).
- Skor, jumlah benar/salah, peta indikator, dan tinjauan jawaban memakai
  hasil validasi.
- Penilaian tetap berjalan di server; browser tidak bisa memalsukan verdict.

## Non-goals
- Menilai kebenaran *langkah pengerjaan*; analisis proses tetap terpisah dan
  hanya memberi catatan.
- Menjamin Agnes selalu benar. Guru tetap dapat meninjau; hasil validasi
  disimpan agar transparan.
- Mengubah alur timer, focus lock, atau analisis umpan balik yang sudah ada.

## Pendekatan yang dipertimbangkan
1. **Perbaikan deterministik saja** (ambil baris terakhir, normalisasi
   aljabar). Murah dan cepat, tetapi tetap pencocokan bentuk — tidak
   memahami makna, dan tidak memenuhi permintaan.
2. **Validasi AI di browser + RPC publik.** Paling sederhana dan langsung
   jalan di dev, tetapi siswa dapat memanggil RPC dan memalsukan verdict/
   skor. Bertentangan dengan penilaian server-side yang sudah ada.
3. **Validasi AI di server (Cloudflare Function) + RPC khusus service role.**
   Dipilih. Verdict hanya bisa diterapkan oleh server; kunci tetap tidak
   pernah dikirim sebelum grading; konsisten dengan arsitektur sekarang.

## Alur yang dipilih
1. `grade_and_save` tetap menjadi pra-nilai cepat dan **fallback**. Hasil
   langsung tersimpan walau Agnes lambat/gagal.
2. Setelah submit, browser memanggil `POST /api/validate-answers`
   `{ id, token }`.
3. Cloudflare Function mengambil hasil + bank soal dari Supabase memakai
   service role, memilih butir yang perlu divalidasi, memanggil Agnes satu
   kali per siswa, lalu menerapkan verdict lewat RPC
   `apply_answer_validation`.
4. Butir dengan kunci **numerik** yang sudah cocok kanonik tidak dikirim ke
   AI (sudah pasti setara, hemat kuota). Butir dengan kunci **non-numerik**
   (persamaan/rumus/teks) selalu divalidasi AI. Butir numerik yang belum
   cocok tetap divalidasi agar bentuk seperti "lima per enam" atau jawaban
   berbalut langkah bisa diselamatkan.
5. Verdict AI:
   - **Naik** salah → benar bila `setara` dan keyakinan ≥ 0,60.
   - **Turun** benar → salah hanya bila keyakinan ≥ 0,85 (melindungi jawaban
     yang sudah cocok dari kesalahan AI).
   - Di bawah ambang, verdict kanonik dipertahankan; alasan AI tetap dicatat.
6. Jika validasi gagal (belum dikonfigurasi, timeout, rate limit), hasil
   `grade_and_save` dipakai. Halaman hasil mencoba sekali lagi saat dibuka.

## Perubahan teknis
### Database (`supabase/security-patch.sql`, `schema.sql`)
- Kolom baru `results.answers_validation_json jsonb`.
- `canonical_answer`: teks non-numerik mempertahankan `+ - * / = ( ) .`
  agar `y=3x-3` tidak lagi dianggap sama dengan `y=3x+3`.
- RPC baru `apply_answer_validation(p_id, p_token, p_validation jsonb)`:
  - hanya boleh dieksekusi `service_role` (dicek dari JWT claims);
  - memverifikasi id + token;
  - menggabungkan verdict, menghitung ulang `answers_correct_json`, skor,
    jumlah benar/salah, dan `indicator_summary_json`;
  - menyimpan verdict untuk audit.

### Server (`functions/api/validate-answers.js`)
- Endpoint baru; env: `AGNES_API_KEY`, `AGNES_BASE_URL`, `AGNES_MODEL`,
  `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
- Rate limit 60 permintaan/menit per IP (satu kelas tidak tertahan).
- Prompt validator: fokus jawaban akhir, terima bentuk setara, tolak makna
  berbeda, kembalikan JSON `{ hasil: [{ id_butir, setara, keyakinan,
  jawaban_akhir_siswa, alasan }] }`.
- Bila env Supabase belum diisi, balas 501 agar fallback jelas.

### Dev (`vite.config.ts`)
- Middleware dev memanggil fungsi yang sama dengan env dari `.env`, sehingga
  `npm run dev` menguji alur produksi tanpa `wrangler`.

### Klien
- `src/lib/validation.ts`: pemanggil endpoint + timeout; gagal = `null`.
- `src/lib/supabase.ts`: tidak berubah untuk siswa (RPC validasi tidak
  diekspos ke anon).
- `Quiz.tsx`: setelah `gradeAndSave`, panggil validasi; navigasi memakai baris
  hasil terbaru. Kegagalan validasi tidak memblokir submit.
- `Result.tsx`: bila `answers_validation_json` masih kosong, coba validasi
  sekali; analisis Agnes menunggu validasi selesai/dipastikan gagal agar
  memakai status terbaru.
- `types.ts`: tipe `AnswerValidationEntry` + kolom opsional di `ResultRow`.
- Tinjauan jawaban: catatan kecil untuk butir yang diputuskan Agnes
  (jawaban akhir yang dibaca + alasan singkat), terutama saat naik/turun.

### Prompt analisis
- Ubah instruksi "jangan menilai ulang kunci" menjadi: status benar/salah
  berasal dari pencocokan kanonik + validasi kesetaraan Agnes; AI analisis
  memakai status itu dan tidak mengubahnya.

### Dokumentasi
- `README.md`: alur validasi, env baru, dan batasannya.
- `.env.example`: `SUPABASE_SERVICE_ROLE_KEY` untuk dev (tanpa awalan VITE).

## Konfigurasi baru
- Cloudflare Pages env: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
  (jangan pakai awalan `VITE_`).
- Dev `.env`: `SUPABASE_SERVICE_ROLE_KEY`.
- Tanpa konfigurasi ini fitur nonaktif dan penilaian kembali ke kanonik.

## Risiko & mitigasi
- **AI keliru** → ambang keyakinan berbeda untuk naik/turun, fallback
  kanonik, verdict disimpan, catatan transparan, guru dapat meninjau.
- **Rate limit kelas** → kuota endpoint 60/menit per IP; fallback bila habis.
- **Latensi submit** → satu panggilan AI; modal submit sudah menampilkan
  proses; timeout 25 detik.
- **Service role key** → hanya di server; RPC menolak selain `service_role`;
  tidak pernah masuk bundle browser.
- **Bank soal berubah setelah ujian** → validasi hanya menyentuh butir yang
  sudah ada di `answers_correct_json`.

## Kriteria selesai
- Kasus pada gambar (uraian lengkap dengan `y=3x+3`) divalidasi benar.
- `y=3x-3` tidak dianggap setara dengan `y=3x+3`.
- Skor, jumlah benar/salah, dan peta indikator konsisten setelah validasi.
- Tanpa konfigurasi AI, aplikasi tetap berjalan dengan penilaian kanonik.
- `npm run typecheck` dan tes yang ada lulus.
