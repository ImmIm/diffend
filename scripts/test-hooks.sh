#!/usr/bin/env bash
# scripts/test-hooks.sh — unit-tests diffend-state.mjs `check` + `mark-quizzed` + `prune`
# (Git Bash on Windows / any POSIX sh).
# Builds a hermetic temp git repo, drives fixture stdin JSON through `check`, asserts exit + stdout.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
SCRIPT="$HERE/../core/bin/diffend-state.mjs"
pass=0; fail=0

TMP="$(mktemp -d)"
trap 'cd /; rm -rf "$TMP"' EXIT
cd "$TMP"
git init -q
git config user.email t@t.t; git config user.name t
printf 'base\n' > f.txt
git add f.txt && git commit -q -m base
BASE="$(git rev-parse HEAD)"
# ~50 unstaged added lines -> churn well above a low threshold
for i in $(seq 1 50); do printf 'line %s\n' "$i" >> f.txt; done
mkdir -p .diffend

cfg() { printf '{"mode":"%s","strict":%s,"auto_threshold_lines":%s}\n' "$1" "$2" "$3" > .diffend/config.json; }
state() { printf '%s\n' "$1" > .diffend/state.json; }
run()  { printf '%s' "$1" | node "$SCRIPT" check; }   # echoes check stdout, sets $?

# assert: name | stdin-json | expected-exit | needle ("" = expect empty stdout)
assert() {
  local name="$1" stdin="$2" want_exit="$3" needle="$4"
  local out code; out="$(run "$stdin")"; code=$?
  local ok=1
  [ "$code" = "$want_exit" ] || ok=0
  if [ -z "$needle" ]; then [ -z "$out" ] || ok=0; else case "$out" in *"$needle"*) ;; *) ok=0;; esac; fi
  if [ "$ok" = 1 ]; then pass=$((pass+1)); echo "ok   - $name";
  else fail=$((fail+1)); echo "FAIL - $name (exit=$code out=$out)"; fi
}

NOW_MS="$(( $(date +%s) * 1000 ))"
BASE_STATE="{\"last_quizzed_sha\":\"$BASE\"}"

# 1. stop_hook_active:true -> exit 0, no output (loop guard), even in auto+strict
cfg auto true 10;  state "$BASE_STATE"
assert "stop_hook_active guard" '{"stop_hook_active":true}' 0 ""

# 2. mode not auto -> exit 0, no output
cfg on-demand false 10; state "$BASE_STATE"
assert "mode not auto" '{"stop_hook_active":false}' 0 ""

# 3. below threshold -> exit 0, no output (50 churn < 100000)
cfg auto false 100000; state "$BASE_STATE"
assert "below threshold" '{"stop_hook_active":false}' 0 ""

# 4. above threshold, strict:false -> systemMessage JSON, exit 0
cfg auto false 10; state "$BASE_STATE"
assert "nudge (systemMessage)" '{"stop_hook_active":false}' 0 '"systemMessage"'

# 5. above threshold, strict:true -> decision block JSON, exit 0
cfg auto true 10; state "$BASE_STATE"
assert "block (decision)" '{"stop_hook_active":false}' 0 '"decision":"block"'

# 6. cooldown active (last_nudge_ts within 60s) -> no re-nudge, exit 0, no output
cfg auto false 10; state "{\"last_quizzed_sha\":\"$BASE\",\"last_nudge_ts\":$NOW_MS}"
assert "cooldown suppresses re-nudge" '{"stop_hook_active":false}' 0 ""

# 7. mark-quizzed then check on the SAME change set -> suppressed (last_quizzed_tree match)
cfg auto false 10; state "$BASE_STATE"
node "$SCRIPT" mark-quizzed > /dev/null
assert "mark-quizzed suppresses same-tree nudge" '{"stop_hook_active":false}' 0 ""

# 8. ...but NEW churn after mark-quizzed nudges again (reset keys off fingerprint, not counters)
for i in $(seq 1 20); do printf 'more %s\n' "$i" >> f.txt; done
assert "new churn after mark-quizzed re-nudges" '{"stop_hook_active":false}' 0 '"systemMessage"'

# 9. prune --keep 2 drops the oldest run's artifacts (results + quiz files, as a unit)
mkdir -p .diffend/results
for ts in 20260101-000001 20260102-000002 20260103-000003; do
  printf '{}' > ".diffend/results/$ts.json"
  printf '{}' > ".diffend/results/$ts.graded.json"
  printf '{}' > ".diffend/quiz-$ts.json"
  printf 'x'  > ".diffend/quiz-$ts.html"
done
node "$SCRIPT" prune --keep 2 > /dev/null
left="$(ls .diffend/results | wc -l | tr -d ' ')"
gone=1
for f in ".diffend/results/20260101-000001.json" ".diffend/results/20260101-000001.graded.json" \
         ".diffend/quiz-20260101-000001.json" ".diffend/quiz-20260101-000001.html"; do
  [ -e "$f" ] && gone=0
done
if [ "$left" = 4 ] && [ "$gone" = 1 ]; then pass=$((pass+1)); echo "ok   - prune keeps newest N runs"
else fail=$((fail+1)); echo "FAIL - prune keeps newest N runs (left=$left oldest_gone=$gone)"; fi

echo "-----"; echo "pass=$pass fail=$fail"
[ "$fail" = 0 ]
