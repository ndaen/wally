#!/bin/bash
# Lance une commande avec le token OAuth de Noah et SANS les variables héritées de la
# session Claude Code parente (CLAUDECODE, CLAUDE_CODE_SESSION_ID, socket de messagerie…),
# pour que les sessions des spikes soient de vraies sessions indépendantes.
# Usage : ./clean-env.sh <commande> [args…]   — ne jamais afficher le token.
set -euo pipefail
for v in $(env | grep -oE '^(CLAUDE[A-Z0-9_]*|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN)=' | tr -d '='); do
  unset "$v"
done
export CLAUDE_CODE_OAUTH_TOKEN="$(cat "$HOME/.config/claude/oauth-token")"
exec "$@"
