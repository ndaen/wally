#!/bin/bash
# Construit Wally et l'installe dans /Applications (remplace la version précédente).
# Refuse de tourner si une Wally est ouverte : la remplacer sous ses pieds la casserait.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH=/opt/homebrew/bin:$PATH

if pgrep -f "Wally.app/Contents/MacOS/Wally" >/dev/null; then
  echo "Wally est ouverte : quitte-la (⌘Q) puis relance cette commande." >&2
  exit 1
fi

rm -rf dist/mac-arm64
npm run package
if [ ! -d dist/mac-arm64/Wally.app ]; then
  echo "Paquet introuvable : dist/mac-arm64/Wally.app" >&2
  exit 1
fi

# Wally a pu être ouverte pendant la construction.
if pgrep -f "Wally.app/Contents/MacOS/Wally" >/dev/null; then
  echo "Wally a été ouverte pendant la construction : quitte-la (⌘Q) puis relance." >&2
  exit 1
fi
# Copie à côté, puis échange : jamais d'/Applications sans Wally si la copie échoue.
rm -rf /Applications/.Wally.app.new
ditto dist/mac-arm64/Wally.app /Applications/.Wally.app.new
# Un lancement interrompu entre les deux mv laisse .old comme seule copie : on la remet d'abord.
[ -e /Applications/Wally.app ] || [ ! -d /Applications/.Wally.app.old ] || mv /Applications/.Wally.app.old /Applications/Wally.app
rm -rf /Applications/.Wally.app.old
if [ -e /Applications/Wally.app ]; then
  mv /Applications/Wally.app /Applications/.Wally.app.old
fi
mv /Applications/.Wally.app.new /Applications/Wally.app || {
  [ -e /Applications/Wally.app ] || [ ! -e /Applications/.Wally.app.old ] || mv /Applications/.Wally.app.old /Applications/Wally.app
  echo "Échange impossible : ancienne version restaurée." >&2
  exit 1
}
rm -rf /Applications/.Wally.app.old
# L'icône et l'inscription dans LaunchServices suivent le nouveau paquet.
touch /Applications/Wally.app
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f /Applications/Wally.app
echo "Installée : /Applications/Wally.app"
