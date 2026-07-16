# diffend — defend your diff

> Quiz plugin for Claude Code (Codex & more soon). After your coding agent makes a change,
> **diffend** generates a quiz from the actual `git diff` and checks that *you* understand it
> before you own it. Passing is evidence of ownership; failing is a signal to read the code first.

![diffend HTML quiz demo](docs/diffend-html-quiz.gif)
<!-- TODO(release): record one ~10s GIF of an HTML-mode quiz round-trip and commit it at
     docs/diffend-html-quiz.gif. A 1x1 placeholder ships now so the path is stable. -->

## Why — comprehension debt

AI-assisted development creates **comprehension debt**: code ships that you never typed, never
reasoned through, and can't defend in an incident. Builders who *interrogate* AI-generated code
score >65% on comprehension; those who accept it blindly score <40%. Existing tools *explain* or
*review* code for you — none **verify** that you understand it. diffend closes that loop: quiz
first, own second.

## 60-second install

```
/plugin marketplace add ImmIm/diffend
/plugin install diffend@ImmIm-diffend        # then restart Claude Code, or /reload-plugins
/diffend:quiz                                # first run creates .diffend/ + a default config
```

That's it. The first `/diffend:quiz` scaffolds `.diffend/` and writes a default `config.json`.

## Requirements

- A **git repo** (diffend does not support non-git workspaces).
- **Node ≥ 18** — only for **HTML** display mode and **auto** mode (they run `core/bin/*.mjs`).
  **Terminal on-demand mode has zero dependencies** beyond Claude Code.
- Tested with Claude Code ≥ v2.x.

## Usage

```
/diffend:quiz                 # on-demand quiz at your configured difficulty
/diffend:quiz hard            # override difficulty for this run
/diffend:quiz --base main     # quiz the diff vs. main (reviewer / PR mode)
/diffend:quiz --display html  # force the HTML surface for this run
/diffend:configure            # edit the project config; prints the resolved effective config
/diffend:report               # show the last quiz result
```

## Configuration

Config resolves **first hit wins**: (1) command args → (2) `<repo>/.diffend/config.json`
(committable team defaults) → (3) `~/.claude/diffend.config.json` → (4) built-in defaults.

| Key | Default | Values | Meaning |
|---|---|---|---|
| `mode` | `on-demand` | `off` \| `on-demand` \| `auto` | off = inert; on-demand = `/diffend:quiz`; auto = nudge after big changes |
| `strict` | `false` | bool | auto mode: `true` blocks the Stop hook instead of nudging |
| `auto_threshold_lines` | `40` | int | auto mode fires above this many changed lines |
| `difficulty` | `medium` | `easy` \| `medium` \| `hard` | 3 / 6 / 10 questions, scaling depth |
| `display` | `terminal` | `terminal` \| `html` \| `auto` | delivery surface (`auto` = HTML if a local browser is found) |
| `base_ref` | `HEAD` | ref \| `auto` | what to diff against; `auto` = merge-base with the default branch |
| `judge_model` | `haiku` | `haiku` \| `inherit` | open-answer grader model — **Claude Code adapter: fixed to `haiku`** (the quiz-judge agent definition pins it); the key takes effect only on inline hosts (Codex, v1.1) |
| `include_untracked` | `true` | bool | include untracked files in the diff |
| `exclude` | `["*.lock","dist/**","*.snap",".env",".env.*","*.pem","*.key","id_rsa*","credentials.json",".diffend/**"]` | glob[] | paths dropped before generation (cost + secrecy; a secret-file denylist is applied even if you override this) |
| `pass_threshold` | `0.7` | 0–1 | fraction correct to pass |
| `history_keep` | `20` | int | quiz runs retained (results + quiz artifacts; pruned post-quiz by `diffend-state prune`) |

**Gitignore.** All state/artifacts live under `.diffend/`. Ignore everything except the committable
config:

```gitignore
.diffend/
!.diffend/config.json
```

**Recommended for local dev:** `"display": "html"` — richer UI *and* cheaper in tokens (all answering
happens outside the model loop). Terminal is the default because it works everywhere with zero deps
(SSH, devcontainers, web).

## Modes at a glance

| Mode | Trigger | Cost |
|---|---|---|
| `off` | never | 0 |
| `on-demand` (default) | you run `/diffend:quiz` | 1 generate + 1 grade call |
| `auto` | agent finishes a turn and unquizzed changes exceed `auto_threshold_lines` | **0 tokens** (command hooks only) — nudge, not block |

## Local development loop

```
claude --plugin-dir ./adapters/claude-code   # load the local copy without installing (shadows installed)
/reload-plugins                               # after each edit — reloads skills, agents, hooks
claude plugin validate adapters/claude-code   # manifest/schema lint (also run in CI)
```

## Debugging

| Symptom | Check |
|---|---|
| `/diffend:quiz` not listed | `/help`; plugin dirs at root, not inside `.claude-plugin/`; `/reload-plugins`; update Claude Code if `/plugin` is missing |
| Hooks never fire | `/hooks` to confirm registration; matcher case (`Write` not `write`); `claude --debug`; Ctrl+O transcript shows hook stdout/stderr |
| Hook fires but no nudge | Test standalone: `echo '{"stop_hook_active":false}' \| node core/bin/diffend-state.mjs check; echo $?` — must exit 0 with JSON on stdout; remember **exit 1 is silently non-blocking** |
| Stop loop in strict mode | Verify the `stop_hook_active` guard; set `strict:false` as the escape hatch |
| Corrupted hook JSON output | A shell profile that echoes on startup pollutes stdout — keep hooks as direct `node` invocations |
| HTML quiz never returns | Port conflict / browser didn't open → the collector prints the URL to stdout for manual open; timeout returns "abandoned" cleanly; paste-back fallback covers headless |
| Generator returns prose not JSON | Retry-once logic; tighten the agent prompt ("output ONLY JSON"); raw output is logged to `.diffend/last-generation.log` |
| Quiz too easy / diff-independent | Inspect `.diffend/quiz-*.json`; strengthen taxonomy constraints; verify the diff wasn't truncated to nothing by `exclude` globs |

## Agents

| | Claude Code (v1.0 — available now) | Codex CLI (v1.1 — soon) |
|---|---|---|
| Install | `/plugin marketplace add ImmIm/diffend` → `/plugin install diffend@ImmIm-diffend` | `.codex-plugin` bundle (coming) |
| Quiz command | `/diffend:quiz` (skill) | `/diffend:quiz` (Codex skill) |
| Generation | subagent (diff isolated from main context) | inline in session |
| Terminal UI | AskUserQuestion (rich) | plain-text Q&A |
| HTML surface | full | full — identical (pure Bash + Node) |
| Auto mode | PostToolUse + Stop command hooks | portable (same stdin/exit-code protocol) |

diffend's `core/` (prompts, schemas, HTML template, scripts) is 100% agent-agnostic; each agent is a
thin adapter. Codex, OpenCode/Cursor are follow-on targets.

## Team & self-hosting

- **Dedicated marketplace repo:** publish a `ImmIm/claude-plugins` marketplace that lists diffend by
  git reference; teammates `/plugin marketplace add ImmIm/claude-plugins`.
- **Private team rollout:** host the marketplace in a private repo and add it to the project's checked-in
  `.claude/settings.json` (`extraKnownMarketplaces` + `enabledPlugins`) so teammates are prompted to
  install on open.

## License

MIT.
