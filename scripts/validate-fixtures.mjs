#!/usr/bin/env node
// Deterministic (no-model) fixture check: schema-validate reference instances,
// then assert reference-quiz.json satisfies expected-quiz-shape.json.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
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
  ["core/schemas/results.schema.json", "fixtures/reference-results.json"]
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

console.log(failed ? `\n${failed} check(s) failed` : "\nAll fixture checks passed");
process.exit(failed ? 1 : 0);
