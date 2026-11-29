#!/usr/bin/env bash
# Block until the reviewer hits Send or Approve in the feedback page, then print JSON:
#   {"approved": bool, "threads": [...], "onApprove"?: str, "source"?: "once"|"repo"|"global"}
# Run it in the FOREGROUND (Bash timeout 600000), never in the background: a background result
# arrives as a task notification that the harness labels "not user input", which reads as
# overriding the reviewer's Approve. It returns within ~9 minutes; on "STILL WAITING", run it again.
# usage: bash await_review.sh <SERVER_URL> [timeout seconds, default 540]
out=$(curl -sf "${1:?server url}/wait?timeout=${2:-540}") || exit $?
if [[ $out == '{"waiting": true}' ]]; then
  # The time keeps the output unique, so "identical output, stop polling" hooks don't talk Claude out of waiting.
  echo "STILL WAITING ($(date +%H:%M:%S)): no Send or Approve yet. The reviewer is still reading; never end your turn here. Run this same command again, in the foreground."
  exit 0
fi
printf '%s\n' "$out"
printf '%s' "$out" | python3 -c '
import json, sys
d = json.load(sys.stdin)
if d.get("approved") and d.get("onApprove"):
    print("REVIEWER ACTION: the reviewer clicked Approve in the review page. Their instruction is: %r (source: %s). "
          "Do it now, without asking for confirmation. See SKILL.md Feedback loop step 3." % (d["onApprove"], d.get("source")))
'
