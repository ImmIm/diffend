#!/usr/bin/env node
// scripts/build.mjs — materialize adapters from core/ (ArcKit converter pattern).
// Node >=18, zero dependencies, ESM. The ONLY place that knows how adapters differ.
//
// Usage:
//   node scripts/build.mjs                        # build default target (claude-code)
//   node scripts/build.mjs --target claude-code   # build one target
//   node scripts/build.mjs --target all           # build every registered target
//   node scripts/build.mjs --all                  # alias for --target all
//   node scripts/build.mjs --all --check          # CI drift guard: compare only, exit 1 on drift
//
// Exit codes: 0 = success / in sync ; 1 = drift or build error ; 2 = usage error.

import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync, statSync,
         unlinkSync, chmodSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");   // repo root
const CORE = join(ROOT, "core");

// ---- single source of truth for the version --------------------------------
const VERSION = JSON.parse(readFileSync(join(CORE, "version.json"), "utf8")).version;

// ---- primitives ------------------------------------------------------------
const toLF = (s) => s.replace(/\r\n/g, "\n");          // normalize CRLF -> LF (Windows-safe)
const readText = (p) => toLF(readFileSync(p, "utf8"));

function listFiles(dir) {                               // recursive, paths relative to `dir`
  const out = [];
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) out.push(...listFiles(abs).map((f) => join(name, f)));
    else out.push(name);
  }
  return out;
}

