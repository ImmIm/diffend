# Changelog

All notable changes to diffend are documented here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning: [Semantic Versioning](https://semver.org/).

## [Unreleased]
### Planned
- v1.1: Codex CLI adapter (`adapters/codex/`, `build.mjs --target codex`), `--base auto` merge-base mode.

## [0.2.0] - 2026-07-16
### Added
- `diffend-inject.mjs`: shipped zero-dep injector (quiz.json + template → public HTML) that strips
  `rubric`/`answer`/`explanation`, escapes `<`, and **exits non-zero on any leak** — hosts no longer
  hand-roll the strip/escape/inject pipeline.
- `diffend-state.mjs` subcommands `mark-quizzed` (fingerprint-based auto-nudge reset that sticks) and
  `prune --keep N` (trims results + quiz artifacts per run); the state script is now the single owner
  of `state.json`.
- Graded results persisted to `.diffend/results/<ts>.graded.json` (`graded.schema.json`) so
  `/diffend:report` re-renders without re-grading; judge feedback survives the session.
- Generator embeds a verbatim `chunk` on **every** question type (schema: optional `chunk` on mcq/tf);
  `chunk_ref` is a display caption only — no host file re-reads, no line drift.
### Changed
- `results.schema.json` `value` accepts `null` (unanswered mcq/tf on a partial submit; grades as incorrect).
- `judge_model` documented as scoped: fixed to `haiku` on the Claude Code (subagent) adapter, effective
  only on inline hosts.
- Generator keeps MCQ options terse (≲10 words) so terminal pickers render reliably.
### Fixed
- Secret files (`.env*`, keys, credentials) excluded from diffs by default plus a non-overridable
  denylist; quiz bootstrap writes `.gitignore` instead of reminding (Phase 1).
- HTML injection escaping corrected to `\\u003c` (the `&lt;` entity rendered literally); collector/probe
  invoked by concrete `node` path (Phase 1).
- Quiz `meta` is workflow-owned (authoritative git values); one UTC clock per run; terminal mode
  persists results; empty/"idk" open answers short-circuit to 0 without a judge call (Phase 2).

## [0.1.0] - 2026-07-15
### Added
- Three engagement modes: `off`, `on-demand` (default), `auto` (Stop-hook nudge after significant changes; 0-token command hooks).
- Difficulty levels `easy` / `medium` / `hard` scaling question **count × type mix × depth** (3 / 6 / 10 questions).
- Question types: MCQ, true/false, and open free-text graded by an LLM judge against a rubric fixed at generation time.
- Two delivery surfaces from one `quiz.json`: terminal (AskUserQuestion) and self-contained HTML (localhost collector + paste-back fallback).
- Config resolution: command args → project `.diffend/config.json` → user `~/.claude/diffend.config.json` → defaults.
- Commands `/diffend:quiz`, `/diffend:configure`, `/diffend:report`.
- Agent-agnostic `core/` (prompts, schemas, HTML template, `diffend-serve.mjs`, `diffend-state.mjs`) with a thin Claude Code adapter.
- Self-serve marketplace listing; `scripts/build.mjs` drift check; fixtures + CI (validate, schema-validate, drift, hook tests).

[Unreleased]: https://github.com/ImmIm/diffend/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/ImmIm/diffend/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/ImmIm/diffend/releases/tag/v0.1.0
