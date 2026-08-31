#!/bin/zsh
# 🐠 Packet Reef launcher — double-click to start the reef and open it.
# Close this Terminal window to stop the server.

# The repo is wherever this script lives — ${0:A:h} is zsh for "absolute
# path of this file, directory part," so a clone anywhere works.
REEF_DIR="${0:A:h}"
URL="http://localhost:7333"

# Already swimming? Just open it.
if curl -s --max-time 1 "$URL/api/state" > /dev/null 2>&1; then
  open "$URL"
  echo "🐠 Packet Reef is already swimming — opened $URL"
  echo "   (This window can be closed.)"
  exit 0
fi

NODE_BIN="$(command -v node)"
[[ -x "$NODE_BIN" ]] || NODE_BIN="/opt/homebrew/bin/node"
if [[ ! -x "$NODE_BIN" ]]; then
  echo "❌ Node.js not found. Install it (brew install node) and try again."
  echo "Press any key to close…"
  read -k 1
  exit 1
fi

if [[ ! -f "$REEF_DIR/server.mjs" ]]; then
  echo "❌ Packet Reef not found at $REEF_DIR"
  echo "Press any key to close…"
  read -k 1
  exit 1
fi

# Open the browser once the server has had a moment to start.
( sleep 1.5; open "$URL" ) &

echo "🐠 Packet Reef — $URL"
echo "   Every creature is a real connection. Close this window to stop."
echo ""
cd "$REEF_DIR" || exit 1
exec "$NODE_BIN" server.mjs
