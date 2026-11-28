#!/usr/bin/env bash
# Block until the reviewer hits Send or Approve in the feedback page, then print JSON:
#   {"approved": bool, "threads": [{"id","path","line","code","status","messages":[{"by","text"}]}]}
# Run it in the background (it can wait a long time). usage: bash await_review.sh <SERVER_URL>
curl -sf "${1:?server url}/wait"
