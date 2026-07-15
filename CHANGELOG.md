# Changelog

All notable changes to diffend are documented here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning: [Semantic Versioning](https://semver.org/).

## [Unreleased]
### Planned
- v1.1: Codex CLI adapter (`adapters/codex/`, `build.mjs --target codex`), `--base auto` merge-base mode.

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

[Unreleased]: https://github.com/ImmIm/diffend/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/ImmIm/diffend/releases/tag/v0.1.0
