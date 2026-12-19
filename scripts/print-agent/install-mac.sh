#!/usr/bin/env bash
# Installs the POS print agent on a Mac so bills print straight to the printer with no
# print dialog. It starts by itself when this user signs in and restarts if it stops.
#
#   bash scripts/print-agent/install-mac.sh https://pos.yourshop.lk
#
# Then open the POS > Settings > Printing, choose the printer and print a test bill.
# Remove it again:   bash scripts/print-agent/install-mac.sh --uninstall
set -euo pipefail

LABEL="lk.pos.printagent"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
INSTALL_DIR="$HOME/Library/Application Support/PosPrintAgent"
PORT="${PORT:-9101}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

stop_agent() {
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
}

if [[ "${1:-}" == "--uninstall" ]]; then
  stop_agent
  rm -f "$PLIST"
  echo "The POS print agent was removed. Its files are still in: $INSTALL_DIR"
  exit 0
fi

SITE="${1:-}"
SITE="${SITE%/}"
if [[ ! "$SITE" =~ ^https?://[^/[:space:]]+$ ]]; then
  echo "Give the POS website address, e.g.:  bash $0 https://pos.yourshop.lk" >&2
  exit 1
fi

NODE="$(command -v node || true)"
if [[ -z "$NODE" ]]; then
  echo "Node.js is needed. Install the LTS version from https://nodejs.org (or: brew install node), then run this again." >&2
  exit 1
fi

stop_agent
mkdir -p "$INSTALL_DIR" "$HOME/Library/LaunchAgents"
cp "$HERE/../print-agent.mjs" "$INSTALL_DIR/print-agent.mjs"

# Settings: keep the printers already chosen, update the site and port
CONFIG="$INSTALL_DIR/print-agent.config.json"
SITE="$SITE" PORT="$PORT" CONFIG="$CONFIG" "$NODE" -e '
  const fs = require("fs");
  let old = {};
  try { old = JSON.parse(fs.readFileSync(process.env.CONFIG, "utf8")); } catch {}
  const site = process.env.SITE;
  const next = {
    ...old,
    port: Number(process.env.PORT),
    allowedOrigins: [site, ...(old.allowedOrigins || []).filter((o) => o !== site)],
    printers: { thermal: old.printers?.thermal || "", invoice: old.printers?.invoice || "" },
  };
  fs.writeFileSync(process.env.CONFIG, JSON.stringify(next, null, 2) + "\n");
'

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>$INSTALL_DIR/print-agent.mjs</string>
  </array>
  <key>WorkingDirectory</key><string>$INSTALL_DIR</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$INSTALL_DIR/agent.log</string>
  <key>StandardErrorPath</key><string>$INSTALL_DIR/agent.log</string>
</dict>
</plist>
EOF

launchctl bootstrap "gui/$(id -u)" "$PLIST"

for _ in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then
    echo
    echo "The POS print agent is installed and running."
    echo "  Website allowed : $SITE"
    echo "  Files and log   : $INSTALL_DIR"
    echo
    echo "Printers on this Mac:"
    lpstat -e 2>/dev/null | sed 's/^/  - /' || true
    echo
    echo "Next: open the POS > Settings > Printing, choose the printer and print a test bill."
    echo "The first time, the browser asks to let the website reach this computer: click Allow."
    exit 0
  fi
  sleep 0.5
done
echo "The print agent did not start. See: $INSTALL_DIR/agent.log" >&2
exit 1
