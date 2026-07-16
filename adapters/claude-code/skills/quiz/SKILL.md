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
     "exclude":["*.lock","dist/**","*.snap",".env",".env.*","*.pem","*.key","id_rsa*","credentials.json",".diffend/**"],"pass_threshold":0.7,"history_keep":20 }
   ```
Merge key-by-key; a higher-priority source wins. Print the resolved `difficulty`, `base_ref`,
`display`, `judge_model`.

## 3. First-run bootstrap
If `<repo-root>/.diffend/` does not exist, create it and write the built-in defaults above to
`<repo-root>/.diffend/config.json`. Then protect the answer-bearing artifacts: if
`<repo-root>/.gitignore` has no `.diffend/` rule, APPEND these two lines (create the file if
absent). This keeps `quiz-*.json` (which holds answers/rubrics) out of git while keeping the
committable config tracked — do NOT just remind the user; actually write it:
```gitignore
.diffend/
!.diffend/config.json
```

## 4. Execute the canonical workflow
Read `${CLAUDE_PLUGIN_ROOT}/prompts/workflow.md` and follow it exactly, passing the effective
config. That file owns all quiz logic (diff collection → generator subagent → terminal delivery
→ grading → report). Do not reimplement it here.

## 5. HTML / auto display
HTML mode is available. Invoke every plugin script by its concrete path — bare names like
`diffend-serve` are NOT executable commands on every platform. The shipped quiz template is at
`${CLAUDE_PLUGIN_ROOT}/templates/quiz.html`.
- `display: auto` → probe first:
  `node "${CLAUDE_PLUGIN_ROOT}/bin/diffend-serve.mjs" --probe` (exit 0 = a local browser is
  available → use HTML; non-zero → fall back to terminal).
- HTML → the workflow (Step 4) builds `.diffend/quiz-<ts>.html` with the shipped injector:
  `node "${CLAUDE_PLUGIN_ROOT}/bin/diffend-inject.mjs" --quiz .diffend/quiz-<ts>.json
  --template "${CLAUDE_PLUGIN_ROOT}/templates/quiz.html" --out .diffend/quiz-<ts>.html`.
  It strips answers/rubrics/explanations and escapes every `<` as `\u003c` (never `&lt;`);
  if it exits NON-ZERO, abort the HTML path and report its stderr — never hand-build the page.
  Then run the collector (`node "${CLAUDE_PLUGIN_ROOT}/bin/diffend-serve.mjs"
  --quiz .diffend/quiz-<ts>.html --out .diffend/results/<ts>.json --timeout 590`), which
  **blocks until you submit or it times out**. Run that collector command with a Bash tool
  timeout of **600000 ms** (the maximum); the workflow passes the collector `--timeout 590` so
  it self-terminates cleanly *before* the tool cap. Without the long tool timeout the collector
  is killed early and the quiz looks like it hung.

## 6. Post-quiz state (workflow Step 7)
Never write `.diffend/state.json` by hand — the state script is its single owner:
- `node "${CLAUDE_PLUGIN_ROOT}/bin/diffend-state.mjs" mark-quizzed`
- `node "${CLAUDE_PLUGIN_ROOT}/bin/diffend-state.mjs" prune --keep <history_keep>`
