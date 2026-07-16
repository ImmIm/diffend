# diffend — Quiz Workflow (canonical)

Agent-agnostic. Do NOT name any AI vendor, model, CLI, or plugin path. The host
adapter provides concrete inputs and paths. Consumption modes:
- SUBAGENT hosts: run step 3 (generate) and step 5b (judge) as ISOLATED subagents
  so the raw diff and answers never bloat the main context.
- INLINE hosts (single context): run the same generator/judge prompts inline, in
  sequence, in the current session. Enforce the diff cap harder here.

## Step 1 — Resolve config (first hit wins)
Merge in this order: (1) command args, (2) `<repo>/.diffend/config.json`,
(3) `~/.claude/diffend.config.json` (user file; agent-neutral location provided by
the adapter), (4) built-in defaults:
```json
{ "mode": "on-demand", "strict": false, "auto_threshold_lines": 40,
  "difficulty": "medium", "display": "terminal", "base_ref": "HEAD",
  "judge_model": "haiku", "include_untracked": true,
  "exclude": ["*.lock", "dist/**", "*.snap", ".env", ".env.*", "*.pem", "*.key", "id_rsa*", "credentials.json", ".diffend/**"], "pass_threshold": 0.7,
  "history_keep": 20 }
```
Args: positional `easy|medium|hard` sets `difficulty`; `--base <ref>` sets `base_ref`;
`--display terminal|html|auto` sets `display`.

## Step 2 — Collect the diff (bash / git)
Resolve `BASE`:
- `base_ref == "HEAD"` → BASE=HEAD (quiz the working tree vs the last commit).
- `base_ref == "auto"` → default branch = `origin/HEAD` target (fallback `main`,
  then `master`); `BASE=$(git merge-base HEAD <default-branch>)`.
- otherwise → `BASE=<base_ref>` (a branch/tag/sha).

If the resolved BASE equals HEAD (e.g. `--base <current-branch>`), the committed range
is empty — print a one-line notice that only uncommitted working-tree changes are being
quizzed, so the user isn't surprised the committed branch work wasn't included.

Apply `exclude` globs as git pathspecs on every diff command, e.g.:
`-- . ':(exclude)*.lock' ':(exclude)dist/**' ':(exclude)*.snap'`
ALWAYS also apply this SECRET DENYLIST as `:(exclude)` pathspecs on every diff command,
even if the user's `exclude` config omits them — this is non-overridable; never feed
secret files to the model or into an HTML chunk:
`.env`, `.env.*`, `*.pem`, `*.key`, `id_rsa*`, `*.p12`, `*.pfx`, `credentials.json`.

Collect (each with `-U3` and the exclude pathspec):
- Committed range (only if `BASE != HEAD`): `git diff -U3 <BASE>..HEAD -- <pathspec>`
- Working tree (staged+unstaged tracked): `git diff -U3 HEAD -- <pathspec>`
- Untracked (only if `include_untracked`): list with
  `git ls-files -o --exclude-standard -- <pathspec>`; for each file, append
  `git diff --no-index -- /dev/null <file>` (this exits 1 when files differ — that
  is EXPECTED, not an error; on Windows Git Bash `/dev/null` works, cmd/PowerShell
  callers use `NUL`). Concatenate all three into the unified `diff`.
- Summaries for meta/cap: `git diff --numstat <same range/pathspec>`.
  `head_sha = git rev-parse HEAD` (keep the FULL 40-char SHA — do not truncate).
  `files` = changed-file count; `lines` = sum of added+removed from numstat.
- Timestamps — capture ONE UTC clock for the whole run so filenames and in-file
  timestamps share a single timeline (never mix local + UTC):
  `TS=$(date -u +%Y%m%d-%H%M%S)` → the `<ts>` filename token and `quiz_id`;
  `NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)` → `meta.created` and (terminal) `started`.
  PowerShell-only hosts: `[DateTime]::UtcNow.ToString("yyyyMMdd-HHmmss")` etc.

