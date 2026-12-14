#!/bin/bash
# Lance claude (haiku) dans une session tmux du serveur dédié, depuis l'environnement propre,
# et affiche le pid du processus claude (= pid du pane).
#   ./lancer.sh <session-tmux> [arguments claude…]
set -euo pipefail
S="$1"; shift
"$(dirname "$0")/../clean-env.sh" /opt/homebrew/bin/tmux -L wally-spikes new-session -d -s "$S" -x 200 -y 50 \
  -c "$HOME/wally-spike-sandboxes/h2" "$HOME/.local/bin/claude --model haiku $*"
/opt/homebrew/bin/tmux -L wally-spikes list-panes -t "$S" -F '#{pane_pid}'