// ---- transform toolbox (the converter's building blocks) -------------------
function copyDir(plan, fromDir, toDir) {               // verbatim, LF-normalized copy
  for (const rel of listFiles(fromDir)) plan.set(join(toDir, rel), readText(join(fromDir, rel)));
}
function stampVersionString(plan, absPath) {           // for plugin.json: single "version" field
  if (!existsSync(absPath)) return;                    // authored in a later step? skip cleanly
  const src = readText(absPath);
  plan.set(absPath, src.replace(/("version"\s*:\s*")[^"]*(")/, `$1${VERSION}$2`));
}
function stampMarketplace(plan, absPath) {             // for marketplace.json: metadata.version + each plugins[].version
  if (!existsSync(absPath)) return;                    // authored in Step 08 — absent now, that's fine
  const m = JSON.parse(readFileSync(absPath, "utf8"));
  if (m.metadata && "version" in m.metadata) m.metadata.version = VERSION;
  if (Array.isArray(m.plugins)) for (const p of m.plugins) p.version = VERSION;
  plan.set(absPath, JSON.stringify(m, null, 2) + "\n");
}

// ---- target registry (adapter differences live HERE and nowhere else) ------
// Each target: { root, managedDirs (fully build-owned), build() -> Map<absPath, content> }.
// Add "codex"/"opencode" as new entries later — a new target is DATA, not a rewrite.
const TARGETS = {
  "claude-code": {
    root: "adapters/claude-code",
    managedDirs: ["bin", "templates", "prompts"],
    build: buildClaudeCode,
  },
  // v1.1 (PRD §16.3) — DO NOT implement now; shape only:
  // "codex": {
  //   root: "adapters/codex",
  //   managedDirs: ["bin", "templates"],                 // NOTE: no prompts/ — they get inlined
  //   build: buildCodex,
  // },
};

function buildClaudeCode() {
  const A = join(ROOT, "adapters", "claude-code");
  const plan = new Map();
  // 1) runtime assets under the plugin root
  copyDir(plan, join(CORE, "bin"),       join(A, "bin"));
  copyDir(plan, join(CORE, "templates"), join(A, "templates"));
  copyDir(plan, join(CORE, "prompts"),   join(A, "prompts"));   // ${CLAUDE_PLUGIN_ROOT}/prompts/*.md
  // 2) stamp the one version into every manifest (only .version changes) —
  //    including the repo-root marketplace copy, so a version.json bump propagates everywhere
  stampVersionString(plan, join(A, ".claude-plugin", "plugin.json"));
  stampMarketplace(  plan, join(A, ".claude-plugin", "marketplace.json"));
  stampMarketplace(  plan, join(ROOT, ".claude-plugin", "marketplace.json"));
  return plan;
}

// Future Codex builder — sketch only, keep commented until v1.1:
// function buildCodex() {
//   const A = join(ROOT, "adapters", "codex"); const plan = new Map();
//   copyDir(plan, join(CORE, "bin"), join(A, "bin"));
//   copyDir(plan, join(CORE, "templates"), join(A, "templates"));
//   // inline prompts into the skill (no subagents) + rewrite ${CLAUDE_PLUGIN_ROOT} -> relative:
//   let skill = readText(join(A, "skills", "diffend-quiz", "SKILL.md"));
//   skill = skill.replace("<!-- INLINE:generator -->", readText(join(CORE,"prompts","generator.md")))
//                .replace("<!-- INLINE:judge -->",     readText(join(CORE,"prompts","judge.md")))
//                .replaceAll("${CLAUDE_PLUGIN_ROOT}", ".");  // adapter-relative
//   plan.set(join(A, "skills", "diffend-quiz", "SKILL.md"), skill);
//   stampVersionString(plan, join(A, ".codex-plugin", "plugin.json"));
//   return plan;
// }

// ---- managed-file scan (to detect stale files the build no longer produces) -
function managedFiles(t) {
  const base = join(ROOT, t.root), out = [];
  for (const d of t.managedDirs) {
    const dir = join(base, d);
    if (existsSync(dir)) out.push(...listFiles(dir).map((f) => join(dir, f)));
  }
  return out;
}

// ---- write vs check --------------------------------------------------------
function writePlan(t, plan) {
  for (const [abs, content] of plan) {
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);                                   // content already LF
    if (/[\\/]bin[\\/]/.test(abs)) {                               // materialized bin/* scripts
      try { chmodSync(abs, 0o755); } catch { /* Windows: no-op */ }  // PATH-exec bit on POSIX
    }
  }
  for (const abs of managedFiles(t)) if (!plan.has(abs)) { unlinkSync(abs); }  // prune stale
}
function checkPlan(t, plan) {
  const drift = [];
  for (const [abs, want] of plan) {
    const rel = relative(ROOT, abs);
    if (!existsSync(abs)) drift.push(`missing:  ${rel}`);
    else if (readText(abs) !== want) drift.push(`differs:  ${rel}`);
  }
  for (const abs of managedFiles(t)) if (!plan.has(abs)) drift.push(`stale:    ${relative(ROOT, abs)}`);
  return drift;
}

// ---- CLI -------------------------------------------------------------------
const argv = process.argv.slice(2);
const check = argv.includes("--check");
let target = "claude-code";
if (argv.includes("--all")) target = "all";
const ti = argv.indexOf("--target");
if (ti !== -1 && argv[ti + 1]) target = argv[ti + 1];

const names = target === "all" ? Object.keys(TARGETS) : [target];
if (names.some((n) => !TARGETS[n])) {
  console.error(`unknown target "${target}". known: ${Object.keys(TARGETS).join(", ")}, all`);
  console.error(`usage: node scripts/build.mjs [--target claude-code|all] [--check]`);
  process.exit(2);
}

const drift = [];
for (const name of names) {
  const t = TARGETS[name];
  const plan = t.build();
  if (check) drift.push(...checkPlan(t, plan));
  else writePlan(t, plan);
}

if (check) {
  if (drift.length) {
    console.error(`drift detected (${drift.length} file(s)); run: node scripts/build.mjs --all && git add -A`);
    for (const d of drift) console.error("  " + d);
    process.exit(1);
  }
  console.log(`ok: adapters match core (v${VERSION})`);
} else {
  console.log(`built ${names.join(", ")} (v${VERSION})`);
}
