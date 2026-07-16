#!/usr/bin/env node
// core/bin/diffend-state.mjs — diffend change-counter + Stop-hook logic.
// Node >=18, zero external deps. Agent-agnostic: all I/O via argv / stdin / stdout.
// Subcommands:  bump  (PostToolUse counter)  |  check  (Stop-hook nudge/block)
//            |  mark-quizzed  (workflow post-quiz reset)  |  prune [--keep N]  (trim history).
// This script is the SINGLE owner of .diffend/state.json — nothing else writes it.
// GOLDEN RULE: never exit non-zero as a policy signal. exit 2 blocks; exit 1 is silent noise.
// This script only ever nudges — EVERY path (incl. errors) ends in exit 0.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const COOLDOWN_MS = 60_000;                                   // §16.2.3 state-file cooldown
const CWD = process.cwd();
const STATE_PATH = path.join(CWD, '.diffend', 'state.json');
const PROJECT_CFG = path.join(CWD, '.diffend', 'config.json');
const USER_CFG = path.join(os.homedir(), '.claude', 'diffend.config.json');
const DEFAULTS = { mode: 'on-demand', strict: false, auto_threshold_lines: 40, history_keep: 20 };

function git(args) {
  // stderr ignored so a git error never pollutes hook stdout; throws on non-zero exit.
  return execFileSync('git', args, { cwd: CWD, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}
function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }

// hooks have no command args -> defaults <- user file <- project file
function resolveConfig() { return { ...DEFAULTS, ...(readJson(USER_CFG) || {}), ...(readJson(PROJECT_CFG) || {}) }; }
function readState() { return readJson(STATE_PATH) || {}; }
function writeState(s) {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  s.updated = new Date().toISOString();
  fs.writeFileSync(STATE_PATH, JSON.stringify(s, null, 2) + '\n');
}
function headSha() { try { return git(['rev-parse', 'HEAD']).trim(); } catch { return null; } }
function baselineOf(s) { return s.last_quizzed_sha || headSha() || 'HEAD'; }

// numstat vs a baseline commit -> { lines: added+deleted, files, fingerprint }
function changeSet(baseline) {
  let out = '';
  try { out = git(['diff', '--numstat', baseline]); }
  catch { try { out = git(['diff', '--numstat', 'HEAD']); } catch { out = ''; } }
  let lines = 0, files = 0;
  for (const row of out.split('\n')) {
    if (!row.trim()) continue;
    const [add, del] = row.split('\t');
    files++;
    const a = Number(add), d = Number(del);          // '-' (binary) -> NaN -> skipped
    if (Number.isFinite(a)) lines += a;
    if (Number.isFinite(d)) lines += d;
  }
  return { lines, files, fingerprint: crypto.createHash('sha1').update(out).digest('hex') };
}

function readStdinJson() {
  try { const raw = fs.readFileSync(0, 'utf8'); return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

function bump() {                                    // PostToolUse: recompute counters, never resets baseline
  const s = readState();
  if (!s.last_quizzed_sha) s.last_quizzed_sha = headSha() || null;
  const cs = changeSet(baselineOf(s));
  s.files_touched = cs.files;
  s.lines_changed = cs.lines;
  writeState(s);
}

function markQuizzed() {                             // workflow post-quiz: a reset that STICKS
  const s = readState();
  s.last_quizzed_sha = headSha() || null;
  const cs = changeSet(baselineOf(s));               // remaining tree vs the NEW baseline
  s.last_quizzed_tree = cs.fingerprint;              // `check` matches this to suppress a re-nudge
  s.files_touched = cs.files;
  s.lines_changed = cs.lines;
  delete s.last_quiz_at;                             // retired keys from the old workflow
  delete s.files_changed;                            // hand-write — ONE schema, this one
  writeState(s);
  process.stdout.write(`diffend-state: quizzed at ${s.last_quizzed_sha || 'HEAD'}\n`);
}

function prune() {                                   // workflow post-quiz: trim history artifacts
  const ki = process.argv.indexOf('--keep');
  let keep = ki !== -1 ? Number(process.argv[ki + 1]) : resolveConfig().history_keep;
  if (!Number.isInteger(keep) || keep < 0) keep = DEFAULTS.history_keep;
  const dfDir = path.join(CWD, '.diffend');
  const resDir = path.join(dfDir, 'results');
  // Group every artifact by its <ts> key — results/<ts>.json, results/<ts>.graded.json,
  // quiz-<ts>.json, quiz-<ts>.html — so a quiz run is kept or dropped as a unit.
  const byTs = new Map();
  const add = (ts, file) => { if (!byTs.has(ts)) byTs.set(ts, []); byTs.get(ts).push(file); };
  let names = [];
  try { names = fs.readdirSync(resDir); } catch { names = []; }
  for (const n of names) {
    const m = /^(.+?)(\.graded)?\.json$/.exec(n);
    if (m) add(m[1], path.join(resDir, n));
  }
  try { names = fs.readdirSync(dfDir); } catch { names = []; }
  for (const n of names) {
    const m = /^quiz-(.+)\.(?:json|html)$/.exec(n);
    if (m) add(m[1], path.join(dfDir, n));
  }
  // UTC <ts> filenames (YYYYMMDD-HHMMSS) sort lexically = chronologically.
  const dropped = [...byTs.keys()].sort().reverse().slice(keep);
  let removed = 0;
  for (const ts of dropped) for (const f of byTs.get(ts)) { try { fs.unlinkSync(f); removed++; } catch {} }
  process.stdout.write(`diffend-state: pruned ${removed} file(s) from ${dropped.length} run(s) (keep ${keep})\n`);
}

function check() {                                   // Stop hook
  const input = readStdinJson();
  if (input.stop_hook_active === true) process.exit(0);          // guard #1 (field present, Claude)

  const cfg = resolveConfig();
  if (cfg.mode !== 'auto') process.exit(0);                      // mode flag = the switch

  const s = readState();
  const now = Date.now();
  if (s.last_nudge_ts && (now - s.last_nudge_ts) < COOLDOWN_MS) process.exit(0);  // guard #2 (cooldown)

  const cs = changeSet(baselineOf(s));
  if (cs.fingerprint === s.last_quizzed_tree || cs.fingerprint === s.last_nudge_tree) process.exit(0); // same set
  if (cs.lines < cfg.auto_threshold_lines) process.exit(0);      // below threshold

  s.last_nudge_ts = now;                                         // record BEFORE printing
  s.last_nudge_tree = cs.fingerprint;
  writeState(s);

  const msg = cfg.strict === true
    ? { decision: 'block', reason: `Ask the user to run /diffend:quiz before finishing - ${cs.lines} lines are unquizzed.` }
    : { systemMessage: `diffend: ${cs.lines} lines changed since last quiz. Run /diffend:quiz to verify understanding before committing.` };
  process.stdout.write(JSON.stringify(msg));
  process.exit(0);
}

try {
  const cmd = process.argv[2];
  if (cmd === 'bump') bump();
  else if (cmd === 'check') check();
  else if (cmd === 'mark-quizzed') markQuizzed();
  else if (cmd === 'prune') prune();
  process.exit(0);                                   // unknown/absent subcommand: silent no-op
} catch {
  process.exit(0);                                   // never block on error
}
