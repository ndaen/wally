# wally

> Les sessions Claude Code du terminal, lisibles dans une app Mac : chat mis en forme,
> fichiers en onglets (lecture seule), sous-agents visibles. Ce n'est pas un terminal.

**Avant tout travail : lire `docs/spec.md` (la spec validée), `docs/TODO.md` (le plan) et
`docs/LESSONS.md`.** L'ancien code de Wally (août 2026) est archivé dans la branche
`archive/v0` : ne jamais s'en inspirer ni le réutiliser.

## Stack (décidée, spec §6)

Electron + React + TypeScript + Vite + Tailwind. Claude Agent SDK
(`@anthropic-ai/claude-agent-sdk`) dans le processus principal, qui pilote le CLI du terminal de Noah
(`/Users/ndaen/.local/bin/claude`). Lecture des sessions par les fonctions du SDK (pas de SQLite),
`fs.watch` sur les JSONL suivis, registre `~/.claude/sessions/` pour les sessions du terminal.
CodeMirror 6 en lecture seule, Shiki, react-markdown (GFM, Mermaid). Interface en français.
Détail et raisons : `docs/spec.md` §6 ; mesures : `spikes/*/RESULTAT.md`.

Source de vérité des conversations : `~/.claude/projects/` (les mêmes fichiers que le CLI).
Authentification : celle de Claude Code. Chez Noah, `CLAUDE_CODE_OAUTH_TOKEN` (fourni aux apps du Dock par le
LaunchAgent `com.ndaen.claude-oauth-env`) ; chez les autres, `claude auth login`. **Jamais de login dans l'app**
(règles d'Anthropic) : `src/main/claudeCli.ts` trouve le CLI et lit `claude auth status`, la bannière guide.

## Commandes

| But | Commande |
|---|---|
| Dev (rechargement à chaud) | `npm run dev` |
| Build | `npm run build` (sortie dans `out/`) |
| App Mac | `npm run package` → `dist/mac-arm64/Wally.app` |
| Tests unitaires | `npm test` (Vitest) |
| Test de bout en bout | `npm run test:e2e` (Playwright `_electron`, captures dans `.claude/screenshots/playwright/`) |
| Bac à sable de la visionneuse | `npm run sandbox` puis `http://127.0.0.1:5180/viewer-sandbox.html?s=md` (Vite seul, sans Electron) |
| Bac à sable de la barre de prompt | `npm run sandbox` puis `http://127.0.0.1:5180/composer-sandbox.html?s=perm-bash` |
| e2e réel (vrai Claude, haiku, quota) | `npm run build && WALLY_E2E_REAL=1 spikes/clean-env.sh npx playwright test tests/e2e/runner.spec.ts` (sous-agents : `tests/e2e/agents.real.spec.ts`) |
| e2e réel sans jeton (login classique, 1 tour haiku) | `npm run build && WALLY_E2E_REAL=1 npx playwright test tests/e2e/login.real.spec.ts` (sans `clean-env.sh`) |
| Lint / format | `npm run lint` / `npm run format` (Biome ; les `.md` sont exclus) |
| Typecheck | `npm run typecheck` (TypeScript 7) |
| Publier une version | pousser `main`, approuver l'environnement `release`, puis `scripts/publish-draft.sh <v>` ; secours : `npm run release` (`-- --dry-run` : build + zip sans rien publier) ; voir « Mises à jour » |

**Avant toute commande Node : `export PATH=/opt/homebrew/bin:$PATH`.** Le `node` de
`/usr/local/bin` est x86_64 et casse TypeScript 7 (binaire natif). Electron 45 télécharge
son binaire au premier usage : `npx install-electron` après un `npm install` neuf.

**Tester un paquet** : packagée, Wally quitte (code 1) si la ligne de commande contient (préfixe `--` ou `-`, Chromium accepte les deux) `--remote-debugging-port`, `--remote-debugging-pipe`, `--user-data-dir`, `--inspect*` ou `--js-flags` (sinon un tel argument donnerait l'exécution de code, donc le jeton). Pas de variable de contournement (elle annulerait la garde) : on vérifie un paquet à la main (lancement normal, `Wally.app` ouvert), les tests automatisés (`npm run test:e2e`) tournent sur l'Electron non packagé, où ces arguments restent permis.

## Mises à jour (GitHub Releases)

Updater maison (`src/main/updater.ts`), pas `electron-updater` : l'app est signée ad hoc, Squirrel.Mac
exige un Developer ID. Flux : `npm run release` (arbre propre, version de `package.json` non taguée) construit,
zippe `Wally-<v>-arm64.zip` et crée la release `v<v>` sur `ndaen/wally` → Wally vérifie au lancement (+30 s)
puis toutes les 6 h (seulement packagée, ou avec `WALLY_UPDATE_URL`) → bannière / ⌘K / Réglages →
téléchargement par `fetch` (pas de quarantaine) dans `userData/updates/`, contrôle de l'`Info.plist`, puis
script détaché qui attend la sortie de Wally, remplace `/Applications/Wally.app` et la rouvre. Une
confirmation est demandée si un run Claude est actif. Avant de signer, `scripts/publish-draft.sh` affiche les commits et les fichiers de construction modifiés depuis le dernier tag, puis exige un `oui` interactif. Pour publier : bumper `version` dans `package.json`, commiter, pousser `main` : le workflow `.github/workflows/release.yml` (tests en `contents: read`, puis job `release` sous l'environnement GitHub `release` à relecteur requis, `main` seulement, actions épinglées par SHA, macos-15, Node 26.10.0) lance `npm run release -- --ci` : build + zip + release **en brouillon, non signée** (pas de `.sig`, pas de tag, invisible de l'updater). Le job atteste la provenance du zip (`actions/attest-build-provenance`). Noah la signe et la publie en local : `scripts/publish-draft.sh <version>` : brouillon seul, commit cible ancêtre de `HEAD`, `gh attestation verify` (workflow `release.yml`, `refs/heads/main`, commit cible) **avant toute extraction** (échec = rien n'est signé), version de l'`Info.plist`, signature, contrôle de `PUBLIC_KEY`, `.sig`, empreinte du zip distant inchangée, puis publication. `npm run release` en local (signe et publie d'un coup) reste le secours.
`WALLY_UPDATE_URL` (faux serveur des e2e) ne vaut qu'hors paquet et en loopback http ; packagée, elle est ignorée, tout comme `WALLY_USER_DATA` et `ELECTRON_RENDERER_URL`.
**Signature (ed25519, détachée)** : chaque release contient `Wally-<v>-arm64.zip` et `Wally-<v>-arm64.zip.sig`. L'updater
télécharge le `.sig` (même contrôle d'origine que le zip, plafond 1 Ko) puis vérifie le zip avec `crypto.verify` et la clé
publique `PUBLIC_KEY` (`src/main/updater.ts`) **avant** `ditto` : `.sig` absent, illisible ou invalide = mise à jour refusée.
La clé privée vit seulement dans `~/.config/wally/release-ed25519.pem` (droits 600, jamais dans le dépôt ni sur GitHub ;
`*.pem` est gitignoré). Création : `node scripts/gen-release-key.mjs` (refuse d'écraser, n'affiche que la clé publique à coller
dans `PUBLIC_KEY`). `npm run release` (script `scripts/release.sh`) signe avec `scripts/sign-release.mjs`, revérifie avec
`PUBLIC_KEY` puis publie zip + `.sig` ; changer de clé = publier une version signée par l'ancienne qui embarque la nouvelle
`PUBLIC_KEY`, sinon les installations existantes refusent tout. **La clé ne va jamais sur GitHub** : le workflow ne peut donc pas signer, il ne produit qu'un brouillon (`release.sh --ci`, refusé hors GitHub Actions et hors `refs/heads/main` : garde-fou contre les erreurs, pas une barrière ; la barrière est l'attestation vérifiée avant signature). Sans `.sig`, aucune installation ne le prend.

## Installateur `npx wally-app` (dossier `installer/`)

Paquet npm sans dépendance ni `postinstall` : il prend la dernière release GitHub, vérifie la signature ed25519
**avant** extraction, puis échange `/Applications/Wally.app`. Il suit les règles de `src/main/updater.ts` ; `PUBLIC_KEY`,
`BUNDLE_ID` et les adresses y sont recopiées, et `installer/install.test.mjs` vérifie qu'elles sont identiques.
**Rien à republier sur npm quand Wally change de version** : seulement si `installer/` change (monter
`installer/package.json`, puis `npm publish` depuis `installer/`, par Noah) ou si la clé change. L'essayer : appeler
`install({ target })` vers un dossier temporaire, jamais sur `/Applications/Wally.app`.

**Numérotation** : la v1 est livrée ; chaque ajout de la phase « v2 » incrémente `1.x.y` (nouvelle fonction → `1.(x+1).0`, correctif → `1.x.(y+1)`). On passe à `2.0.0` seulement quand toutes les tâches de la v2 sont faites.

## Fichiers de suivi

- `docs/spec.md` — la spec v1 validée par Noah (30 nov. 2026).
- `docs/TODO.md` — le plan de travail en cours, items cochables, section Review en fin de tâche. Les plans terminés sont dans `docs/archive/TODO-termine.md`.
- `docs/LESSONS.md` — les leçons tirées des corrections. À relire en début de session.
- `docs/cloudcli-inventaire.md` — l'inventaire de CloudCLI, d'où viennent les numéros de fonctions de la spec.
- `docs/maquette.png` — la maquette de Noah.

## Agents BMAD

BMAD v7 est installé (modules `method` + `creative`). Les agents sont des skills Claude
Code : `bmad-agent-analyst`, `bmad-agent-pm`, `bmad-agent-po`, `bmad-agent-architect`,
`bmad-agent-ux-designer`, `bmad-agent-dev`, plus `bmad-build`, `bmad-code-review`,
`bmad-review`, `bmad-retrospective`, `bmad-brainstorming`… En cas de doute : `bmad`.
Le `bmad setup` (4 questions de config) n'a pas encore été fait.

Les skills BMAD sont gitignorés ; `skills-lock.json` est versionné et permet de les
réinstaller avec `npx bmad-method install -m method,creative -t claude-code -y`.
