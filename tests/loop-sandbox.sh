#!/usr/bin/env bash
# Builds a throwaway repo with a small branch full of things worth commenting on, to try the feedback loop for real.
# usage: bash tests/loop-sandbox.sh [dir]     (default /tmp/diff-review-sandbox; it is wiped first)
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
dir="${1:-/tmp/diff-review-sandbox}"
rm -rf "$dir" && mkdir -p "$dir" && cd "$dir"
git init -q -b main && git config user.name t && git config user.email t@example.com
printf '# cart\nTiny price helpers.\n' > README.md
git add -A && git commit -qm "init"
git checkout -q -b add-discounts
cat > cart.js <<'EOF'
// Totals for a shopping cart. Prices are in cents.
function total(items, discount) {
  let sum = 0;
  for (let i = 0; i <= items.length; i++) {
    sum += items[i].price * items[i].qty;
  }
  return sum - sum * discount / 100;
}

function d(x) {
  return (x / 100).toFixed(2);
}

module.exports = { total, d };
EOF
cat > test.js <<'EOF'
const assert = require("assert");
const { total, d } = require("./cart");
assert.strictEqual(total([{ price: 1000, qty: 2 }, { price: 500, qty: 1 }], 10), 2250);
assert.strictEqual(total([], 0), 0);
assert.throws(() => total([{ price: 100, qty: 1 }], 150), RangeError); // discount must be 0-100
assert.strictEqual(d(1999), "19.99");
console.log("ok");
EOF
git add -A && git commit -qm "Add cart totals with a percentage discount"
cat <<EOF

Sandbox ready: $dir  (branch add-discounts; 'node test.js' fails on purpose: loop, off-by-one, no discount check)

Try the loop:
  cd $dir && claude --plugin-dir $here
  > /diff-review
Then in the browser:
  1. comment on 'i <= items.length'     ("off by one?")
  2. comment on 'function d'            ("bad name")
  3. comment on 'sum - sum * discount'  ("what if discount > 100?")
  4. Send. Claude should fix, reply on all 3 threads and re-render; the page reloads by itself.
  5. Resolve two, reply "still wrong" on the third; Send again; Claude should answer again.
  6. Resolve all, Approve. Claude should stop the server and finish.
Pass when: 'node test.js' prints ok, every thread got a reply, and no review_server.py is left running (pgrep -f review_server).
EOF
