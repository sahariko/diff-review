#!/usr/bin/env bash
# Post Claude's reply to a comment thread (marks it "addressed"). usage: bash reply.sh <SERVER_URL> <thread-id> "what you did, or why not"
python3 -c 'import json,sys; print(json.dumps({"id": sys.argv[1], "by": "claude", "text": sys.argv[2]}))' "${2:?thread id}" "${3:?reply text}" |
  curl -sf -H 'Content-Type: application/json' -d @- "${1:?server url}/reply" >/dev/null && echo "replied to $2"
