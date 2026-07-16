---
name: configure
description: "View/edit diffend's per-repo config (<repo>/.diffend/config.json) and print the resolved effective config. Usage: /diffend:configure [key=value ...]"
---

# diffend: configure

## 1. Load
Read `<repo-root>/.diffend/config.json`; create it from these defaults if missing:
```json
{ "mode":"on-demand","strict":false,"auto_threshold_lines":40,"difficulty":"medium",
  "display":"terminal","base_ref":"HEAD","judge_model":"haiku","include_untracked":true,
  "exclude":["*.lock","dist/**","*.snap",".env",".env.*","*.pem","*.key","id_rsa*","credentials.json",".diffend/**"],"pass_threshold":0.7,"history_keep":20 }
```

## 2. Apply edits
Raw arguments: `$ARGUMENTS`
- Each `key=value` token sets that key. Coerce to the schema type (bool, number, string, or
  comma-list → array). Validate enums: mode ∈ off|on-demand|auto; difficulty ∈ easy|medium|hard;
  display ∈ terminal|html|auto; judge_model ∈ haiku|inherit. Reject invalid values with a clear
  message and do not write them.
- `judge_model` scope: in this (Claude Code) adapter the judge runs as the `quiz-judge`
  subagent, whose model is FIXED by its agent definition — the key has no effect here and is
  kept for forward-compat with inline hosts (e.g. Codex), where the workflow selects the judge
  model. If the user sets it, accept + write it but say so explicitly.
- With no arguments, modify nothing — just report.

## 3. Write + report
- Write the merged object back to `<repo-root>/.diffend/config.json`, pretty-printed (2-space).
- Print the **resolved effective config** as a table (source = project > user > defaults; args are
  empty for this command), labelling which source each value came from. Label the `judge_model`
  row `fixed: haiku (subagent adapter)`.
