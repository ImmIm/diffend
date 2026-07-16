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
  is EXPECTED, not an error). `/dev/null` is POSIX-only: it works in Git Bash on
  Windows, but cmd/PowerShell hosts MUST substitute `NUL` for it. Concatenate all
  three into the unified `diff`.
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
- Build `.diffend/quiz-<ts>.html` with the SHIPPED INJECTOR — never hand-roll the
  strip/escape/inject pipeline and never hand-write markup. Run (the host supplies the
  concrete script and template paths):
  `node "<plugin-bin>/diffend-inject.mjs" --quiz .diffend/quiz-<ts>.json
  --template <plugin-templates>/quiz.html --out .diffend/quiz-<ts>.html`.
  The injector whitelists the public fields (stems, options, chunks, public meta),
  strips `rubric`/`answer`/`explanation` from every question (the browser gets ONLY
  stems, options, and chunks — PRD F3/F4-B; answers stay in the session-side
  quiz.json), escapes every `<` as `\u003c` (a JSON-legal unicode escape that
  `JSON.parse` restores to `<`; never the HTML entity `&lt;`, which `JSON.parse`
  does not decode), and exits NON-ZERO if any secret key or a literal `</script`
  survives serialization. On a non-zero exit, ABORT the HTML path and report the
  injector's stderr — do NOT fall back to hand-building the page.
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
- A `null` value (unanswered MCQ/TF on a partial submit) grades as incorrect.
5b. OPEN answers → the judge, in ONE batched call (`core/prompts/judge.md`), as a
    SUBAGENT when supported else inline. FIRST pre-filter: any open answer that is empty,
    whitespace-only, or a bare non-answer ("idk", "n/a", "dunno") scores 0 in-session
    (pass=false) with a short supportive note — do NOT send it to the judge. If NO open
    answers survive the filter, SKIP the judge call entirely (0 tokens). Otherwise send
    only the survivors: input `{items:[{id, chunk, prompt, rubric, answer}]}`; output
    `{grades:[{id, score, pass, feedback, missed_points}]}`. On invalid JSON, retry ONCE.
    Judge model: on SUBAGENT hosts the judge's model is pinned by the host's agent
    definition — the `judge_model` config key takes effect only on INLINE hosts, where
    this workflow itself selects the model for the judge call.

## Step 6 — Score and render the report
Points per question: MCQ/TF = `1` if correct else `0`; open = `score/5`.
`ratio = sum(points) / total_questions`; overall PASS iff `ratio >= pass_threshold`.
Render in-session:
- One line per question: `✓`/`✗` for closed (with the correct option + `explanation`
  on a miss); `PASS`/`FAIL` for open (with judge `feedback` and any `missed_points`).
- Footer: `Score: <points>/<total> (<pct>%) — PASS|FAIL (threshold <pass_threshold*100>%)`.

Example footer: `Score: 7.4/10 (74%) — PASS (threshold 70%)`.

Then PERSIST the graded outcome to `.diffend/results/<ts>.graded.json` (contract:
`core/schemas/graded.schema.json`) so `/diffend:report` can re-render it without
re-grading or a judge call. Leave the raw `results/<ts>.json` untouched:
```json
{ "quiz_id": "<ts>", "difficulty": "...", "graded_at": "<UTC now>",
  "score": { "points": 4.8, "total": 6, "ratio": 0.8, "pass": true, "threshold": 0.7 },
  "questions": [
    { "id": "q1", "type": "mcq", "correct": true, "value": 1, "correct_answer": 1 },
    { "id": "q2", "type": "mcq", "correct": false, "value": 0, "correct_answer": 2,
      "explanation": "<include on a miss>" },
    { "id": "q6", "type": "open", "pass": true, "value": "<answer as submitted>",
      "judge": { "score": 4, "feedback": "...", "missed_points": ["..."] } }
  ] }
```
Closed questions record `{id, type, correct, value, correct_answer}` plus
`explanation` on a miss; open questions record `{id, type, pass, value}` plus
`judge` when the judge graded them (omit `judge` for answers the 5b pre-filter
short-circuited).

## Step 7 — Update state (resets auto-nudge)
Do NOT hand-write `.diffend/state.json` — the state script is its single owner
(`bump` recomputes counters, so hand-zeroed counters do not stick). Run both
subcommands (the host supplies the concrete script path):
- `node "<plugin-bin>/diffend-state.mjs" mark-quizzed` — records the current HEAD
  and change-set fingerprint so the Stop-hook `check` stays quiet until NEW churn
  appears after the quiz.
- `node "<plugin-bin>/diffend-state.mjs" prune --keep <history_keep>` — trims
  `.diffend/results/*` and `.diffend/quiz-<ts>.*` artifacts to the newest N runs.
Also run `mark-quizzed` on the `skip: true` path (Step 3) so a trivial diff does
not keep re-nudging.
