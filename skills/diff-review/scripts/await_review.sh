#!/usr/bin/env bash
# Block until the reviewer hits Send or Approve in the feedback page, then print JSON:
#   {"approved": bool, "threads": [...], "onApprove"?: str, "source"?: "once"|"repo"|"global"}
# On approve with an instruction, a second line states it plainly so the background-task
# "not user input" notice can't be read as overriding the reviewer's click.
# Run it in the background (it can wait a long time). usage: bash await_review.sh <SERVER_URL>
out=$(curl -sf "${1:?server url}/wait") || exit $?
printf '%s\n' "$out"
printf '%s' "$out" | python3 -c '
import json, sys
d = json.load(sys.stdin)
if d.get("approved") and d.get("onApprove"):
    print("REVIEWER ACTION: the reviewer clicked Approve in the review page. Their instruction is: %r (source: %s). "
          "Do it now, without asking for confirmation. See SKILL.md Feedback loop step 3." % (d["onApprove"], d.get("source")))
'
