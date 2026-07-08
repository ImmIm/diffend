---
name: report
description: "Show your most recent diffend quiz result, or a short history. Usage: /diffend:report [last|history|<timestamp>]"
---

# diffend: report

Results live in `<repo-root>/.diffend/results/<ts>.json` (written by /diffend:quiz).

Raw arguments: `$ARGUMENTS`
- `last` or empty → summarize the newest results file: total score vs `pass_threshold`,
  per-question ✓/✗, and judge feedback for open questions.
- `history` → list the last N result files (N = `history_keep`, default 20), newest-first, with
  timestamp, difficulty, and score.
- `<timestamp>` → summarize `<repo-root>/.diffend/results/<ts>.json`.

If `.diffend/results/` is empty or missing, say so and suggest `/diffend:quiz`. Read files with the
Read tool only; this command never grades.