Diff cap (~30K tokens ≈ ~120K chars; ~4 chars per token). If the diff exceeds it:
include the FULL per-file diff for source files (non-vendored, non-generated) in
priority order until ~28K tokens are used; represent every remaining file by its
`--numstat` line only, under a `--- TRUNCATED (summarized below) ---` marker. This
prevents pathological cost on lockfile/bundle diffs (PRD §10 control #1).

## Step 3 — Generate the quiz
Invoke the generator (`core/prompts/generator.md`) with `{difficulty, diff, numstat,
files, context}`. As a SUBAGENT on subagent hosts (diff stays out of main context);
INLINE otherwise. Parse the returned `quiz.json`, then **overwrite its `meta`** with the
authoritative values THIS workflow computed (the generator cannot know these and will
guess — do not trust its meta):
`meta = { created: <NOW, UTC>, base: <the effective base_ref — e.g. "main" / "HEAD" /
the branch you diffed>, head_sha: <full 40-char rev-parse HEAD>, difficulty, files,
lines }`. Then persist the corrected quiz to `.diffend/quiz-<ts>.json` (session-side —
keeps `answer`/`rubric`/`explanation`; NEVER served to the browser).
- On INVALID JSON: re-invoke the generator ONCE with the parser error appended.
  If it still fails, log the raw output to `.diffend/last-generation.log` and abort
  with a clear message.
- If it returns `{ "skip": true, "reason": "..." }`: tell the user the diff is too
  trivial to quiz, update state (Step 7) so auto-nudge won't re-fire for this change,
  and STOP.

## Step 4 — Deliver
Branch on `display` (`auto` → HTML if a local browser is available — probe with the
collector's `--probe` mode: **exit 0 = browser available, non-zero = none** — else terminal):

TERMINAL:
- MCQ / T/F: ask each via the host's interactive multiple-choice prompt (≤4 options;
  T/F as True/False). Record the chosen 0-based index (MCQ) or boolean (T/F).
- Open: print the `chunk` and `prompt`; the user types a free-text answer.
- Assemble `results.json` (Step 5 shape) with `quiz_id=<ts>` and `started`/`submitted`
  stamped in UTC, then WRITE it to `.diffend/results/<ts>.json` (same as HTML mode) so
  `/diffend:report` and history work in terminal mode too — do not keep it only in memory.

HTML:
- Build the PUBLIC payload: deep-copy `quiz.json`, then DELETE from EVERY question the
  fields `rubric`, `answer`, and `explanation`. The browser gets ONLY stems, options,
  and chunks (PRD F3/F4-B). Keep `rubric` and answers ONLY in the session-side quiz.json.
- Write `.diffend/quiz-<ts>.html` = the shipped quiz template with the PUBLIC payload
  injected into `<script id="quiz-data" type="application/json">…</script>` (see the
  template's own header comment). Never hand-write markup. When serializing the payload
  into the tag, escape every `<` as `\u003c` (backslash-u-0-0-3-c) — a JSON-legal
  unicode escape that `JSON.parse` restores to `<`, which prevents a code chunk with a
  literal `</script>` from
  breaking out of the data tag. Do NOT use the HTML entity `&lt;`: `JSON.parse` does not
  decode HTML entities, so a chunk containing `<` would render as a literal `&lt;`.
- Run the collector script — the host supplies its concrete invocation, e.g.
  `node "<plugin-bin>/diffend-serve.mjs"` (NOT a bare `diffend-serve`, which is not an
  executable command on every platform) — with args
  `--quiz .diffend/quiz-<ts>.html --out .diffend/results/<ts>.json --timeout 590`. The
  call BLOCKS until the page POSTs or times out; the host must allow this command to
  block that long (keep the collector `--timeout` below the host's command-execution
  cap). On timeout, print "quiz abandoned" and STOP (no hang).
- Read `.diffend/results/<ts>.json`.

## Step 5 — Grade
`results.json` shape:
```json
{ "quiz_id": "...", "started": "...", "submitted": "...",
  "answers": [ {"id":"q1","value":2}, {"id":"q7","value":"free text..."} ] }
```
5a. DETERMINISTIC, in-session, 0 tokens:
- MCQ correct iff `answer.value === question.answer` (index match).
- T/F correct iff `answer.value === question.answer` (boolean match).
5b. OPEN answers → the judge, in ONE batched call (`core/prompts/judge.md`), as a
    SUBAGENT when supported else inline. FIRST pre-filter: any open answer that is empty,
    whitespace-only, or a bare non-answer ("idk", "n/a", "dunno") scores 0 in-session
    (pass=false) with a short supportive note — do NOT send it to the judge. If NO open
    answers survive the filter, SKIP the judge call entirely (0 tokens). Otherwise send
    only the survivors: input `{items:[{id, chunk, prompt, rubric, answer}]}`; output
    `{grades:[{id, score, pass, feedback, missed_points}]}`. On invalid JSON, retry ONCE.

## Step 6 — Score and render the report
Points per question: MCQ/TF = `1` if correct else `0`; open = `score/5`.
`ratio = sum(points) / total_questions`; overall PASS iff `ratio >= pass_threshold`.
Render in-session:
- One line per question: `✓`/`✗` for closed (with the correct option + `explanation`
  on a miss); `PASS`/`FAIL` for open (with judge `feedback` and any `missed_points`).
- Footer: `Score: <points>/<total> (<pct>%) — PASS|FAIL (threshold <pass_threshold*100>%)`.

Example footer: `Score: 7.4/10 (74%) — PASS (threshold 70%)`.

## Step 7 — Update state (resets auto-nudge)
Write `.diffend/state.json` (authoritative schema in `04-state-hooks-auto-mode.md`):
```json
{ "last_quizzed_sha": "<git rev-parse HEAD>", "last_quiz_at": "<ISO8601>",
  "lines_changed": 0, "files_changed": 0 }
```
Setting `last_quizzed_sha` to the current HEAD and zeroing the counters is what
resets the auto-nudge in Step 04. Prune `.diffend/results/` to the newest
`history_keep` files.
