#!/usr/bin/env node
// core/bin/diffend-inject.mjs
// diffend HTML injector. Node >= 18, ZERO third-party dependencies.
// Turns a session-side quiz.json (answers/rubrics INCLUDED) plus the shipped
// quiz template into the PUBLIC quiz-<ts>.html: strips every secret field,
// escapes "<" as <, ASSERTS nothing leaked, and writes --out. Hosts must
// never hand-roll this strip/escape/inject pipeline (PRD F3 leak surface).
// Agent-agnostic: everything arrives via argv; no CLAUDE_* env vars.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname, basename } from 'node:path';

const EXIT = { OK: 0, ERROR: 1, USAGE: 2 };   // 1 covers leak AND IO failures

// Fields that must NEVER reach the browser (quiz.schema.json secret keys).
const SECRET_KEYS = ['rubric', 'answer', 'explanation'];
// Fields the template actually consumes (see quiz.html PUBLIC-PAYLOAD CONTRACT).
const PUBLIC_QUESTION_KEYS = ['id', 'type', 'prompt', 'chunk_ref', 'chunk', 'options'];
const PUBLIC_META_KEYS = ['difficulty', 'files', 'lines', 'created'];

// ---------- arg parsing (hand-rolled; no deps) ----------
function parseArgs(argv) {
  const a = { quiz: null, template: null, out: null, serveOrigin: null, quizId: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    switch (t) {
      case '--quiz':         a.quiz = argv[++i]; break;
      case '--template':     a.template = argv[++i]; break;
      case '--out':          a.out = argv[++i]; break;
      case '--serve-origin': a.serveOrigin = argv[++i]; break;
      case '--quiz-id':      a.quizId = argv[++i]; break;
      case '-h':
      case '--help':         a.help = true; break;
      default:               die(EXIT.USAGE, `unknown argument: ${t}`);
    }
  }
  return a;
}

function die(code, msg) {
  if (msg) process.stderr.write(`diffend-inject: ${msg}\n`);
  process.exit(code);
}

function usage() {
  process.stderr.write(
    'usage: diffend-inject --quiz <session-quiz.json> --template <quiz.html> ' +
    '--out <quiz-<ts>.html> [--serve-origin <url>] [--quiz-id <id>]\n' +
    'exit codes: 0 ok | 1 leak or IO error | 2 usage\n'
  );
}

// ---------- public-payload construction (whitelist copy, never mutate input) ----------
function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
}

function buildPayload(quiz, quizId, serveOrigin) {
  if (!quiz || typeof quiz !== 'object' || !Array.isArray(quiz.questions)) {
    die(EXIT.ERROR, 'quiz file is not a quiz.json (no questions[] array)');
  }
  const payload = {
    quiz_id: quizId,
    meta: pick(quiz.meta ?? {}, PUBLIC_META_KEYS),
    questions: quiz.questions.map((q) => pick(q, PUBLIC_QUESTION_KEYS)),
  };
  if (serveOrigin) payload.serve = { origin: serveOrigin };
  return payload;
}

// ---------- leak assertions (fail CLOSED: any doubt -> exit 1, no file written) ----------
function assertNoSecretKeys(node, path) {
  if (Array.isArray(node)) {
    node.forEach((v, i) => assertNoSecretKeys(v, `${path}[${i}]`));
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (SECRET_KEYS.includes(k)) die(EXIT.ERROR, `LEAK: secret key "${k}" survived at ${path}.${k}`);
      assertNoSecretKeys(v, `${path}.${k}`);
    }
  }
}

function assertSerializedClean(json) {
  if (json.includes('<')) die(EXIT.ERROR, 'LEAK: unescaped "<" in serialized payload');
  if (/<\/script/i.test(json)) die(EXIT.ERROR, 'LEAK: literal </script in serialized payload');
  // (?<!\\) skips \"answer\": inside string VALUES (escaped quotes) — only real keys match.
  const m = json.match(/(?<!\\)"(rubric|answer|explanation)"\s*:/);
  if (m) die(EXIT.ERROR, `LEAK: "${m[1]}" key present in serialized payload`);
}

// ---------- main ----------
const args = parseArgs(process.argv.slice(2));

if (args.help) { usage(); process.exit(EXIT.OK); }
if (!args.quiz)     { usage(); die(EXIT.USAGE, 'missing --quiz <session-quiz.json>'); }
if (!args.template) { usage(); die(EXIT.USAGE, 'missing --template <quiz.html>'); }
if (!args.out)      { usage(); die(EXIT.USAGE, 'missing --out <quiz-<ts>.html>'); }

const outPath = resolve(args.out);
// default quiz_id = out filename minus .html (workflow names it quiz-<ts>.html)
const quizId = args.quizId || basename(outPath).replace(/\.html?$/i, '');

let quiz, template;
try { quiz = JSON.parse(readFileSync(resolve(args.quiz), 'utf8')); }
catch (e) { die(EXIT.ERROR, `cannot read/parse quiz file: ${args.quiz} (${e.message})`); }
try { template = readFileSync(resolve(args.template), 'utf8'); }
catch { die(EXIT.ERROR, `cannot read template: ${args.template}`); }

if (quiz.skip === true) die(EXIT.ERROR, 'quiz file is a skip result — nothing to inject');

const payload = buildPayload(quiz, quizId, args.serveOrigin);
assertNoSecretKeys(payload, 'payload');

// Escape EVERY "<" as < — a JSON-legal unicode escape JSON.parse restores
// to "<" (the HTML entity &lt; would NOT be decoded and would render literally).
const json = JSON.stringify(payload).replaceAll('<', '\\u003c');
assertSerializedClean(json);

const TAG = /(<script id="quiz-data"[^>]*>)[\s\S]*?(<\/script>)/;
if (!TAG.test(template)) die(EXIT.ERROR, 'template has no <script id="quiz-data"> tag');
const html = template.replace(TAG, (_, open, close) => `${open}\n${json}\n${close}`);

try {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, html);
} catch (e) {
  die(EXIT.ERROR, `cannot write output: ${outPath} (${e.message})`);
}
process.stdout.write(`${outPath}\n`);
process.exit(EXIT.OK);
