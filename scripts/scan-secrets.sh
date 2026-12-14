#!/usr/bin/env bash
# Scan de secrets léger, sans dépendance : cherche des formats de jetons connus dans les fichiers suivis.
# Ne voit que l'arbre de HEAD et l'index (git grep), pas l'historique.
# Sorties : 0 = rien trouvé, 1 = secret potentiel, 2 = scan impossible (jamais un faux « propre »).
# Faux positif : construire la valeur factice par concaténation pour qu'elle n'apparaisse pas en clair.
set -uo pipefail
root=$(git rev-parse --show-toplevel) || { echo "::error::pas un dépôt git : scan non effectué." >&2; exit 2; }
cd "$root"

PATTERNS='sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{32,}|sk-(proj|svcacct)-[A-Za-z0-9_-]{40,}|gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,}|npm_[A-Za-z0-9]{36}|AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|xox[abprs]-[A-Za-z0-9-]{10,}|PRIVATE KEY( BLOCK)?-----|CLAUDE_CODE_OAUTH_TOKEN=[A-Za-z0-9_-]{16,}'

status=0
git grep -nIE -e "$PATTERNS" -- . ':!package-lock.json' ':!scripts/scan-secrets.sh' || status=$?
case $status in
  0) echo "::error::Secret potentiel détecté (voir ci-dessus)." >&2; exit 1 ;;
  1) echo "Aucun secret détecté." ;;
  *) echo "::error::git grep a échoué (code $status) : scan non effectué." >&2; exit 2 ;;
esac
