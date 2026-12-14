#!/bin/bash
# Publie une version de Wally : build, zip, signature ed25519, tag v<version>, release GitHub.
# Usage : npm run release [-- --dry-run | --ci]
# --ci : mode GitHub Actions, SANS clé (elle ne quitte jamais cette machine) : build + zip + release
# en BROUILLON sans `.sig` (l'updater la refuserait) ; jamais publiée. Noah la signe et la publie en
# local : `scripts/publish-draft.sh <version>`. Exige GITHUB_ACTIONS=true ; ne tourne que sur main.
# La clé privée (~/.config/wally/release-ed25519.pem, ou WALLY_RELEASE_KEY) ne quitte jamais cette
# machine ; la clé publique est dans src/main/updater.ts. Création : node scripts/gen-release-key.mjs
# --dry-run : construit, zippe et signe, mais ne tague rien, ne publie rien, et ne bloque
# pas sur un arbre sale ou une version déjà taguée (il le signale seulement).
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH=/opt/homebrew/bin:$PATH

DRY=0
CI_MODE=0
case "${1:-}" in
  "") ;;
  --dry-run) DRY=1 ;;
  --ci) CI_MODE=1 ;;
  *) echo "Usage : npm run release [-- --dry-run | --ci]" >&2; exit 2 ;;
esac
if [ "$CI_MODE" = 1 ]; then
  [ "${GITHUB_ACTIONS:-}" = true ] || { echo "--ci n'est valable que dans GitHub Actions." >&2; exit 2; }
  [ "${GITHUB_REF:-}" = refs/heads/main ] || { echo "--ci : seulement sur refs/heads/main (ici : ${GITHUB_REF:-?})." >&2; exit 1; }
fi
# `npm run release --dry-run` (sans `--`) : npm garde le drapeau et l'expose ainsi.
if [ "${npm_config_dry_run:-}" = true ]; then DRY=1; fi

# Un problème bloque une vraie release ; à blanc, on le signale seulement.
problem() {
  if [ "$DRY" = 1 ]; then echo "⚠ (à blanc) $1" >&2; else echo "$1" >&2; exit 1; fi
}

VERSION=$(node -p "require('./package.json').version")
TAG="v$VERSION"
APP=dist/mac-arm64/Wally.app
OUT=dist/release
ZIP="$OUT/Wally-$VERSION-arm64.zip"
SIG="$ZIP.sig"
KEY="${WALLY_RELEASE_KEY:-$HOME/.config/wally/release-ed25519.pem}"

[ -z "$(git status --porcelain)" ] || problem "Arbre de travail sale : commit ou range tes changements d'abord."
git rev-parse -q --verify "refs/tags/$TAG" >/dev/null && problem "Le tag $TAG existe déjà : monte la version dans package.json."
[ "$CI_MODE" = 1 ] || [ -z "$(git ls-remote --tags origin "refs/tags/$TAG")" ] || problem "Le tag $TAG existe déjà sur GitHub : monte la version dans package.json."
if [ "$CI_MODE" = 1 ]; then
  : # checkout sans identifiants (persist-credentials: false) : le workflow a déjà vérifié la version
elif [ "$DRY" = 0 ]; then
  git fetch -q origin
  git branch -r --contains HEAD | grep -q . || problem "Le commit courant n'est pas sur GitHub : pousse-le d'abord."
  gh auth status >/dev/null 2>&1 || problem "gh n'est pas connecté : gh auth login."
fi

[ "$CI_MODE" = 1 ] || [ -f "$KEY" ] || problem "Clé de signature introuvable : $KEY (node scripts/gen-release-key.mjs)."

rm -rf dist/mac-arm64 "$OUT"
npm run package
[ -d "$APP" ] || { echo "Paquet introuvable : $APP" >&2; exit 1; }

# Le zip doit contenir la version annoncée : sinon l'updater bouclerait.
BUILT=$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$APP/Contents/Info.plist")
[ "$BUILT" = "$VERSION" ] || { echo "Le paquet est en $BUILT, package.json en $VERSION." >&2; exit 1; }

mkdir -p "$OUT"
ditto -c -k --keepParent "$APP" "$ZIP"
echo "Zip : $ZIP ($(du -h "$ZIP" | cut -f1))"

# Signature détachée, puis contrôle avec la clé publique embarquée dans l'updater : une clé
# privée qui ne correspond pas ferait refuser la mise à jour à toutes les installations.
if [ "$CI_MODE" = 0 ] && [ -f "$KEY" ]; then
  node scripts/sign-release.mjs "$ZIP" "$KEY"
  node scripts/verify-release.mjs "$ZIP"
fi

if [ "$DRY" = 1 ]; then
  echo "À blanc : rien n'est tagué ni publié."
  exit 0
fi

if [ "$CI_MODE" = 1 ]; then
  # Brouillon non signé : pas de tag, pas de .sig, invisible de l'updater.
  gh release create "$TAG" "$ZIP" --draft --target "$(git rev-parse HEAD)" --title "Wally $VERSION" --generate-notes
  echo "Brouillon créé : $TAG (non signé). À signer et publier en local : scripts/publish-draft.sh $VERSION"
  exit 0
fi

# gh crée le tag côté GitHub sur ce commit : si ça échoue, rien n'est à défaire.
gh release create "$TAG" "$ZIP" "$SIG" --target "$(git rev-parse HEAD)" --title "Wally $VERSION" --generate-notes
git fetch -q origin "refs/tags/$TAG:refs/tags/$TAG"
echo "Publiée : $TAG"
