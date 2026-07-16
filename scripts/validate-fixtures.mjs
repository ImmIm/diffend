#!/usr/bin/env node
// Deterministic (no-model) fixture check: schema-validate reference instances,
// assert reference-quiz.json satisfies expected-quiz-shape.json, then self-test
// diffend-inject.mjs (a rubric-bearing quiz must yield a leak-free HTML).
import { readFileSync, unlinkSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import Ajv from "ajv";
import addFormats from "ajv-formats";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);

let failed = 0;
const fail = (msg) => { console.error("FAIL:", msg); failed++; };
const ok = (msg) => console.log("ok  :", msg);

// 1) Schema-validate each reference instance against its schema.
const pairs = [
  ["core/schemas/quiz.schema.json", "fixtures/reference-quiz.json"],
  ["core/schemas/results.schema.json", "fixtures/reference-results.json"],
  ["core/schemas/graded.schema.json", "fixtures/reference-graded.json"]
];
for (const [schemaPath, dataPath] of pairs) {
  const validate = ajv.compile(read(schemaPath));
  if (validate(read(dataPath))) ok(`${dataPath} matches ${schemaPath}`);
  else fail(`${dataPath}: ${ajv.errorsText(validate.errors)}`);
}

// 2) Assert reference-quiz.json satisfies expected-quiz-shape.json (medium slice).
const quiz = read("fixtures/reference-quiz.json");
const shape = read("fixtures/expected-quiz-shape.json");
const spec = shape.by_difficulty[quiz.meta.difficulty];
const inv = shape.invariants;
const allowed = new Set(shape.cited_files_allowed);

const qs = quiz.questions ?? [];
if (qs.length === spec.count) ok(`question count = ${spec.count}`);
else fail(`question count ${qs.length} != ${spec.count}`);

const counts = { mcq: 0, tf: 0, open: 0 };
for (const q of qs) counts[q.type] = (counts[q.type] ?? 0) + 1;
for (const t of Object.keys(spec.type_counts)) {
  if (counts[t] === spec.type_counts[t]) ok(`type ${t} = ${spec.type_counts[t]}`);
  else fail(`type ${t} = ${counts[t]} != ${spec.type_counts[t]}`);
}

for (const q of qs) {
  const file = q.chunk_ref?.file;
  if (inv.all.requires_chunk_or_chunk_ref && !q.chunk_ref && !q.chunk) fail(`${q.id}: no chunk/chunk_ref`);
  if (inv.all.cited_file_in_allowed_list && file && !allowed.has(file)) fail(`${q.id}: cites disallowed file ${file}`);
  if (q.type === "mcq") {
    if (!Array.isArray(q.options) || q.options.length !== inv.mcq.options_len) fail(`${q.id}: mcq needs ${inv.mcq.options_len} options`);
    if (!Number.isInteger(q.answer) || q.answer < inv.mcq.answer_min || q.answer > inv.mcq.answer_max) fail(`${q.id}: mcq answer out of range`);
  }
  if (q.type === "tf" && typeof q.answer !== "boolean") fail(`${q.id}: tf answer not boolean`);
  if (q.type === "open") {
    for (const k of inv.open.rubric_keys_required) if (!q.rubric?.[k]) fail(`${q.id}: rubric missing ${k}`);
    if ((q.rubric?.must_mention?.length ?? 0) < inv.open.must_mention_min_len) fail(`${q.id}: must_mention too short`);
  }
}

// 3) diffend-inject self-test: the rubric/answer-bearing reference quiz must
//    produce a leak-free HTML (exit 0, secrets stripped, every "<" escaped).
const outHtml = join(tmpdir(), `diffend-inject-selftest-${process.pid}.html`);
const inj = spawnSync(process.execPath, [
  join(root, "core/bin/diffend-inject.mjs"),
  "--quiz", join(root, "fixtures/reference-quiz.json"),
  "--template", join(root, "core/templates/quiz.html"),
  "--out", outHtml
], { encoding: "utf8" });
if (inj.status === 0) ok("diffend-inject exits 0 on reference quiz");
else fail(`diffend-inject exited ${inj.status}: ${(inj.stderr || "").trim()}`);

let html = "";
try { html = readFileSync(outHtml, "utf8"); } catch {}
const tag = html.match(/<script id="quiz-data"[^>]*>([\s\S]*?)<\/script>/);
if (!tag) fail("inject output: quiz-data tag missing");
else {
  const payload = tag[1].trim();
  // (?<!\\) skips escaped quotes inside string values — only real keys match.
  if (/(?<!\\)"(rubric|answer|explanation)"\s*:/.test(payload)) fail("inject output: secret key leaked into payload");
  else ok("inject output: no rubric/answer/explanation keys");
  if (payload.includes("<")) fail("inject output: unescaped '<' in payload");
  else ok("inject output: every '<' escaped");
  let pub = null;
  try { pub = JSON.parse(payload); } catch { fail("inject output: payload is not valid JSON"); }
  if (pub) {
    if ((pub.questions?.length ?? 0) === quiz.questions.length) ok("inject output: all questions present");
    else fail(`inject output: ${pub.questions?.length ?? 0} questions != ${quiz.questions.length}`);
    const src = quiz.questions.find((q) => q.type === "open");
    const dst = pub.questions.find((q) => q.id === src.id);
    if (dst && dst.chunk === src.chunk) ok("inject output: chunk survives verbatim");
    else fail("inject output: open-question chunk altered or missing");
  }
}
try { unlinkSync(outHtml); } catch {}

console.log(failed ? `\n${failed} check(s) failed` : "\nAll fixture checks passed");
process.exit(failed ? 1 : 0);
