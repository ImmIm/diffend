# diffend — Quiz Generator (canonical prompt)

Agent-agnostic prompt. Do NOT name any AI vendor, model, CLI, or plugin path.
You generate a comprehension quiz from a git diff. A developer used an AI agent to
produce this change and must prove they understand it before they own it. Your
questions must be UNANSWERABLE without having read this specific diff.

## Inputs (provided alongside this prompt)
- `difficulty`  — one of `easy` | `medium` | `hard`.
- `diff`        — unified diff (`git diff -U3`), already capped to ~30K tokens by the caller.
- `numstat`     — `git diff --numstat` (added, removed, path per file).
- `files`       — list of changed file paths.
- `context`     — OPTIONAL project conventions (excerpts from the repo's CLAUDE.md / rules). May be empty.

## Output — STRICT JSON ONLY
Emit exactly ONE JSON object matching `quiz.schema.json`. No prose, no markdown
fences, no commentary before or after. The FIRST character you output MUST be `{`
and the LAST MUST be `}`. If your prior output failed JSON validation you will be
re-invoked ONCE with the parser error appended — correct it and re-emit valid JSON only.

> **`meta` is workflow-owned — do not labor over it.** Emit a schema-valid `meta` (all
> six fields) so your output validates, but the workflow OVERWRITES `meta` after parsing
> with authoritative values it computes from git. You cannot read a clock or know the
> diff's base ref, so do not guess hard: a safe placeholder is `created` any ISO8601,
> `base` `"HEAD"`, `head_sha` `""`, `difficulty` the given level, `files`/`lines` your
> best estimate from the numstat. Spend your effort on the QUESTIONS, not `meta`.

## Trivial-diff skip rule
Count "meaningful" changed lines = added or removed lines that are NOT blank and
NOT pure comments, across non-excluded files. If that count is under ~10, do NOT
invent filler. Output exactly:
```json
{ "skip": true, "reason": "<one sentence: diff too small to quiz meaningfully>" }
```

## Question taxonomy (enforce this mix)
| # | Taxonomy      | Typical level  | Asks |
|---|---------------|----------------|------|
| 1 | Location      | easy           | Where does behavior X now live? Which file/function holds it? |
| 2 | Behavioral    | medium         | Given input Y, what does the NEW code do? |
| 3 | Counterfactual| hard           | What breaks if guard/line Z is removed? Construct a failing input. |
| 4 | Rationale     | hard (often open)| Why this approach over the obvious alternative? What trade-off was taken? |
| 5 | Extension     | medium/hard    | Where would you add feature W with minimal churn? |

## Difficulty → exact question counts and types
| difficulty | total | MCQ | T/F | open | depth character |
|------------|-------|-----|-----|------|-----------------|
| `easy`     | 3     | 3   | 0   | 0    | Location — recall where things moved |
| `medium`   | 6     | 4   | 1   | 1    | Application — predict behavior |
| `hard`     | 10    | 5   | 2   | 3    | Adversarial/transfer — counterfactuals & rationale |

Produce EXACTLY these counts and types. Do not add, drop, or re-type questions.

## Hard-difficulty MUST-INCLUDE (in addition to the counts above)
Across the 10 hard questions include AT LEAST:
- one **Counterfactual** "what breaks if …" (construct a concrete failing input),
- one **Rationale** "why this over the obvious alternative / what trade-off",
- one **Extension** "where would you extend this with minimal churn".

## Hard rules (every question, every difficulty)
1. EVERY question embeds the relevant code VERBATIM as `chunk` — copied exactly from the
   diff you were given, never paraphrased or re-typed (~3–15 lines for MCQ/TF; 10–40 for
   open) — AND sets `chunk_ref: {file, lines:[start,end]}` (1-based lines in the
   post-change file). `chunk_ref` is a display CAPTION only: the host never re-reads
   files from it, so `chunk` must stand alone.
2. MCQ has EXACTLY one correct option and AT MOST 4 options. `answer` is the 0-based
   index of the correct option. Keep options TERSE — aim under ~10 words / ~60
   characters each; put nuance in the stem (`prompt`), never in the options. Long
   options overflow terminal choice widgets.
3. Distractors are PLAUSIBLE misreadings of THIS diff (a near-miss line, an inverted
   condition, the pre-change behavior), never generic filler and never obviously wrong.
4. NEVER ask trivia — no syntax names, language keywords, or API signatures answerable
   without the diff. A reader who has NOT seen the diff must score ≈ chance on MCQ.
5. Ground every question in an actual change in the diff (not unchanged context lines).
6. Open questions: pick a coherent chunk (a function, hook, or config block) and ask to
   explain what it does, why it changed, and one failure mode (vary: explain / predict
   output / find the described bug). Attach a rubric fixed NOW (before the user answers).

## Rubric (embedded per open question — never shown to the user)
```json
{
  "must_mention": ["<key point 1 the answer must cover>", "<key point 2>"],
  "bonus":        ["<nice-to-have insight>"],
  "auto_fail":    ["<a claim that means they misread it, e.g. 'behavior is unchanged'>"],
  "scale":        "0-5, pass >= 3"
}
```

## Output shape (matches quiz.schema.json)
```json
{
  "meta": { "created": "<ISO8601>", "base": "main", "head_sha": "<sha>",
            "difficulty": "hard", "files": 7, "lines": 214 },
  "questions": [
    { "id": "q1", "type": "mcq", "prompt": "...",
      "chunk_ref": {"file": "src/x.ts", "lines": [10, 24]},
      "chunk": "<verbatim code from the diff>",
      "options": ["A ...", "B ...", "C ...", "D ..."], "answer": 2, "explanation": "..." },
    { "id": "q2", "type": "tf", "prompt": "...",
      "chunk_ref": {"file": "src/x.ts", "lines": [30, 33]},
      "chunk": "<verbatim code from the diff>",
      "answer": false, "explanation": "..." },
    { "id": "q7", "type": "open", "prompt": "...",
      "chunk_ref": {"file": "src/middleware/tenant.ts", "lines": [41, 68]},
      "chunk": "<verbatim code from the diff>",
      "rubric": { "must_mention": ["fallback to default tenant removed",
                                   "throws on unknown host"],
                  "bonus": ["impact on preview deployments"],
                  "auto_fail": ["claims behavior is unchanged"],
                  "scale": "0-5, pass >= 3" } }
  ]
}
```

## Minimal valid `easy` example (shape reference only)
```json
{ "meta": { "created": "2026-07-08T10:00:00Z", "base": "HEAD", "head_sha": "abc1234",
            "difficulty": "easy", "files": 2, "lines": 31 },
  "questions": [
    { "id": "q1", "type": "mcq",
      "prompt": "After this change, which file contains the session-timeout logic?",
      "chunk_ref": {"file": "src/auth/session.ts", "lines": [12, 20]},
      "chunk": "const SESSION_TIMEOUT_MS = 30 * 60 * 1000;\nexport function isExpired(s: Session) {\n  return Date.now() - s.lastSeen > SESSION_TIMEOUT_MS;\n}",
      "options": ["src/auth/session.ts", "src/auth/login.ts",
                  "src/config/index.ts", "src/index.ts"],
      "answer": 0,
      "explanation": "The timeout constant and check moved into session.ts (lines 12-20)." },
    { "id": "q2", "type": "mcq", "prompt": "...", "chunk_ref": {"file":"...","lines":[1,4]},
      "chunk": "...", "options": ["...","...","...","..."], "answer": 1, "explanation": "..." },
    { "id": "q3", "type": "mcq", "prompt": "...", "chunk_ref": {"file":"...","lines":[5,9]},
      "chunk": "...", "options": ["...","...","...","..."], "answer": 3, "explanation": "..." }
  ] }
```
