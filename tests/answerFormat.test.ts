import test from "node:test";
import assert from "node:assert/strict";
import { canonicalAnswer, extractCoreAnswerKey } from "../src/lib/answerFormat.ts";

test("bentuk pecahan setara memiliki kanonik yang sama", () => {
  assert.equal(canonicalAnswer("1/2"), "0.500");
  assert.equal(canonicalAnswer("2/4"), "0.500");
  assert.equal(canonicalAnswer("0,5"), "0.500");
});

test("desimal berulang dibandingkan dengan presisi tiga angka", () => {
  assert.equal(canonicalAnswer("5/6"), "0.833");
  assert.equal(canonicalAnswer("0,833"), "0.833");
  assert.notEqual(canonicalAnswer("0,83"), canonicalAnswer("5/6"));
});

test("huruf besar dan spasi diabaikan untuk jawaban teks", () => {
  assert.equal(canonicalAnswer("  LIMA   Per Enam "), "limaperenam");
});

test("spasi di sekitar tanda bagi diabaikan", () => {
  assert.equal(canonicalAnswer("1 / 2"), "0.500");
  assert.equal(canonicalAnswer("2 / 4"), "0.500");
});

test("bilangan campuran dikenali", () => {
  assert.equal(canonicalAnswer("1 1/2"), "1.500");
});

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

test("inti kunci diambil dari pembahasan panjang bila berlabel Kunci Jawaban", () => {
  const fullKey = [
    "Pembahasan Soal 5",
    "Kunci Jawaban: 4",
    "Rumus Utama: Pada bentuk y=mx+c, gradien (m) adalah koefisien variabel x.",
  ].join("\n");
  assert.equal(extractCoreAnswerKey(fullKey), "4");
  assert.equal(extractCoreAnswerKey("y = 3x + 3"), "y = 3x + 3");
});

test("jawaban kosong menjadi kanonik kosong", () => {
  assert.equal(canonicalAnswer(""), "");
});
