---
name: quiz
description: "Generate a quiz from the current git diff and grade your answers in the terminal. Usage: /diffend:quiz [easy|medium|hard] [--base <ref>] [--display terminal|html|auto]"
---

# diffend: quiz

Run the `diffend` quiz flow. Do exactly this, in order.

## 1. Parse arguments
Raw arguments: `$ARGUMENTS`
- First bare word matching `easy|medium|hard` → `difficulty`.
- `--base <ref>` → `base_ref`.
- `--display terminal|html|auto` → `display`.
- Ignore unknown flags; never error on them.

## 2. Resolve effective config (first hit wins)
1. Arguments parsed above.
2. Project file `<repo-root>/.diffend/config.json` (Read; skip if missing).
3. User file `~/.claude/diffend.config.json` (Read; skip if missing).
4. Built-in defaults:
   ```json
   { "mode":"on-demand","strict":false,"auto_threshold_lines":40,"difficulty":"medium",
     "display":"terminal","base_ref":"HEAD","judge_model":"haiku","include_untracked":true,
     "exclude":["*.lock","dist/**","*.snap"],"pass_threshold":0.7,"history_keep":20 }
   ```
Merge key-by-key; a higher-priority source wins. Print the resolved `difficulty`, `base_ref`,
`display`, `judge_model`.

## 3. First-run bootstrap
If `<repo-root>/.diffend/` does not exist, create it and write the built-in defaults above to
`<repo-root>/.diffend/config.json`. Remind the user to add `.diffend/` to `.gitignore` (keeping
`config.json` tracked).

## 4. Execute the canonical workflow
Read `${CLAUDE_PLUGIN_ROOT}/prompts/workflow.md` and follow it exactly, passing the effective
config. That file owns all quiz logic (diff collection → generator subagent → terminal delivery
→ grading → report). Do not reimplement it here.

## 5. HTML / auto display
HTML mode is available. When `display` resolves to `html` (or `auto` finds a browser via
`diffend-serve --probe`), the workflow (Step 4) writes `.diffend/quiz-<ts>.html` and runs the
`diffend-serve` collector, which **blocks until you submit in the browser or it times out**.
Run that collector command with a Bash tool timeout of **600000 ms** (the maximum); the workflow
passes the collector `--timeout 590` so it self-terminates cleanly *before* the tool cap. Without
the long tool timeout the collector is killed early and the quiz looks like it hung. `auto` falls
back to terminal when no local browser is detected.
