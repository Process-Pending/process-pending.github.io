#!/bin/bash
set -eu
cd "$(dirname "$0")"
mkdir -p .wrangler
python3 - <<'PY'
import json
from pathlib import Path
config = json.loads(Path("wrangler.live.jsonc").read_text())
config.pop("routes", None)
config["workers_dev"] = False
config["vars"]["ENABLE_LIVE_PAYMENTS"] = "no"
config["main"] = "../src/index.js"
config["assets"]["directory"] = "../../checkout"
Path(".wrangler/staging-live.json").write_text(json.dumps(config, indent=2))
PY
export WRANGLER_SEND_METRICS=false WRANGLER_HIDE_BANNER=true
if [ ! -r /dev/tty ]; then echo "Run in an interactive terminal." >&2; exit 1; fi
for name in PAYPAL_CLIENT_ID PAYPAL_CLIENT_SECRET; do
  printf 'Enter live %s (hidden): ' "$name" > /dev/tty
  IFS= read -r -s value < /dev/tty
  printf '\n' > /dev/tty
  if ! [[ "$value" =~ ^[A-Za-z0-9_+/.=-]+$ ]]; then
    echo "Unexpected credential format. Stopped." >&2
    unset value
    exit 1
  fi
  printf '%s' "$value" | npx wrangler secret put "$name" --config .wrangler/staging-live.json
  unset value
done
echo "Live credentials stored in Cloudflare. Payments remain disabled and no routes are attached."
