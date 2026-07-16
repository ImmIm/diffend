---
name: report
description: "Show your most recent diffend quiz result, or a short history. Usage: /diffend:report [last|history|<timestamp>]"
---

# diffend: report

Graded results live in `<repo-root>/.diffend/results/<ts>.graded.json` (written by
/diffend:quiz after grading; contract: `graded.schema.json`). Raw answers sit beside
them in `<ts>.json` — prefer the `.graded.json`, it already carries verdicts, score,
and judge feedback.

Raw arguments: `$ARGUMENTS`
- `last` or empty → summarize the newest `.graded.json`: the `score` block (points/total,
  percent vs `threshold`, PASS/FAIL), then per question — ✓/✗ for closed (with
  `correct_answer` + `explanation` on a miss), PASS/FAIL for open (with `judge.feedback`
  and any `judge.missed_points`).
- `history` → list the last N runs (N = `history_keep`, default 20), newest-first, with
  timestamp, difficulty, and score.
- `<timestamp>` → summarize `<repo-root>/.diffend/results/<ts>.graded.json`.

Fallback for runs that predate graded output (only a raw `<ts>.json` exists): re-grade
MCQ/TF deterministically against the matching `.diffend/quiz-<ts>.json` (free, in-session)
and report open answers as ungraded — NEVER invoke the judge from this command.

If `.diffend/results/` is empty or missing, say so and suggest `/diffend:quiz`. Read files
with the Read tool only; this command spends no tokens on grading.
