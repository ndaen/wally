#!/bin/bash
# Signe en local le brouillon construit par GitHub Actions, puis le publie.
# Usage : scripts/publish-draft.sh <version>   (ex. 1.6.0)
# Contrôles avant toute signature : brouillon uniquement ; commit cible = ancêtre de HEAD ; attestation
# de provenance (`gh attestation verify`) : zip construit par .github/workflows/release.yml sur
# refs/heads/main, au commit cible du brouillon ; brouillon = ce seul zip ; version de l'Info.plist.
# La clé privée (~/.config/wally/release-ed25519.pem, ou WALLY_RELEASE_KEY) reste sur cette machine.
# Télécharge le zip du brouillon v<version>, le signe, vérifie avec PUBLIC_KEY, ajoute le .sig,
# puis passe la release de brouillon à publiée (c'est à ce moment que GitHub crée le tag).
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH=/opt/homebrew/bin:$PATH

VERSION="${1:-}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Usage : scripts/publish-draft.sh <version> (ex. 1.6.0)" >&2; exit 2; }
TAG="v$VERSION"
NAME="Wally-$VERSION-arm64.zip"
REPO=ndaen/wally
export GH_REPO="$REPO"
KEY="${WALLY_RELEASE_KEY:-$HOME/.config/wally/release-ed25519.pem}"

[ -f "$KEY" ] || { echo "Clé de signature introuvable : $KEY" >&2; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "gh n'est pas connecté : gh auth login." >&2; exit 1; }

IS_DRAFT=$(gh release view "$TAG" --json isDraft -q .isDraft 2>/dev/null || true)
[ "$IS_DRAFT" = true ] || { echo "Pas de brouillon $TAG (absent ou déjà publié)." >&2; exit 1; }
if git ls-remote --exit-code --tags origin "refs/tags/$TAG" >/dev/null 2>&1; then
  echo "Le tag $TAG existe déjà sur GitHub : refus." >&2; exit 1
fi

TARGET=$(gh release view "$TAG" --json targetCommitish -q .targetCommitish)
[[ "$TARGET" =~ ^[0-9a-f]{40}$ ]] || { echo "Commit cible invalide : $TARGET" >&2; exit 1; }
git fetch -q origin
git merge-base --is-ancestor "$TARGET" HEAD || { echo "Le commit cible $TARGET n'est pas un ancêtre de HEAD." >&2; exit 1; }
ASSETS=$(gh release view "$TAG" --json assets -q '.assets[].name')
[ "$ASSETS" = "$NAME" ] || { echo "Le brouillon doit contenir seulement $NAME (trouvé : $ASSETS)." >&2; exit 1; }

# Dossier neuf et vide : le zip téléchargé n'est pas fiable avant vérification, on n'exécute rien dedans.
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
gh release download "$TAG" --pattern "$NAME" --dir "$WORK"
[ -f "$WORK/$NAME" ] || { echo "$NAME absent du brouillon." >&2; exit 1; }

# Provenance AVANT toute extraction : échec = rien n'est signé.
gh attestation verify "$WORK/$NAME" --repo "$REPO" \
  --signer-workflow "$REPO/.github/workflows/release.yml" \
  --source-ref refs/heads/main --source-digest "$TARGET" --deny-self-hosted-runners

# Le paquet doit annoncer la version demandée : sinon l'updater bouclerait.
BUILT=$(unzip -p "$WORK/$NAME" Wally.app/Contents/Info.plist | plutil -extract CFBundleShortVersionString raw -o - -)
[ "$BUILT" = "$VERSION" ] || { echo "Le paquet est en $BUILT, pas en $VERSION." >&2; exit 1; }

# Ce que le zip embarque, pour que Noah juge avant de signer : commits depuis le dernier tag publié,
# et diff des fichiers qui pilotent la construction (dépendances, workflows, scripts, packaging).
LAST_TAG=$(git tag --list 'v*' --sort=-v:refname | grep -vxF "$TAG" | head -1 || true)
if [ -n "$LAST_TAG" ]; then
  echo "== Commits $LAST_TAG..$TARGET =="
  git --no-pager log --oneline "$LAST_TAG..$TARGET" | cat -v
  echo "== Fichiers de construction modifiés depuis $LAST_TAG =="
  git --no-pager diff --stat "$LAST_TAG" "$TARGET" -- package.json package-lock.json .github scripts electron-builder.yml
else
  echo "Aucun tag publié précédent : relis l'historique à la main (git log $TARGET)."
fi
read -r -p 'Signer ? (oui/non) ' ANSWER || ANSWER=
[ "$ANSWER" = oui ] || { echo "Signature refusée : rien n'est publié." >&2; exit 1; }

LOCAL_SHA=$(shasum -a 256 "$WORK/$NAME" | cut -d' ' -f1)
echo "SHA-256 du zip à signer : $LOCAL_SHA"
node scripts/sign-release.mjs "$WORK/$NAME" "$KEY"
node scripts/verify-release.mjs "$WORK/$NAME"

gh release upload "$TAG" "$WORK/$NAME.sig" --clobber
# Le zip du brouillon ne doit pas avoir changé depuis la vérification.
REMOTE=$(gh release view "$TAG" --json assets -q ".assets[] | select(.name==\"$NAME\") | .digest")
[ "$REMOTE" = "sha256:$LOCAL_SHA" ] || { echo "Le zip du brouillon a changé ($REMOTE) : non publié." >&2; exit 1; }
gh release edit "$TAG" --draft=false
echo "Publiée : $TAG"
