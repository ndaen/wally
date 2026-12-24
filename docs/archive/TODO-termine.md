# TODO — plans terminés (archive)

Déplacé de `docs/TODO.md` le 16 déc. 2026. Rien n'est réécrit : texte d'origine, références de
lignes de l'ancien fichier caduques.

---

## Plan terminé — Installable par des amis (`npx wally-app`), 1.9.0 (clos le 24 déc. 2026)

**Contexte**

Noah veut faire tester Wally à quelques amis, gratuitement (pas de compte Apple Developer), avec une commande qui installe l'app sans blocage au premier lancement. Aujourd'hui il faut compiler depuis les sources, et l'app suppose par endroits la configuration de Noah (jeton OAuth, CLI à un chemin connu, pastille « N »).

**Résultat attendu** : un ami sur Mac Apple Silicon, avec Node et Claude Code connecté à son compte (Pro, Max…), tape `npx wally-app`, l'app s'ouvre et il discute avec Claude. S'il manque quelque chose, Wally lui dit quoi faire.

**Décisions de Noah (24 déc. 2026)**
- Test entre amis, pas de grand public : l'interface **reste en français**, traduction plus tard.
- Paquet npm **`wally-app`** (libre le 24 déc.) ; l'app garde le nom `Wally`.
- Bedrock, Vertex, Foundry : **écartés** (Wally ne transmet pas leurs variables, le README le dit).
- Pas de message à Anthropic.
- Pas d'écran de connexion dans Wally : la connexion passe par Claude Code. Wally détecte et guide, sans jamais lire ni stocker d'identifiant.

**Déjà vérifié** : avec un environnement minimal comme celui du Dock et sans jeton, `claude auth status` répond connecté (`claude.ai`) en 0,15 s. Avec une configuration vierge, il répond `loggedIn: false` et sort en code 1. Reste à prouver : un vrai échange dans Wally sans jeton.

#### Tâches (dans l'ordre, un commit chacune)

Pour chacune : vérification, review `epcc-reviewer`, commit. Enchaînées sans arrêt, sauf vraie décision ou blocage.

#### - [x] 1. Prouver que Wally marche sans jeton
- Nouveau `tests/e2e/login.real.spec.ts` (seulement avec `WALLY_E2E_REAL=1`, haiku, un message court) : Electron non packagé, PATH minimal du Dock, **sans** `CLAUDE_CODE_OAUTH_TOKEN`, connexion classique de Noah, dossier jetable. La session de test est supprimée ensuite ; rien d'autre n'est touché dans `~/.claude`.
- Second cas, configuration vierge : relever le texte et le code d'erreur exacts, pour la tâche 2.
- Modèles : `tests/e2e/runner.spec.ts`, `tests/e2e/isolated.ts`.
- **Si l'échange échoue** : diagnostic d'abord, la suite en dépend.

#### - [x] 2. Trouver Claude Code et connaître l'état de la connexion
- `src/main/diagnostic.ts` :
  - le chemin du CLI devient relisible (aujourd'hui une constante calculée au démarrage) ;
  - si aucun chemin connu n'existe, le demander au shell de l'utilisateur (`command -v claude`, délai de 5 s, `userShell` de `src/main/shell.ts`, `childEnv()`) : couvre nvm, Volta, etc. Le résultat doit être un chemin absolu existant ;
  - lire `claude auth status` avec `runnerEnv`, depuis le dossier personnel, délai de 10 s, JSON lu même en code 1.
- `src/shared/ipc.ts` : `Diagnostic.auth: 'connected' | 'disconnected' | 'unknown'`. Ni email ni organisation ne quittent le processus principal. `unknown` (vieux CLI, délai dépassé) n'affiche aucune alerte.
- `src/main/index.ts`, `sessions/service.ts`, `runner/service.ts`, `files/service.ts` : lire le chemin courant, pour qu'une installation faite pendant que Wally tourne soit prise en compte.
- `src/main/runner/run.ts` : le message `authentication_failed` et « Not logged in » deviennent « Claude Code n'est pas connecté : lance `claude auth login` dans un terminal ».
- Tests unitaires : états connecté, déconnecté, JSON illisible, délai, CLI trouvé par le shell, sortie de shell polluée.

#### - [x] 3. Guider au premier lancement
- Nouveau `src/renderer/src/components/ClaudeSetupBanner.tsx`, sous la barre de titre comme `UpdateBanner.tsx`. **Non bloquant** : les sessions restent lisibles.
  - CLI introuvable : commande d'installation officielle (relue dans la doc au moment de l'écrire), « Copier », lien vers la doc.
  - Non connecté : `claude auth login`, « Copier ».
  - Dans les deux cas : « Vérifier à nouveau » ; revérification au retour dans la fenêtre tant que ce n'est pas réglé.
- Un seul état partagé (`state/diagnostic.ts`) pour la bannière, le voyant de `SessionsSidebar.tsx` (« Claude prêt » / « Non connecté » / « CLI introuvable ») et `SettingsDialog.tsx`.
- Pastille « N » de `chat/items.tsx` : icône utilisateur neutre.
- e2e avec un faux CLI (`WALLY_CLAUDE_CLI`) : absent, déconnecté puis connecté après « Vérifier à nouveau ». Captures relues. Adapter les e2e existants si la bannière les gêne.

#### - [x] 4. L'installateur `npx wally-app`
- Nouveau dossier `installer/` : `package.json` (`wally-app`, `bin`, `files`, `engines: node >=20`, **aucune dépendance, aucun `postinstall`**), `cli.mjs`, `install.mjs`, `README.md`.
- Déroulé :
  1. Vérifier macOS 13 ou plus et Apple Silicon (y compris un Node x86 sous Rosetta).
  2. Lire la dernière release GitHub de `ndaen/wally`. Même version ou plus récente déjà installée : l'ouvrir et s'arrêter. Wally ouverte dans une version plus ancienne : demander de la quitter.
  3. Télécharger zip et `.sig` (HTTPS, hôtes GitHub seulement, plafonds de taille, progression).
  4. **Vérifier la signature ed25519 avant toute extraction**, puis l'identifiant et la version de l'app.
  5. Copier à côté puis échanger dans `/Applications`, avec retour arrière en cas d'échec ; ouvrir Wally.
- Mêmes règles que `src/main/updater.ts` et l'échange de `scripts/install-app.sh`. Un test impose que `PUBLIC_KEY` et `BUNDLE_ID` soient identiques des deux côtés.
- Pas de `sudo` : `/Applications` non inscriptible donne un message clair. Le script ne contourne aucune protection de macOS : un téléchargement par Node ne pose simplement pas la quarantaine des navigateurs.
- L'installateur prend toujours la dernière release : rien à republier sur npm à chaque version de Wally.
- Tests : signature fausse ou absente, mauvais hôte, mauvaise version, échec d'échange, mauvais Mac. Puis essai réel avec la release 1.8.0 **vers un dossier temporaire, jamais `/Applications/Wally.app`**, `codesign --verify`, absence de quarantaine, et `npm pack` pour contrôler le contenu.

#### - [x] 5. Documentation et version 1.9.0
- `README.md` : installation par `npx wally-app` en premier, compilation ensuite ; prérequis (Mac Apple Silicon, macOS 13+, Node 20+, Claude Code connecté) ; connexions prises en charge ; clé API définie seulement dans le terminal non vue depuis le Dock ; Bedrock/Vertex/Foundry non pris en charge ; désinstallation ; « projet indépendant, non affilié à Anthropic ». Corriger `WALLY_CLAUDE_CLI`, ignorée dans l'app installée.
- `CLAUDE.md` (installateur et sa publication), `docs/TODO.md` (plan, puis archive), `docs/LESSONS.md` si besoin.
- `package.json` et lockfile en 1.9.0.

#### - [x] 6. Publication (avec Noah)
Je m'arrête ici : ces actions sont publiques ou demandent ses comptes.
1. Noah donne son accord pour pousser `main` (avec `99d6d07`, encore local).
2. Il approuve l'environnement `release` sur GitHub, puis lance `scripts/publish-draft.sh 1.9.0`.
3. Il crée un compte npm si besoin, puis `npm login` et `npm publish` depuis `installer/`.
4. Je vérifie `npx wally-app` depuis npm, puis je lui donne un message prêt à envoyer aux amis.

#### Notes de réalisation (24 déc. 2026)
- Prouvé : un tour de haiku dans Wally sans jeton, connexion classique et PATH du Dock (`login.real.spec.ts`).
- Prouvé : l'installateur, depuis le paquet `npm pack`, installe la 1.8.0 publiée dans un dossier temporaire en 16 s ; `codesign --verify` passe, aucune quarantaine.
- **Pas encore prouvé** : l'ouverture sur un autre Mac. `spctl` répond « rejected » (signature ad hoc) ; c'est attendu et sans effet sans quarantaine sur le Mac de Noah, mais seul l'essai d'un ami le confirmera.
- Ajouté à la review : le CLI est recherché avant chaque démarrage de session ; message distinct quand la connexion vient d'un jeton.

#### Vérification d'ensemble

`export PATH=/opt/homebrew/bin:$PATH`, puis `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:e2e`, le test réel de la tâche 1 et `npm run release -- --dry-run`.

**À tester à la main (Noah)**
- Mise à jour 1.8.0 → 1.9.0 depuis Wally, puis une conversation normale.
- Un nouveau compte macOS sur son Mac : bannière, connexion, premier message. `/Applications` étant partagé entre comptes, cela ne teste pas l'installation elle-même.
- **Un ami avec un autre Mac** : `npx wally-app` de bout en bout. C'est la seule vraie preuve que macOS ne bloque pas l'app ailleurs ; à faire avec une personne avant d'envoyer aux autres.

#### Limites connues

- `npx` demande Node : un ami qui a installé Claude Code sans Node devra l'installer.
- Un Mac d'entreprise peut refuser une app sans signature Apple.
- Les règles d'Anthropic sur les abonnements dans les outils tiers restent une zone grise.

#### Hors périmètre

Traduction anglaise, Mac Intel, Linux, Windows, signature Apple, fournisseurs cloud, accès téléphone (94).

**Review** : release v1.9.0 et paquet npm `wally-app@1.0.0` publiés par Noah. Le paquet téléchargé depuis npm est identique au dépôt et installe la 1.9.0 (dossier temporaire, signature vérifiée, aucune quarantaine). À la première publication, npm affiche quelques minutes une version provisoire `0.0.0-stage` : attendre. Reste ouvert : l'essai sur un autre Mac.

---

## Plan terminé — Forks (14), 1.8.0 (clos le 22 déc. 2026)

#### Détail 1.8.0 — Forks (14) (plan validé par Noah, 22 déc. 2026)

La 1.7.0 sait brancher une conversation, mais seulement en modifiant un message passé. Il manque deux choses : repartir d'une **réponse** de Claude avec un nouveau message, et voir quelles sessions descendent de quelle autre (aujourd'hui, une branche apparaît à plat, souvent avec le même titre que sa source).

**Objectif** : « Repartir d'ici » sous une réponse ouvre, à l'envoi, une nouvelle session gardée jusqu'à cette réponse incluse ; les forks créés par Wally sont indentés sous leur session d'origine.

**Décisions de Noah (22 déc. 2026)** : exploration ciblée ; bouton sous une réponse et session créée seulement à l'envoi ; forks indentés, avec repli, groupe classé par activité la plus récente ; filiation notée par Wally (« Repartir d'ici » et « Modifier »), donc pas les branches de la 1.7 ni les forks du terminal.

**Choix validés avec le plan** :
- **Titre d'un fork** : le début de son premier nouveau message (60 caractères environ), sinon toutes les lignes d'un arbre porteraient le même titre. Un renommage manuel reste possible.
- **Recherche** : résultats à plat, comme aujourd'hui. L'arbre ne vaut que hors recherche.
- **Session tenue par le terminal** : pas de bouton, comme pour « Modifier ».

**Contexte technique**

- **Mécanisme** : `resume` + `forkSession: true` + `resumeSessionAt` (+ `resumeDropsTurn`), mesuré dans `spikes/edit/RESULTAT.md`. Garder jusqu'à la réponse R revient à couper avant l'élément qui la suit :
  - R suivie d'un `prompt` : exactement la coupe de « Modifier » ;
  - R suivie d'une `command` (`/x`, `!x`) : `parentUuid` de cette entrée, sans doute sans `resumeDropsTurn` (à mesurer) ;
  - R est la dernière réponse : fork complet, sans `resumeSessionAt` (à mesurer avec ce CLI).
- **Côté main** : `runner/branch.ts` (`findBranchPoint`), `runner/service.ts` (`branchAndSend`, `startRun`, `carryOver`), `runner/run.ts` (`config.fork`), `runner/args.ts` (`branchRequestArg`), `sessions/service.ts` (`branchPoint`, `listSessions`, `refreshSession`), `trust.ts` (modèle d'un store JSON atomique).
- **Côté fenêtre** : bus `composer/lib/editRequest.ts`, mode édition de `ComposerBar.tsx` (`Editing`, `parkedEdits`, bandeau), `SessionPrompt.tsx` (`branch`, `ensureTrust`), `followBranch` (`App.tsx`), `TurnItem` (`chat/items.tsx`), `SessionsSidebar.tsx`, `state/sessions.ts`, `state/pins.ts`, `state/prefs.ts`.
- **Pièges** : le CLI ré-ajoute son `custom-title` en fin de fichier et peut écraser un renommage fait pendant un run (spike H7) ; `/clear` change l'id de session ; aucun `forkedFrom` dans le JSONL.
- **Commandes** : `export PATH=/opt/homebrew/bin:$PATH`, puis `npm run typecheck`, `./node_modules/.bin/biome check .`, `rtk proxy npx vitest run`, `npm run build && npm run test:e2e`.

**Tâches (une par session, un commit chacune)**

- [x] **F1. Spike** : `spikes/fork/fork.mjs` + `RESULTAT.md`, en repartant de `spikes/edit/lib.mjs` (haiku, `clean-env.sh`, `CLAUDE_CONFIG_DIR` jetable).
  - Mesurer : (a) fork complet depuis la dernière réponse ; (b) coupe avant une commande slash qui lance un tour, avant une commande locale, avant un `!cmd`, avec et sans `resumeDropsTurn` ; (c) coupe après un tour interrompu ; (d) titre : `renameSession` pendant le run du fork survit-il à la fin du tour, puis à une reprise ? cas d'une source déjà renommée ; (e) réponse avec sous-agents : que montre `getConversation` dans le fork ?
  - Livre : les options à passer par cas, le moment sûr pour titrer. Preuve : source au même hash dans tous les cas.
  - **Résultat (22 déc.)** : tous les cas marchent, `spikes/fork/RESULTAT.md`. Trois écarts pour F2 :
    1. **ne jamais passer `resumeDropsTurn`** (il refuse dès que plus d'un tour est jeté) ; cela corrige aussi « Modifier » sur un message qui n'est pas le dernier (bug de la 1.7 ; décision de Noah : corrigé dans la 1.8.0, pas de 1.7.2) ;
    2. **titre par l'option `title` de `query()`** au lancement, pas de `renameSession` ni de moment à attendre ;
    3. le détail des sous-agents ne suit pas le fork (l'appel et son résultat, si).
  - Arrêt : si (a) échoue, re-planifier avec Noah. Si le titre ne tient pas, le garder dans `forks.json` et l'afficher tant que la session n'est pas renommée. Si une coupe (b) échoue, pas de bouton dans ce cas.

- [x] **F2. Main : brancher après une réponse, noter la filiation**.
  - `shared/runner.ts`, `args.ts` : `BranchRequest.atUuid` accepte `null` (« garder toute la session ») ; validation stricte du reste.
  - `branch.ts`, `run.ts` : point de coupe facultatif (`resumeAt` seul), `resumeDropsTurn` et la détection de son refus retirés, option `title` ; commandes acceptées (`/x`, `!x`), en remontant au-dessus de l'avertissement `<local-command-caveat>` (lui seul) ; le refus `compacted` reste, même si le CLI ne l'impose plus ; test de « Modifier » avec plusieurs tours après le message ; messages de refus qui conviennent aux deux gestes.
  - Nouveau `src/main/sessions/forks.ts` : `ForkStore` (`<userData>/forks.json`, fork → source), lecture tolérante, ids validés, écriture atomique et chaînée comme `TrustStore`.
  - `SessionSummary.forkOf?: string`, posé par `SessionService` à la liste et à la relecture d'une session ; tout changement de lien repousse les sessions concernées.
  - `branchAndSend` passe le titre au lancement et note le lien dès que l'id du fork est connu. Un échec du lien est journalisé et ne fait pas échouer l'envoi. Vérifier en réel `/clear` dans un fork titré.
  - `/clear` (`carryOver`) : la nouvelle session reprend la place de l'ancienne dans l'arbre, comme fork et comme source.
  - Vérif : tests unitaires (`branch`, `fork`, `clear`, `args`, `forks`, `sessions/service`), dont fichier corrompu et échec d'écriture ; typecheck, lint.
  - **Résultat (22 déc.)** : fait ; `/clear` dans un fork titré puis renommé vérifié en réel (`fork.real.test.ts`). Lien gardé en mémoire si l'écriture échoue (la suivante rattrape).
    - Pour F3 : recalculer la coupe **à l'envoi** (la source a pu avancer depuis le clic, `null` garderait trop).
    - Pour F4 : la fenêtre ne connaît pas l'ancêtre d'une session intermédiaire supprimée.

- [x] **F3. Fenêtre : « Repartir d'ici »**.
  - Bouton à côté de « Copier » dans `TurnItem`, jamais dans un sous-agent. Une fonction pure calcule la coupe depuis les éléments du fil, en ignorant les `notice` : fin du fil → `null`, `prompt` ou `command` → son id, message `queued` ou autre `turn` → pas de bouton. La passer par une valeur stable pour ne pas redessiner toutes les lignes.
  - `editRequest.ts` et `ComposerBar` : le mode porte `kind: 'edit' | 'fork'`. En fork, le brouillon en cours reste dans la saisie (rien à préremplir) et n'est pas rendu après l'envoi ; Échap quitte le mode sans perdre le texte tapé. Bandeau : « Nouvelle branche à partir de cette réponse », avec l'avis sur les fichiers non annulés.
  - Réutiliser tels quels `ensureTrust`, `followBranch`, la mise de côté au changement de session et la restitution après un refus.
  - Vérif : tests de la fonction de coupe, bac à sable (`?s=fork`), nouveau `tests/e2e/fork.spec.ts` sur le modèle de `edit.spec.ts` (dernière réponse, réponse au milieu, refus, Échap, changement de session), et `edit.spec.ts` toujours vert.

- [x] **F4. Fenêtre : forks en arbre dans la liste**.
  - Nouveau `state/forks.ts`, pur : construit les lignes (profondeur, nombre de descendants) à partir des sessions visibles et de `forkOf`. Source archivée, masquée ou supprimée → rattachement à l'ancêtre visible le plus proche, sinon racine. Cycle → racine, sans boucle. Groupes et frères classés par activité.
  - Épingles : une session épinglée emmène ses forks dans « Épinglées » ; un fork épinglé seul y va seul, avec ses descendants.
  - `SessionsSidebar` : retrait plafonné à 3 niveaux, chevron accessible (`aria-expanded`) avec le nombre de forks, repli mémorisé dans `prefs.ts`. Un groupe replié signale un fork qui attend une réponse.
  - Ouvrir ou renommer une session cachée (⌘K, notification, nouvelle branche) déplie ses ancêtres. La palette ⌘K reste à plat.
  - Vérif : tests unitaires de l'arbre, e2e avec un `forks.json` préparé (retrait, repli conservé après relance, recherche à plat, source archivée), capture dans `.claude/screenshots/playwright/`.

- [x] **V. Version 1.8.0** : e2e réel, inventaire (14 coché), README, leçons, `package.json` + lock → `1.8.0`, commit. Noah pousse, puis `scripts/publish-draft.sh 1.8.0`.

**Vérification d'ensemble**

1. Typecheck, lint, tests unitaires et e2e complets.
2. `tests/e2e/fork.real.spec.ts` (haiku, sur le modèle de `edit.real.spec.ts`) : trois tours ; repartir de la 1ʳᵉ réponse, puis de la dernière. Attendu : nouvelle session avec le bon historique, titre du nouveau message conservé après la fin du tour, retrait sous la source, JSONL de la source identique à l'octet près.
3. Relancer l'app : l'arbre et les replis sont conservés.

**Hors périmètre**

Restaurer les fichiers, déduire les anciennes branches et les forks du terminal, fork depuis le menu de la liste, comparaison de branches.

**Review** : livré, à publier par Noah. Spike (F1), coupe et filiation côté main (F2), « Repartir d'ici » (F3), arbre dans la liste (F4), version (V). Corrige aussi « Modifier » sur un message suivi de plusieurs tours (bug de la 1.7). Écarts au plan : la coupe se calcule à l'envoi et non au clic ; le repli est une ligne « N branches » sous la source ; ouvrir une branche épinglée déplie aussi sa source. Ouvert : le détail des sous-agents ne suit pas une branche ; une source supprimée du disque coupe la chaîne (la branche devient une racine) ; un texte refusé après un changement de session revient sans ses images ; une branche ouverte avec une image seule garde le titre de la source.

## Plan terminé — Éditer et renvoyer un message (42), 1.7.0 (clos le 22 déc. 2026)

#### Détail 1.7.0 — Éditer et renvoyer un message (42) (plan validé par Noah, 17 déc. 2026)

**Objectif** :
Depuis un message utilisateur passé, « Modifier » ouvre son texte dans la barre de prompt ; l'envoi crée une **nouvelle session** (fork) coupée juste avant ce message, avec le texte édité. La session d'origine reste intacte. Pose le mécanisme de branchement réutilisé par la 1.8.0 (forks, 14).

**Contexte (exploration)** :
- Runner : `src/main/runner/run.ts:260` (options resume/sessionId), `service.ts:129` `sendPrompt`, `:186-238` `startRun` (verrous terminal/other), `aside.ts:72` recette `persistSession:false`, `service.ts:241` changement d'id de session (`/clear`, réutilisable pour basculer sur le fork).
- SDK : `forkSession(sessionId,{upToMessageId})` (copie le JSONL, nouveaux uuid, coupe inclusivement), option `resumeSessionAt`, `forkSession:true`, `rewindFiles` (exige `enableFileCheckpointing`, absent aujourd'hui). Aucun spike ne les a testés.
- Renderer : `TranscriptItem` kind `prompt`, `id` = uuid JSONL (`src/shared/model.ts`) ; `chat/items.tsx:53-79` `PromptItem` (bouton dans `<Meta who="Toi">`, exclure `nested`) ; `ComposerBar.tsx` (`send`, `lockedReason`, `replaceText`).
- Inconnu à lever : uuid à viser pour couper « avant » le prompt (un `turn` agrège plusieurs entrées JSONL) ; images du prompt d'origine ; refus `resumeDropsTurn`.
- Décision : fichiers non restaurés (pas de checkpointing) ; l'avis « les fichiers ne sont pas annulés » est affiché.

**Tâches (une par session, un commit chacune)** :
- [x] **S1. Spike branchement** : `spikes/edit/` + `RESULTAT.md`, en réel (haiku, `clean-env.sh`, `CLAUDE_CONFIG_DIR` jetable). Tester : (a) `forkSession(upToMessageId=uuid du prompt)` puis retrait du dernier tour ; (b) `resume` + `forkSession:true` + `resumeSessionAt` (uuid de la dernière entrée précédente, y compris `tool_result`) ; (c) option « drops turn » (nom exact dans `sdk.d.ts` ~l.2287) ; (d) premier prompt de la session ; (e) session avec compaction. Livre : le mécanisme retenu et l'uuid à calculer. Si impossible proprement : stop, re-planifier avec Noah.
  - **Fait** (`spikes/edit/RESULTAT.md`) : `resume`+`forkSession:true`+`resumeSessionAt:<parentUuid du prompt>`+`resumeDropsTurn:<uuid du prompt>`. Pour S2 : refus = `result` `is_error` (`errors[0]` préfixé `Resume rejected by --resume-drops-turn:`) puis exception (`includes`, pas `startsWith`) ; `parentUuid` null (premier prompt) = fork impossible, à trancher avec Noah en S3 ; prompt antérieur à une compaction refusé (griser « Modifier ») ; prompts stockés en tableau de blocs ; vérifier la forme des messages steer ; en S3 garder le texte édité après un refus.
- [x] **S2. Main/IPC** : `src/main/runner/branch.ts` (+ test avec double fidèle) selon S1 ; `service.branchAndSend({sessionId, atUuid, text, attachments})` ; types dans `src/shared/runner.ts`, IPC (`ipc.ts`, `preload`, `main/index.ts`) ; refus si run source occupé ; pas de verrou terminal sur la source (lue seulement) ; bascule sur le nouvel id (mécanisme de `service.ts:241`). Vérif : `npm test`, typecheck, lint.
- [x] **S3. UI** : bouton « Modifier » dans `PromptItem` (pas pour `nested`, pas sur session verrouillée) ; mode édition dans `ComposerBar` (préremplit texte + pièces jointes, bandeau « Édition du message… — nouvelle branche », Échap annule) ; avis sur les fichiers non restaurés ; données dans `chat/sample.ts`. Vérif : bac à sable `composer-sandbox`, e2e Playwright `_electron`, e2e réel court (`WALLY_E2E_REAL=1`).
  - **Fait S2** (`branch.ts`, `fork.test.ts`) : `branchAndSend` rend `Promise<string>` (id du fork) ; tout refus = rejet (message non modifiable, CLI qui refuse, source occupée) ; aucun état émis avant l'init du fork, `replaces` réservé à `/clear`. **Pour S3** : basculer l'onglet sur l'id rendu (brouillon + `setActiveId`, comme `followClear`), garder le texte dans la barre en cas de rejet, désactiver « Modifier » pendant l'appel (double clic) ; premier prompt (`parentUuid` null) : à trancher avec Noah (« Modifier » absent ou session vierge) ; griser « Modifier » avant la dernière compaction. À vérifier en e2e réel : ordre `init`/refus en streaming, uuid du prompt conservé dans le JSONL du fork (sinon prompt en double), titre du fork dans la liste.
  - **Fait S3** : bus `composer/lib/editRequest.ts` (bouton du chat → barre montée) ; `ensureTrust` dans `SessionPrompt`, commun à l'envoi et à la branche ; changement de session pendant l'appel : pas de bascule, un texte refusé va dans le brouillon. « Modifier » absent sur le premier message et sur un message glissé dans un tour (`queued`). Écart : données d'exemple dans `composer/sandbox/main.tsx` (`?s=edit`), pas `chat/sample.ts`. e2e sans Claude : `edit.spec.ts` ; réel : `edit.real.spec.ts`. Session quittée en pleine édition : la barre range l'édition en mémoire (`parkedEdits`) et la reprend au retour. Pour la 1.8.0 : réutiliser `followBranch` et `ensureTrust`.
- [x] **V. Version 1.7.0** : cocher 42 dans `docs/cloudcli-inventaire.md`, README, bump `package.json` + lock → `1.7.0`, commit ; push par Noah, puis `scripts/publish-draft.sh 1.7.0`.

**Vérification d'ensemble** :
`npm run typecheck && npm run lint && npm test`, e2e `_electron`, e2e réel haiku : éditer un message au milieu d'une session, vérifier nouvelle session avec historique tronqué + texte édité, original inchangé (JSONL identique).

**Review** : livré en 1.7.0 (release `v1.7.0`, signée et publiée par Noah le 22 déc. 2026) : spike du branchement (S1), main/IPC (S2), « Modifier » et mode édition (S3), bump et README (V). Écarté : restauration des fichiers (pas de checkpointing, l'avis le dit), « Modifier » sur le premier message et sur un message glissé dans un tour. Ouvert : une édition non envoyée est perdue à la fermeture de Wally (gardée en mémoire seulement) ; un texte refusé après un changement de session revient sans ses images ; pas d'e2e sur un message avec image.

## Plan terminé — Export (51) + questions à côté (40), 1.6.0 (clos le 17 déc. 2026)

#### Détail 1.6.0 — Export (51) + questions à côté (40) (décisions de Noah, 8 déc. 2026)

**Contexte** : l'export Markdown existe déjà (`src/renderer/src/lib/exportMarkdown.ts`, `conversationMarkdown`/`exportFileName` ; `App.tsx` ~l.304 `exportConversation('save'|'copy')`, ⌘K `export-save`, IPC `saveText` dans `src/shared/ipc.ts` / `src/preload/index.ts` / `src/main/index.ts`). Questions à côté : le SDK n'expose qu'un message de progression `side_question` (`sdk.d.ts` ~l.5645, /btw ~l.6125) mais pas de méthode ; `forkSession()` (~l.909), `persistSession:false` (~l.1962), `resumeSessionAt` existent. Décisions : export = **HTML autonome + JSON** en plus du Markdown ; question à côté = **panneau latéral éphémère** (raccourci ou `/btw`), jamais écrite dans le fil ; **spike d'abord**.

- [x] **E1. Export HTML + JSON (51)** : `src/renderer/src/lib/exportHtml.ts` (page autonome, CSS en ligne, thème clair/sombre, mêmes blocs que le Markdown : texte, outils, thinking, sous-agents repliés ; échapper tout contenu) et `exportJson.ts` (items du modèle `src/shared/model.ts`, sans champs internes) ; `exportFileName` prend l'extension ; `saveText` propose le format (filtres de la boîte native) ; `App.tsx` + ⌘K : « Exporter en HTML… », « Exporter en JSON… » à côté du Markdown ; menu d'export existant (`onExportMenu`) étendu. Vérif : tests unitaires (échappement, titres, conversation vide, blocs d'outils), ouverture du HTML dans Playwright (capture dans `.claude/screenshots/playwright/`), `npm test` + typecheck + lint.
- [x] **Q1. Spike questions à côté** : `spikes/btw/` (+ `RESULTAT.md`) ; en réel avec haiku et un `CLAUDE_CONFIG_DIR` jetable (LESSONS) : (a) `forkSession` puis `query` du fork avec `persistSession:false` — le fork écrit-il un JSONL ? ; (b) la requête de contrôle `side_question` du CLI (/btw) via le flux du run vivant ; (c) comportement pendant un tour actif et coût. Livre : le mécanisme retenu, ses pièges (consigner dans `LESSONS.md`). Vérif : sessions d'origine intactes (JSONL inchangé), budget quota prévu avant.
- [x] **Q2. Questions à côté — main** : `src/main/runner/aside.ts` (+ test) selon Q1 ; canal IPC `askAside`/réponse d'un bloc (invoke), indicateur « en cours » via `control_request_progress` (`src/shared/ipc.ts`, `preload`, `main/index.ts`, types `src/shared/runner.ts`) ; refus propre si session tenue par le terminal ; annulation. Vérif : tests unitaires avec un double fidèle à la séquence réelle, test réel haiku (`runner.real.test.ts` ou fichier voisin), JSONL de la session non modifié.
- [x] **Q3. Questions à côté — UI** : `/btw <question>` et raccourci dans `ComposerBar.tsx` ; panneau latéral éphémère (attente puis markdown, fermer = annule, rien dans la conversation) dans `src/renderer/src/components/` ; état dans `src/renderer/src/state/`. Vérif : bac à sable `composer-sandbox`, e2e Playwright `_electron`, recette réelle courte.
- [x] **V. Version 1.6.0** : cocher 40 et 51 dans `docs/cloudcli-inventaire.md`, README, bump `package.json` → `1.6.0`, commit, (push de `main` par Noah → release automatique).

**Note Q3** : fait. `/btw <question>` (+ ⌥↵) dans `ComposerBar`, `state/aside.ts` (`useAside`, annule à la fermeture/au démontage), `components/AsidePanel.tsx` (panneau `fixed` à droite, liens de fichiers actifs), Échap dans la barre ferme le panneau avant d'arrêter Claude ; refusé dans un brouillon (avis) et sur une session verrouillée. Vérifié : e2e réel `tests/e2e/aside.real.spec.ts`, bac à sable, recette manuelle de Noah sur `Wally.app`. Non traité (suggestions de review) : panneau ancré dans la colonne du chat plutôt que `fixed` (recouvre Fichiers), question perdue si erreur (barre déjà vidée), pièces jointes ignorées sans avis, pas d'e2e déterministe de l'annulation, modèle de la session non transmis (`model?` dans `AsideRequest`). Piège : le singleton d'instance fait quitter `dist/…/Wally.app` en silence (code 0) si Wally est déjà ouvert.

**Note Q2** : fait (`aside.ts`, `service.askAside`/`cancelAside`, IPC `askAside`/`cancelAside`, types `AsideRequest`/`AsideAnswer` dans `shared/runner.ts`). Pas d'événement `control_request_progress` : l'invoke en attente est l'indicateur « en cours » (la réponse arrive d'un bloc ; annulée : `{ text: null }`). Pour Q3 : le CLI jetable prend le modèle par défaut des réglages, pas celui de la session (option : `model?` dans `AsideRequest`) ; non traité : test unitaire du chemin run vivant, question sur run au repos en réel, fermeture pour inactivité pendant la question (erreur « La session s'est arrêtée »).

**Note Q1** (`spikes/btw/RESULTAT.md`) : mécanisme = `Query.askSideQuestion(question, {signal})`, en parallèle d'un tour actif, rien dans la conversation, réponse d'un bloc (pas de flux de tokens ; `control_request_progress` = indicateur « en cours »). Sans run vivant : `Query` éphémère `resume` + `persistSession:false` + recette de la sonde (hooks/MCP coupés), puis `close()` : JSONL intact. Pas de `forkSession()`. Pas de `break` dans le `for await`. Reste non testé : permission en attente, deux questions simultanées. Le critère d'arrêt du plan ne se déclenche pas.

**Note E1** : le HTML affiche le texte de Claude brut (seuls les blocs ``` sont mis en forme, découpage maison). Piste : `renderToStaticMarkup(<Markdown remarkPlugins={[remarkGfm]}>)` (sans `rehype-raw`) pour gras/listes/tableaux. Le filtre de la boîte d'enregistrement suit l'extension du nom (`SAVE_FILTERS`, `src/main/index.ts`) ; pas de e2e dédié au HTML.

**Ordre et notes** : E1 et Q1 sont indépendantes ; chaque tâche = une session = un commit. Si Q1 montre que le fork jetable est impossible sans polluer `~/.claude/projects/`, s'arrêter et re-planifier Q2/Q3 avec Noah.

**Review** : livré en 1.6.0 (release `v1.6.0`, signée et publiée par Noah le 17 déc. 2026) : export HTML + JSON (E1), questions à côté `/btw` (Q1 spike, Q2 main/IPC, Q3 panneau), bump et README (V). Écarté / ouvert : voir les notes E1 et Q3 (panneau `fixed` qui recouvre Fichiers, question perdue si erreur, pièces jointes ignorées, modèle de la session non transmis, HTML sans mise en forme Markdown complète).

## Plan terminé — Durcissement sécurité (audit du 9 déc. 2026, clos le 14 déc.)

### Objectif
Fermer ou neutraliser les 9 pistes de l'audit et appliquer le durcissement associé, puis prouver le résultat par des tests et un second passage d'audit. Aucune faille n'a été confirmée (pas de sandbox pendant l'audit) : on valide ce qui peut l'être, puis on corrige par cause racine.

### Contexte
- Audit complet : `~/security-audit-skill/wally/run-1/` (`REPORT.md`, `NEEDS-VALIDATION.md`, `findings.json`, `coverage-ledger.json`). Les empreintes ci-dessous renvoient à `findings.json`. Run `incomplete` : phase 5 de l'audit non faite, aucune exécution de la cible.
- Avant toute commande Node : `export PATH=/opt/homebrew/bin:$PATH`. Vérif d'une tâche : `npm run typecheck && npm test && npm run lint` ; `npm run test:e2e` quand l'UI ou l'updater change. Pas de `npm run release`, pas de commande réseau.
- **Décisions de Noah (9 déc. 2026)** : (1) dialogue de confiance par dossier ; (2) image distante du chat = clic pour charger ; (3) updater : durcissement puis signature détachée ed25519 (clé privée hors GitHub).
- Une tâche = une session = un commit (`<type>: <description en anglais>`) ; review `epcc-reviewer` ; pas de push. Ordre = priorité.
- À réutiliser : `absolutePathArg` (`src/main/files/paths.ts`), `src/main/settings.ts` (écriture atomique) pour la mémoire de confiance, `ShowAllButton` (`src/renderer/src/chat/ui.tsx`), `filterEscalatingDefaultMode` (`src/main/runner/catalog.ts`), fakes de `fetch`/`run` de `updater.test.ts`.
- Hors plan (décision à reprendre si une XSS du renderer apparaît) : confinement général des chemins IPC, confirmation native de `!shell`, notarisation Developer ID.

### Tâches

**Phase A — défauts de code isolés**
- [x] **A1. `resumeCommand` : quoting shell** (`state/resume-command-shell-metachar-in-cwd`). `src/renderer/src/lib/format.ts` : quotes simples pour `cwd` et `sessionId` (`'` → `'\''`). Tests `format.test.ts` : `$(x)`, backtick, apostrophe, `$HOME`, espace. Vérif : tests + collage dans zsh d'un dossier jetable `x$(touch MARK)`. *Fait : `shellQuote` dans `format.ts`. Piste non traitée (relecteur) : `cwd` avec caractère de contrôle (ESC `\e[201~`) = injection au collage ; à rattacher à E2/F1. Quoting fiable en POSIX/zsh, pas en fish.*
- [x] **A2. Mentions `@`** (`wally:runner/prompt-mention-quote-and-newline-injection`). Rejeter `"`, `\n`, `\r` dans `src/main/runner/args.ts` (`attachmentArg`), `src/main/runner/prompt.ts` (`mention`), `src/renderer/src/composer/lib/triggers.ts` (`mentionFor`) ; message d'erreur clair. Tests `prompt.test.ts` + args.
  - Fait : rejet aussi d'un `@` précédé d'un blanc ou de `。、？！` (le CLI 2.1.333 relit ces `@` même dans `@"…"`). `mentionFor` → `null` + notice dans `ComposerBar`. Ouvert pour F1 : mode `!cmd` (`shell.ts` `shellMessages`, sortie envoyée comme message utilisateur : `@` relus par le CLI ?), formes `@[…](claude-ref:…)`, refus tardif à l'envoi (prompt perdu), doublon `mention`/`mentionFor` à fusionner.
- [x] **A3. Images distantes du chat : clic pour charger** (`renderer/chat-markdown-remote-image-auto-load-exfil`). `src/renderer/src/chat/markdown/Markdown.tsx` (`MarkdownImage` sans contexte) : texte alternatif + bouton, chargement au clic ; `wally-file:` et `data:` restent automatiques. Ne pas toucher à la CSP (l'aperçu de fichier a besoin de https). Test jsdom : aucune requête avant le clic. *Fait : `ChatImage` (consentement lié à l'URL, rien si `src` vide), test `Markdown.test.ts` en `renderToStaticMarkup` (pas de jsdom dans le dépôt). Écarts : `react-markdown` vide déjà les `src` `data:`/`wally-file:` avant `MarkdownImage` (jamais affichées dans le chat, avant comme après) ; aucun bac à sable n'affiche le Markdown du chat, le chargement au clic reste à voir une fois dans `npm run dev` ; `palette.spec.ts:136` instable (`ENOTEMPTY` au `rmSync`), à rattacher à E3.*

**Phase B — confiance de dossier**
- [x] **B1. Spike de validation** (jetable, `spikes/`, via `spikes/clean-env.sh`). Dossier jetable avec hook `SessionStart` notant seulement la présence de la variable du token : le CLI exécute-t-il hooks et MCP de projet en mode SDK sans confirmation, et voit-il le token ? Résultat dans `docs/LESSONS.md`. Décide si B3 retire le token ou seulement coupe hooks/MCP. *Fait (`spikes/b1-trust/probe.mjs`) : hooks et MCP de projet s'exécutent sans confirmation en mode SDK ; ils ne voient pas le token (retiré par le CLI). Pour B3 : couper hooks/MCP suffit (`settingSources: ['user']`, `strictMcpConfig`, `settings: { disableAllHooks: true }` : vérifié, plus rien ne s'exécute) ; ne pas retirer le token de `runnerEnv` (le CLI en a besoin) ; le token est à garder hors de `git`/`rg` (B4).*
- [x] **B2. Mémoire de confiance par dossier.** `src/main/trust.ts` (chemins en `realpath`, stockés dans `userData`, écriture atomique de `settings.ts`), canaux IPC (`src/shared/ipc.ts`, `src/main/index.ts`, `src/preload/index.ts`), dialogue React sous `src/renderer/src/components/`. Tests Vitest du module. *Fait : `TrustStore` (`trusted.json`, `realpath`, dossier exact, refuse un dossier absent), IPC `isFolderTrusted`/`setFolderTrusted`, `TrustDialog` branché dans `SessionPrompt` au 1er envoi (`!` compris ; annulation = prompt remis dans la barre via `restoreQueue`), option `trusted` de `isolatedEnv` pour les e2e qui envoient un prompt, `trust.spec.ts`. Pour B3 : réutiliser `TrustStore.isTrusted` pour `request.cwd` ; « Continuer sans confiance » n'a aucun effet tant que B3 n'est pas faite (ne pas publier entre B2 et B3) ; fermer un run au repos démarré sans confiance quand la confiance change ; `sendShell` démarre aussi un processus (hooks/MCP) ; relancer les specs réelles `runner.spec`, `shell.real`, `clear.real`, `agents.real` (non lancées en B2).*
- [x] **B3. Appliquer la confiance au runner** (`wally:runner/untrusted-folder-project-hooks-mcp-without-trust`). `src/main/runner/run.ts` (~l.255-257) : `settingSources: ['user']`, `disableAllHooks`, `strictMcpConfig` tant que le dossier n'est pas approuvé ; token retiré de `runnerEnv` (`prompt.ts`) si B1 le permet. Lier `request.cwd` à `chooseFolder` ou à une session connue ; valider le `cwd` lu dans un transcript (`src/main/sessions/list.ts` ~l.233). Tests `runner.test.ts`. *Fait : `settingSources(trusted)` (`catalog.ts`) partagé par `Run`, `probeInit` et `readDefaults` ; `isTrusted` du service (défaut : non approuvé), relance d'un run au repos quand la confiance change (`folderTrustChanged`), cache du catalogue par régime ; `canStartIn` (sélecteur ou session connue, NFC) pour les nouvelles sessions ; `cwd` de transcript validé dans `toSummary` et `readSessionHead`. Token laissé dans `runnerEnv` (B1). Constat : `apiKeyHelper` du projet s'exécute sous `disableAllHooks` (leçon). Hors confiance, hooks/MCP de l'utilisateur aussi coupés. Ouvert : test d'arguments de `resolveSettings`, `isPlainAbsolutePath` à rapprocher de `files/paths.ts` (refuser `..`), `canStartIn` relit toute la liste.*
- [x] **B4. Git conditionné et durci** (`files/git:hostile-repo-local-config-exec-without-hardening`). `src/main/files/git.ts` : `-c core.fsmonitor=false -c core.hooksPath=/dev/null` partout, token hors de `gitEnv`, `git status` seulement pour un dossier approuvé ; `childEnv()` commun (sans token) pour `git`, `ripgrep.ts`, `sessions/registry.ts`, `linky.ts`. Test `git.test.ts` avec dépôt temporaire `filter.x.clean` : pas de marqueur hors confiance. *Fait : `HARDENING_ARGS` + `GIT_NO_LAZY_FETCH=1` (la review a montré que `cat-file` d'un clone partiel lançait `core.sshCommand`), `git status` seulement pour un dossier approuvé (`FilesService.isTrusted`, `folderTrustChanged`), `src/main/childEnv.ts` (sans jeton) pour git, ripgrep, registre, linky. Tests dans `service.test.ts` (la condition de confiance vit dans le service). Constat : `status` lance `filter.*.clean` même avec fsmonitor coupé. Régression UX voulue : hors confiance, plus de changements Git ni de branche (piste : ligne « statut masqué » + bouton d'approbation, ou reprise de la confiance du CLI). Restes : `shell.ts` à aligner sur `childEnv`, `ditto`/`plutil` de l'updater héritent du jeton, confiance = dossier exact.*

**Phase C — carte de permission**
- [x] **C1. Fidélité de l'affichage** (`wally-permission-card-bash-command-hidden-by-scroll-clip`, `wally-permission-card-always-label-truncated`). `PermissionCard.tsx` : `CommandPreview` replié à ~8 lignes avec `ShowAllButton` et nombre de lignes ; tant que replié, focus sur Refuser et pas de raccourci `1` (`composer/hooks.ts`). `src/main/runner/requests.ts` : `alwaysLabel` couvre tous les types de `PermissionUpdate` (ou refuse « Toujours »), libellé complet sans `truncate`, titre Glob/Grep avec `pattern`, WebFetch avec chemin. Tests `requests.test.ts`. *Fait : `foldCommand` (8 lignes ou 500 caractères, compteur exact même si la coupe aux caractères cache des lignes) replie les commandes Bash longues ; une commande longue n'a jamais le focus sur Autoriser ni les touches 1 et 2, repliée ou non (plus strict que le plan, voulu). `alwaysLabel` refuse « Toujours » (`canAlwaysAllow = false`) pour toute suggestion non décrite (règle autre que `allow`, `replaceRules`, `removeRules`, `removeDirectories`, listes vides, type ou destination inconnus) ; libellé sans troncature ; titres Glob/Grep (motif) et WebFetch (chemin) bornés à 80 caractères. Scénarios sandbox `perm-bash-long`/`perm-bash-oneliner`, test `PermissionCard.test.ts`. Pistes F1 : caractères bidi dans les commandes, `NumberedCode` (Write) sans borne de caractères, `description` du modèle non bornée au-dessus de la commande. À E3 : `ENOTEMPTY` au `rmSync` de `trust.spec.ts` (même cause que `palette.spec.ts`).*

**Phase D — mise à jour et release**
- [x] **D1. Durcissement de l'updater** (`wally-updater-override-url-env-http-origin`, rejeté mais durcissement retenu). Ignorer `WALLY_UPDATE_URL`, `ELECTRON_RENDERER_URL`, `WALLY_USER_DATA` si `app.isPackaged` (e2e : mode explicite loopback), vérifier `res.url` après redirection, plafonner JSON et zip ; `scripts/install-app.sh` : sauvegarde `.Wally.app.old`. Tests `updater.test.ts`. *Fait : packagée, `WALLY_USER_DATA`, `WALLY_UPDATE_URL`, `ELECTRON_RENDERER_URL` et `WALLY_E2E_HIDDEN` sont ignorées (`testEnv` dans `index.ts`). Surcharge d'URL acceptée seulement en http loopback. `res.url` vérifié après redirection : API sur `api.github.com`, zip sur `github.com`, `objects.githubusercontent.com` ou `release-assets.githubusercontent.com`, https obligatoire. Plafonds : JSON 1 Mo lu en flux (`readCapped`, annulation), zip 500 Mo (en-tête puis flux). `install-app.sh` : `.Wally.app.old`, reprise d'un `.old` orphelin, restauration si l'échange échoue (rejoué sur un dossier temporaire). Restes (E1/E3) : `url` obligatoire dans `FetchLike`, `maxZipBytes` injectable pour tester le plafond du flux zip, `res.body?.cancel()` sur les retours anticipés de `download()`, `WALLY_LINKY_CLI` et `WALLY_CLAUDE_CLI` à ignorer packagée, message « ancienne version restaurée » inexact à la 1re installation.*
- [x] **D2. Signature détachée ed25519** (`wally-updater-unauthenticated-zip-replaces-app`). Script de clé (privée hors dépôt et hors GitHub), `scripts/release.sh` signe et publie `Wally-<v>-arm64.zip.sig`, `updater.ts` vérifie (`crypto.verify`, clé publique embarquée) **avant** `ditto`. Tests : zip valide, altéré, signature absente. *Fait : `PUBLIC_KEY` (SPKI ed25519) dans `updater.ts` ; clé privée `~/.config/wally/release-ed25519.pem` (600, hors dépôt, `.gitignore` `*.pem`) ; `scripts/gen-release-key.mjs` (refuse d'écraser), `scripts/sign-release.mjs` (Node : l'openssl de macOS ne sait pas ed25519) ; `release.sh` signe, revérifie avec `PUBLIC_KEY`, publie zip + `.sig`. L'updater exige le `.sig` (même contrôle d'URL, 1 Ko), vérifie les octets relus du zip juste après le `rename` et avant `ditto` (test : `ditto` jamais lancé en cas de refus, rouge si l'ordre change). **À sauvegarder : la clé privée, hors GitHub ; perdue, plus aucune release signable.** Pour D3 : le workflow actuel échoue à « Publier » (pas de clé) ; la première release signée se publie en local (`npm run release`). Rotation de clé : publier d'abord une version signée par l'ancienne clé qui embarque la nouvelle. Restes : zip extrait non revérifié à `install()` (même utilisateur), `.sig` non couvert en e2e (app hors /Applications), scénario manuel « zip altéré » à rejouer en fin de phase D, dry-run de `release.sh` = `git ls-remote` (réseau), `verifySignature` lit le zip en mémoire.*
- [x] **D3. Workflow de release** (`ci/release-workflow-dispatch-any-ref-publishes-latest`). `.github/workflows/release.yml` : garde `github.ref == 'refs/heads/main'`, `environment: release` avec relecteur, release en brouillon, `persist-credentials: false`, actions épinglées par SHA, runner et Node épinglés, test en `contents: read`. La clé reste hors GitHub : le CI construit un brouillon, la signature et la publication se font en local. **À faire par Noah dans GitHub** : règles de branche, rulesets de tags `v*`, 2FA. *Fait (code ; la liste « À faire par Noah » ci-dessous reste ouverte) : `release.yml` en deux jobs gardés `refs/heads/main`, `environment: release`, brouillon NON signé + attestation de provenance (`actions/attest-build-provenance`), SHA vérifiés en lecture le 14 déc. ; `scripts/publish-draft.sh <v>` (local) refuse sans attestation valide (workflow `release.yml`, `refs/heads/main`, commit cible présent localement), vérifie version, digest et contenu du brouillon, signe, publie. Constat de la review : sans attestation, qui écrit dans les releases pouvait faire signer un zip piégé (le garde de branche vit dans le YAML de la branche). Jamais exécuté en réel : le premier brouillon testera workflow, attestation (dépend de la visibilité/forfait du dépôt), `publish-draft.sh`, immutabilité. Pistes : deux jobs build/release séparés, actions en v7.*
  - *Préparé (à relire, non coché) : `release.yml` (jobs `test` en `contents: read` puis `release` sous `environment: release`, garde `refs/heads/main`, `persist-credentials: false`, macos-15, Node 26.10.0, actions par SHA), `release.sh --ci` (brouillon non signé), `scripts/publish-draft.sh` (signe et publie en local), `scripts/verify-release.mjs` (contrôle partagé).*
  - **À faire par Noah dans GitHub** (liste D3) :
    - [ ] Settings > Environments > créer `release` : « Required reviewers » = Noah ; restreindre aux branches `main` ; ne PAS cocher « Prevent self-review » (Noah est seul relecteur). Actions épinglées : SHA vérifiés (checkout v4.2.2, setup-node v4.4.0, attest-build-provenance v4.2.2).
    - [ ] Settings > Rules > ruleset de branche sur `main` : PR requise ou au moins pas de force-push ni suppression ; checks requis ; restreindre qui peut pousser.
    - [ ] Settings > Rules > ruleset de tags `v*` : bloquer création/mise à jour/suppression sauf Noah (tags immuables).
    - [ ] Settings > Actions > General : `GITHUB_TOKEN` en lecture seule par défaut ; ne pas autoriser les actions de dépôts tiers non listés (option « Require actions to be pinned to a full-length commit SHA » si disponible).
    - [ ] Settings > General > Releases > Enable release immutability.
    - [ ] 2FA obligatoire sur le compte (clé de sécurité de préférence).
    - [x] SHA d'actions vérifiés (`gh api`, 14 déc. 2026).
    - [ ] Au premier push de version, contrôler que le brouillon apparaît et lancer `scripts/publish-draft.sh <version>`.

**Phase E — durcissement général**
- [x] **E1. Electron.** `src/main/index.ts` : `senderFrame` vérifié, `setPermissionRequestHandler`/`setPermissionCheckHandler` → refus, `will-attach-webview` → `preventDefault`, `nodeIntegrationInSubFrames:false` explicite. `electron-builder.yml` : fuses via `@electron/fuses` (afterPack). `vite.sandbox.config.ts` : `server.host: '127.0.0.1'`. *Fait : `security.ts` (`isTrustedSender` : frame principale, fenêtre principale, URL `file:` attendue sans hôte ; en dev l'origine du serveur) sur chaque `ipcMain.handle` ; permissions refusées sauf `clipboard-sanitized-write` (nécessaire à `navigator.clipboard.writeText`, prouvé) limitée à la frame principale de la page attendue ; `will-attach-webview` bloqué ; `nodeIntegrationInSubFrames:false` ; fuses natives (`electronFuses` d'electron-builder : RunAsNode, NODE_OPTIONS, inspect off ; OnlyLoadAppFromAsar, intégrité asar on ; re-signature ad hoc) ; `testEnv` partagé (`WALLY_LINKY_CLI`, `WALLY_CLAUDE_CLI` ignorées packagée) ; sandbox Vite sur 127.0.0.1. Preuve sur `dist/mac-arm64/Wally.app` : fuses lus, `codesign` OK, IPC passe (page `app.asar`), IPC refusée depuis une page `file:` étrangère (CDP). Playwright `_electron` ne peut plus piloter l'app packagée (fuse inspect) : preuve par `--remote-debugging-port` + CDP. Restes : refuser `--remote-debugging-port`/`--user-data-dir` quand packagée (F1), IPC refusée depuis iframe non couverte en e2e, updater non rejoué sur un paquet fusé, `GrantFileProtocolExtraPrivileges` actif tant que la page est en `file://`, restes de D1 (`url` obligatoire dans `FetchLike`, `maxZipBytes` injectable, `res.body?.cancel()` sur les retours anticipés de `download()`, message « ancienne version restaurée » à la 1re installation). Le reformatage de `verify-release.mjs` corrige un lint rouge de D3.*
- [x] **E2. Chemins et sessions.** `src/main/protocol.ts` : `realpath`. `sessions/registry.ts` : plafond de taille, `waitingFor` tronqué. `sessions/subagents.ts` : `lstat`/`realpath` confiné. `sessions/transcript.ts` : `persistedPath` confiné à `tool-results/`. `sessions/search.ts` : plafond de ligne du repli `readline`. `src/renderer/src/lib/exportMarkdown.ts` : échapper `cwd` et titre. `chat/lib/agentTree.ts` : version itérative. *Fait : `realViewablePath` (realpath, type jugé sur la cible) pour `wally-file:` ; registre : fichier ordinaire (`isFile`) ≤ 64 Ko, `waitingFor` ≤ 200 points de code ; sous-agents confinés à la racine `projects/` (liste et lecture partagent `confinedStat`, fichier ordinaire exigé : FIFO et liens vers /dev/zero écartés) ; `safePersistedPath` (dossier `tool-results` sous un id de session) ; `boundedLines` (plafond de ligne 1 Mo en UTF-16, arrêt par `signal`) ; export Markdown : titre échappé, `cwd` en code ; `agentTree` itératif. Review : un lien vers /dev/zero avait fait monter `readFile` à 27 Go, un FIFO bloque un thread libuv : c'est pourquoi `isFile()` partout. Restes : note A1 (caractères de contrôle dans `cwd`, ESC `\e[201~` au collage de `resumeCommand`) reportée à F1 ; pas de test direct de `serveFile` (Electron) ; course `realpath`/`net.fetch` (servir depuis un descripteur `O_NOFOLLOW`) ; un lien `.png` vers une cible sans extension répond 404 (assumé).*
- [x] **E3. Hygiène du dépôt et des tests.** `tests/e2e/isolated.ts` : liste blanche d'environnement. `package.json` : `author` neutre si dépôt public. Scan d'historique complet (outil à choisir : gitleaks ou trufflehog), visibilité du dépôt GitHub à vérifier par Noah, `spikes/` à anonymiser. *Fait : `tests/e2e/isolated.ts` en liste blanche (PATH, HOME, LANG, `WALLY_*`… ; `CLAUDE_CODE_OAUTH_TOKEN` seulement si `WALLY_E2E_REAL=1`), `removeDir` (`rmSync` avec retries) dans toutes les specs dont `trust.spec.ts` (palette et trust 40/40 en `--repeat-each=5`, plus d'`ENOTEMPTY`) ; `spikes/` anonymisé (`/Users/ndaen` → `/Users/utilisateur`, chemins en dur → `homedir()`/`$HOME`, JSON/JSONL relus). Scan d'historique (88 commits, toutes branches, regex ciblées, 0 secret ; ni gitleaks ni trufflehog installés : à lancer une fois `brew install gitleaks && gitleaks git --log-opts="--all"`). **Visibilité du dépôt vérifiée : PUBLIC (14 déc.)**, seuls `main` et les tags `v*` sont publiés. `author` de `package.json` NON modifié : l'e-mail est déjà dans l'auteur de chaque commit publié, neutraliser le seul champ n'apporte presque rien ; **décision de Noah**. Restes : 4 occurrences de `ndaen` dans `spikes/` (`h1-reprise/chaine.mjs:55`, `h3-h5-agents/lib.mjs:156`, deux scripts d'anonymisation), slug du CLI de `h1-reprise/lib.mjs:9` (`[^a-zA-Z0-9]`), un test de `isolatedEnv` (jeton absent sans `WALLY_E2E_REAL`), specs réelles non relancées avec la liste blanche (`WALLY_E2E_REAL=1 spikes/clean-env.sh npx playwright test tests/e2e/shell.real.spec.ts`), variables abandonnées (proxys, `DISPLAY`) à rajouter si les e2e tournent hors macOS ; restes de D1 non repris.*

**Phase F — preuve**
- [x] **F1. Second passage d'audit** sur le nouveau commit (chasseurs sur les unités touchées, vérification finale de chaque enregistrement, critique de couverture), avec un vrai bac à sable (`sandbox-exec` sans réseau, scratch seul) si possible. Sortie : `findings.json` sans `needs_validation` ouvert, ou chacun justifié par un fait externe documenté. *Fait (14 déc. 2026) : trois auditeurs indépendants en lecture seule (exécution de code et confiance ; mise à jour, publication, CI ; renderer et sessions), pistes du premier audit toutes fermées sauf une rouverte (Mermaid), nouveaux défauts corrigés en deux lots relus par `epcc-reviewer` (commits `a8b860c`, `7504760`). Lot B : `run()` et `spawnDetached` sous `childEnv()` ; paquet refuse `--remote-debugging-*`, `--user-data-dir`, `--inspect*`, `--js-flags` (préfixe `--` ou `-` : `-remote-debugging-port=…` ouvrait le port, démontré) ; `cwd` avec C1/U+2028/2029 refusé et cité en `$'…'` dans `resumeCommand` (testé zsh, bash, sh) ; `publish-draft.sh` affiche `git log`/`diff --stat` et exige `oui`. Lot A : Mermaid rendu dans une iframe sans réseau (`mermaid-frame.html`, CSP `img-src data:`) puis affiché en `<img data:>` (prouvé : plus aucune requête au rendu, y compris `img:` de flowchart et `icon:` de séquence ; contrôle positif ; dans l'asar en `file://`) ; `visibleControls` (bidi, largeur nulle, C0/C1) sur la carte de permission, `wrap` pour les aperçus Write et Edit, `description` bornée ; `ImageStrip` charge une image distante au clic ; regex `<system-reminder>` et `agentId:` linéaires (main et renderer). **Non fait, à décider par Noah (I1)** : confirmation native côté main pour les actions à fort impact (`setFolderTrusted`, `!shell`, `linkyPublish`, mode auto) : aujourd'hui le seul rempart est l'intégrité du renderer (aucune XSS démontrée). **À valider à la main** : `Wally.app` packagée (iframe Mermaid dans l'asar sous fuses, mise à jour de bout en bout sur un paquet fusé), car Playwright ne peut plus la piloter. Non vérifiés : comportement du CLI sur ses propres appels git dans un dossier non approuvé, portée de la confiance (le CLI peut remonter à un `.mcp.json` parent), jeton dans l'environnement de l'outil Bash du CLI, analyseur `@` du CLI pour `,` `)`, B1 (la CI construit le zip que Noah signe : relire le diff affiché), courses `realpath`/`net.fetch`. Restes mineurs : doublon `stripReminders`/`stripBlocks` à mettre dans `src/shared/`, restes de D1, `visibleControls` non appliqué aux cartes d'outils du chat, `isAutoLoadedImage` ré-exporté, 12 types de diagrammes Mermaid non rejoués par le dev (28 par le relecteur).*
- [x] **F2. Garde-fous durables.** CI : `npm audit --omit=dev`, scan de secrets, règle Biome contre `dangerouslySetInnerHTML`/`innerHTML`. `docs/LESSONS.md` : jamais `JSON.stringify` comme échappement shell ; toute valeur venue d'un transcript est non fiable ; tout nouvel appel `git` passe par le wrapper durci. *Fait : `.github/workflows/security.yml` (push main + PR, `contents: read`, `persist-credentials: false`, actions épinglées, ubuntu-24.04 / Node 26.10.0) : `npm audit --omit=dev --audit-level=high` (bloquant ; 0 vulnérabilité constatée), `npm audit --audit-level=critical` sur tout (bloquant), `--audit-level=high` complet pour information (`tar`, outil de build) ; `scripts/scan-secrets.sh` (`git grep`, échoue fermé : exit 2 si git grep plante, hors dépôt) ; règle Biome `noDangerouslySetInnerHtml` + plugin GritQL `biome-plugins/no-inner-html.grit` (innerHTML/outerHTML/insertAdjacentHTML ; suppression : `// biome-ignore lint/plugin/no-inner-html: <motif>`) ; leçons. Piège : un bloc `linter.rules` sans `preset: recommended` désactive en silence les règles recommandées. Limites : `--omit=dev` n'audite presque rien de livré (electron, react, mermaid… sont des devDependencies intégrées par Vite) ; le scan ne voit que HEAD, pas l'historique (gitleaks + `fetch-depth: 0` plus tard) ; ni `npm audit` ni le workflow n'ont tourné en CI réelle.*

### Vérification de bout en bout
Par tâche : typecheck + tests + lint, tests nouveaux rouges avant le correctif puis verts. Contrôle visuel via `npm run sandbox` (A1, A3, C1). `npm run test:e2e` pour B2-B4 et D1-D2. Fin des phases B et D : rejouer à la main le scénario piégé (dossier jetable avec hook, zip altéré) et consigner le résultat.


### Review (14 déc. 2026)
- **Livré** : 9 pistes de l'audit fermées ou neutralisées, chacune avec tests (A1-A3, B1-B4, C1, D1-D3, E1-E3, F1-F2 ; ~25 commits `fix:`/`chore:` sur `main`, non poussés). Second audit (F1) : toutes les pistes fermées sauf Mermaid, rouvert puis refermé par isolation du rendu.
- **Fait ensuite (16 déc.)** : `author` de `package.json` = « Noah (https://github.com/ndaen) », sans e-mail ; I1 limité à la mise à jour (confirmation native toujours, plus seulement si un run est actif) et à l'approbation de confiance d'un dossier (`confirmNative` dans `index.ts`, bouton par défaut Annuler ; e2e : `WALLY_E2E_AUTO_CONFIRM=1`, ignoré packagée). Pas de confirmation sur `!shell`, `linkyPublish` ni les permissions d'outils (trop fréquents).
- **Écarté** : confirmation native côté main des autres actions à fort impact (I1), notarisation Developer ID, confinement général des chemins IPC : décisions reportées (aucune faille exploitable sans XSS du renderer démontrée).
- **Reste ouvert (Noah)** : réglages GitHub (environnement `release` + relecteur, 2FA, immutabilité des releases ; rulesets prêts à importer dans `.github/rulesets/` : `main.json` = ni suppression ni force-push sur `main`, `release-tags.json` = tags `v*` créables seulement par un admin, jamais déplacés ni supprimés) ; première release signée en local (`scripts/publish-draft.sh`) pour tester workflow, attestation et signature de bout en bout ; sauvegarde de `~/.config/wally/release-ed25519.pem` ; test manuel de `Wally.app` packagée (Mermaid dans l'asar, mise à jour sur un paquet fusé, scénario « zip altéré ») ; `author` de `package.json` (dépôt public, e-mail déjà dans les commits) ; scan d'historique avec gitleaks.
- **Leçons** : un correctif de sécurité se prouve par un test qui échoue sans lui (plusieurs auditeurs ont trouvé des contournements : tiret simple de Chromium, FIFO et `/dev/zero`, rendu Mermaid avant affichage, attestation de provenance absente) ; relire chaque lot par un relecteur indépendant a trouvé un défaut important à presque chaque tour.

---

## Plan terminé — Mode shell `!commande` et renommage par double-clic / clic droit (7 déc. 2026)

### Objectif
Deux ajouts v2 : (1) taper `!commande` dans la barre de prompt exécute la commande dans le dossier de la session, la sortie s'affiche dans le chat et Claude la voit dans le contexte, comme au terminal ; (2) renommer une session par double-clic sur son titre et par un menu clic droit (Renommer, Épingler, Archiver).

### Contexte
- **Renommer existe déjà** : ⌘K « Renommer la session » et édition dans la ligne de `SessionsSidebar.tsx` (`renameRequest`/`renameNonce`, `window.wally.renameSession`, refus si session tenue par le terminal). Il manque seulement les gestes (double-clic, clic droit) ; pas de menu contextuel de session aujourd'hui. Le menu clic droit réutilise l'épinglage (`usePins`) et l'archivage existants.
- **Shell** : l'affichage existe côté historique (`src/main/sessions/transcript.ts` ~l.485 : `<bash-input>` / `<bash-stdout>` → item `command`). Reste l'envoi : détecter `!` en tête dans `ComposerBar.tsx`, exécuter dans le main (nouveau service `src/main/shell.ts`, `spawn` dans le `cwd` de la session, délai maximal, sortie tronquée, arrêt), puis faire voir la commande et sa sortie à Claude. **Inconnu à mesurer d'abord** (leçon : la preuve d'un flux du SDK est un test réel) : comment le CLI enregistre et réinjecte le mode `!` (format JSONL, présence dans le contexte du modèle) et si un message `<bash-input>…<bash-stdout>…` envoyé via le SDK reste sans tour modèle ou en déclenche un.
- **Sécurité** : une commande tapée par Noah lui-même, pas par Claude ; elle s'exécute avec ses droits, sans demande de permission. Pas de shell interactif ni de pty (n°77 reste exclu) : une commande à la fois, non interactive.
- Fichiers communs aux deux tâches : `src/renderer/src/App.tsx`, `src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/index.ts` ; travailler en deux worktrees puis fusionner comme pour steer/épingles. Versions : renommage `1.4.0`, shell `1.5.0` (ordre de fusion = ordre des releases ; bump seulement à la fusion).
- Vérif : `npm test`, `npm run typecheck`, `npm run lint`, e2e Playwright, test réel haiku pour le shell.

### Tâches
- [x] **R1. Renommer par double-clic et clic droit** (1.4.0 ; testé par Noah : « c'est bon ») : double-clic sur le titre dans la barre latérale et dans l'en-tête du chat ; menu contextuel sur une ligne de session (Renommer, Épingler/Désépingler, Archiver/Désarchiver ; désactivé comme aujourd'hui si la session est tenue par le terminal). Vérif : tests unitaires, e2e `palette.spec.ts` étendu, capture. *Fait : menu clic droit = menu natif `window.wally.popupMenu` (pas de menu React : la review l'a refusé), `sessionMenuEntries`, `RenameInput` partagé avec l'en-tête du chat. Restes : cas « session tenue par le terminal » seulement en test unitaire (pas de fixture de registre) ; le clic ailleurs annule le renommage au lieu de le valider (comportement d'avant) ; clic droit absent sur le titre de l'en-tête.*
- [x] **H1. Spike shell** (préalable à H2, jetable dans `spikes/`) : mesurer comment le CLI stocke `!cmd` (JSONL), ce que voit le modèle, et si on peut injecter commande + sortie via le SDK sans tour modèle ; `RESULTAT.md` avec le verdict et le mécanisme retenu.
- [x] **H2. Mode `!commande`** (1.5.0 ; testé par Noah : « c'est parfait » après deux retours — bordure colorée, historique ↑ filtré sur `!`) : détection `!` dans `ComposerBar` (aide visuelle : bouton/étiquette « shell »), service d'exécution dans le main (cwd de la session, délai, troncature, arrêt par Stop), affichage via l'item `command` existant, contexte visible de Claude selon H1, non disponible sur une session tenue par le terminal. Vérif : tests unitaires du service (faux `spawn`), test réel haiku (Claude cite la sortie de la commande au tour suivant), e2e, capture. *Fait : `shell.ts` (shell login `-l -c`, délai 120 s, plafond 30 000 car./flux, ANSI/balises neutralisés, jeton et `CLAUDE*` retirés), `Run.shell()` (2 messages `shouldQuery:false`, `result ""` muets absorbés), refus pendant un tour, prompt envoyé pendant la commande mis en file, e2e réel `shell.real.spec.ts`. Restes : SIGKILL du groupe à la fermeture de l'app (seul SIGTERM part) ; pas d'indicateur « en cours » sur l'item `!` ; plafond par flux (jusqu'à 60 000 au total) ; une commande qui se détache (`setsid`) échappe à Stop (le délai final libère la session mais pas le processus) ; `!!cmd` exécute `!cmd` ; pas d'échappement d'un prompt qui commence par `!` ; `quiet` pourrait inclure `quietResults === 0` ; factoriser avec `files/exec.ts`. Le test réel du runner ne détecte pas la régression « fin de tour fantôme » : seul le test unitaire de la séquence réelle la détecte, ne pas le supprimer.*
- [x] **F. Fusion et releases** : cherry-pick R1 puis H2 sur `main`, docs (inventaire, LESSONS), bumps 1.4.0 / 1.5.0, push (la GitHub Action publie).

---

## Plan terminé — Steer (1.2.0) et Épingles (1.3.0), en parallèle (7 déc. 2026)

### Objectif
Deux fonctions v2 indépendantes, développées en parallèle dans deux worktrees puis fusionnées : **steer** (n°39, envoyer un message à Claude pendant un tour) et **épingles** (n°13, sessions épinglées en tête de liste).

### Contexte
- **Steer** : la file d'attente (n°38) existe déjà. `Run.send()` (`src/main/runner/run.ts` ~l.284) met en file si `turnActive`. Le SDK accepte `SDKUserMessage.priority: 'now'|'next'|'later'` (retenu : `'next'`) (`sdk.d.ts` ~l.7121) : steer = pousser dans `this.input` (`PromptChannel`) un message `priority:'next'` (mesuré : `'now'` interrompt l'outil) pendant le tour, sans `interrupt`. Risque : le CLI le replie en pièce jointe `queued_command` (LESSONS ~l.157) ; il n'existe qu'un `pendingPrompt` et `seenUuids` → gérer un 2ᵉ message « en vol » et ne pas le dédoubler dans `src/main/sessions/transcript.ts`. UI : `src/renderer/src/composer/ComposerBar.tsx` (champ déjà actif en tour ; bouton « file d'attente » ~l.569).
- **Épingles** : liste `src/renderer/src/components/SessionsSidebar.tsx`, filtre/tri `src/renderer/src/state/sessions.ts` (`filterSessions`), palette `App.tsx` ~l.441-453 (`add('archive', …)`), prefs locales `src/renderer/src/state/prefs.ts` (localStorage).
- **Fichiers communs (conflits de fusion)** : `src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/index.ts`, `src/renderer/src/App.tsx`, `docs/cloudcli-inventaire.md`, `docs/LESSONS.md`. Chaque branche reste dans ses blocs ; je résous les conflits à la fusion.
- **Versions** : `package.json` n'est bumpé qu'à la release de chaque fonction (1.2.0 puis 1.3.0), jamais dans la branche. Workflow : un worktree par fonction (`isolation: worktree`), une branche, un commit ; fusion dans `main` après ton OK. Vérif : `npm test`, `npm run typecheck`, `npm run lint`, e2e Playwright (`tests/e2e/`).

### Décisions à valider
- **Stockage des épingles : `localStorage`** (recommandé) plutôt que `tagSession` : un tag SDK est unique par session, l'épingler écraserait un tag de Noah, et il écrit dans le JSONL partagé avec le terminal. Contre : épingles propres à Wally, non vues au terminal.
- **Steer : ⌘↵ envoie en steer** (`priority:'next'`), ↵ reste « mettre en file » ; un second bouton visible pendant un tour.

### Tâches
- [x] **S1. Steer** (1.2.0 ; testé par Noah, « fonctionne parfaitement ») : `Run.steer()`, canal IPC `steerPrompt` (ou drapeau `steer` de `SendRequest`), gestion du 2ᵉ message en vol (`pendingPrompt`/`seenUuids`), affichage sans doublon, bouton + ⌘↵ dans `ComposerBar`. Vérif : tests unitaires `steer.test.ts` + `prompt.test.ts`, test réel `runner.real.test.ts` (haiku). *Fait : `priority:'next'` (et non `'now'`, qui interrompt l'outil : « Command was aborted ») ; drapeau `SendRequest.steer`, pas de nouveau canal IPC. Restes : images et `@fichier` dans un steer non vérifiés en réel ; pas d'e2e Electron (seulement test réel + bac à sable) ; course rare si le tour finit juste avant l'arrivée du steer ; deux boutons « envoi » de même teinte ; `fakeQuery` dupliqué entre `steer.test.ts` et `clear.test.ts`.*
- [x] **P1. Épingles** (1.3.0 ; testé par Noah, « fonctionne parfaitement ») : `prefs.ts` (liste d'ids épinglés), section « Épinglées » en tête de `SessionsSidebar`, action ⌘K « Épingler / Désépingler la session » + bouton au survol, l'épingle suit `/clear` (id de session qui change). Vérif : tests `pins.test.ts`, e2e `palette.spec.ts` étendu, capture. *Fait : `pins.ts` (+ hook `usePins`, clé `wally.pinned`). Restes : une session archivée épinglée n'apparaît en tête nulle part (vue Archivées sans section) ; l'épingle ne suit pas un `/clear` tapé au terminal ni un fork ; suivi de `/clear` seulement en test unitaire (ajouter l'épinglage à `tests/e2e/clear.real.spec.ts`) ; pas de nettoyage des ids orphelins (voulu : la liste peut être incomplète au lancement).*
- [x] **F. Fusion et releases** (steer 1.2.0 publié, épingles 1.3.0 ; release par GitHub Action) : fusionner S1 puis P1, résoudre `ipc.ts`/`preload`/`main`/`App.tsx`, cocher 13 et 39 dans l'inventaire, tout revérifier, puis bump 1.2.0 → release, bump 1.3.0 → release.

---

## Plan terminé — Mise à jour automatique de Wally (6 déc. 2026)

### Objectif
Wally détecte une nouvelle version (GitHub Releases), propose « Mettre à jour » (bannière + ⌘K, en français), télécharge le zip, remplace `/Applications/Wally.app` et relance, sans couper une session Claude en cours.

### Contexte
- Dépôt `ndaen/wally` public ; app signée **ad hoc** : `electron-updater`/Squirrel.Mac exclu (exige Developer ID). On fait un updater maison.
- Téléchargement par Node (`fetch`) : pas de xattr de quarantaine, donc pas de blocage Gatekeeper.
- Patterns à suivre : service pur Node injectable (`src/main/linky.ts`, `notify.ts`), handlers + `INVOKE`/`EVENTS` dans `src/shared/ipc.ts` et `src/main/index.ts`, `RunnerService.getRuns()` (phase d'un run) pour savoir si Claude travaille, palette `CommandPalette.tsx`/`App.tsx` (`paletteActions`), `SettingsStore`.
- `scripts/install-app.sh` : modèle du remplacement (ditto à côté, puis échange, `lsregister`).
- Vérif : `npm test`, `npm run typecheck`, `npm run lint`, e2e Playwright (`tests/e2e/`).

### Tâches (une par session, un commit chacune)
- [x] **1. Script de release** : `scripts/release.sh` + `npm run release` : refuse si arbre sale ou version déjà taguée, build, `ditto -c -k --keepParent Wally.app Wally-<v>-arm64.zip`, `gh release create v<version>` avec le zip (crée le tag côté GitHub). Vérif : essai à blanc (`--dry-run`), zip dézippable et lançable. *Fait : `npm run release --dry-run` marche aussi sans `--` (npm_config_dry_run). Le test réel du chemin de publication = la première release v0.1.0. Lancer l'app extraite exige `--user-data-dir` (verrou d'instance unique).*
- [x] **2. Service de détection** `src/main/updater.ts` (pur, `fetch` injecté) : `GET api.github.com/repos/ndaen/wally/releases/latest`, comparaison semver, choix de l'asset `.zip`, état `idle | available | downloading | ready | error`. Échec réseau/API = silencieux (état inchangé, log console). Vérif : tests Vitest sans réseau (fetch factice : plus récente, identique, plus ancienne, 404, 403 rate-limit, JSON invalide, hors ligne). *Fait : `Updater` (check/state/setState/onChange), `fetch` avec délai de 15 s, version normalisée `x.y.z` (sans `v`). Pour la tâche 3 : valider `assetUrl` (HTTPS, hôte GitHub `ndaen/wally`, sauf surcharge `WALLY_UPDATE_URL`) ; la tâche 4 doit passer `fetch: globalThis.fetch` et un `log`.*
- [x] **3. Téléchargement + installation** : zip dans `userData/updates/`, `ditto -x -k` dans un dossier neuf, contrôle (`Info.plist` : id `com.ndaen.wally`, version attendue), puis script détaché qui attend la sortie de Wally, échange `/Applications/Wally.app` via copie à côté (comme `install-app.sh`), `lsregister`, `open`. Seulement si l'app est packagée et installée dans `/Applications`. Vérif : tests avec dossiers temporaires et faux `ditto`/script ; essai réel sur une copie. *Fait : `Updater.download()/install()/canInstall` dans `updater.ts` (deps `install` injectées : fetch, run, spawnDetached). Essai réel OK sur une copie (zip servi en local, pas de quarantaine, lancement via `open` OK ; `spctl` rejette l'app ad hoc comme l'original, ne pas ajouter de contrôle `codesign`). Pour la tâche 4 : `spawnDetached` = `spawn(f, a, {detached:true, stdio:'ignore'})` + écouteur `error` + `unref()` ; `appBundlePath` = `resolve(app.getPath('exe'), '../../..')` ; passer `fetch: globalThis.fetch`, `log`, `updatesDir` = `userData/updates` ; quitter l'app après `install()`. Restes non faits : progression limitée (1 événement par % entier), annulation (AbortController) pour `will-quit`, journal du script, nettoyage de `updates/`.*
- [x] **4. IPC + planification** : canaux `getUpdateState`, `checkForUpdate`, `installUpdate`, événement `updateState` ; vérification au lancement (+ ~30 s) puis toutes les 6 h ; `installUpdate` demande confirmation si `runner.getRuns()` contient un run actif (sinon quitte directement) ; `will-quit` nettoie. Vérif : tests des arguments IPC et de la garde « run actif ». *Fait : `getUpdateState`/`checkForUpdate`/`installUpdate` + événement `updateState` (`onUpdateState` côté fenêtre), type partagé `src/shared/update.ts`. `installUpdate` = `runInstallFlow` : redétecte si `error` (permet de réessayer), télécharge si `available`, confirme si `countActiveRuns` > 0 (tour, demande, file ou tâche de fond ; pas seulement la phase), installe, quitte. Vérifs seulement packagée ou avec `WALLY_UPDATE_URL` (30 s puis 6 h). Repris de la tâche 3 : progression à 1 %, `dispose()` (abandonne fetch, ditto, plutil), `cleanup()` au lancement, journal `updates/install.log`. Pour la tâche 5 : l'UI lit `getUpdateState` au montage puis `onUpdateState` ; états `downloading.progress` 0..1 ; `installUpdate` renvoie `true` si l'app quitte, `false` sinon (refus, erreur : l'état `error` porte `message`). À consigner en tâche 6 : course `cleanup()`/`download()` au lancement (rare) ; si Wally est relancée depuis le Dock pendant le `ditto` du script, l'ancienne app est déplacée puis supprimée en tournant ; `service.test.ts` « suit la conversation ouverte » a échoué une fois sous charge (passe en relance, sans lien).*
- [x] **5. Interface** : bannière discrète en haut (« Wally 0.2.0 est disponible — Mettre à jour / Plus tard »), progression, erreur de téléchargement visible (seule l'erreur de détection reste silencieuse), actions ⌘K « Rechercher une mise à jour » / « Mettre à jour Wally » et ligne dans Réglages. Vérif : e2e Playwright avec un faux serveur de release local (`WALLY_UPDATE_URL`), capture de la bannière. *Fait : bannière (`UpdateBanner`), hook `useUpdate` (« Plus tard » vit dans le hook ; toute action manuelle rouvre la bannière), ⌘K « Rechercher une mise à jour » / « Mettre à jour Wally », ligne dans Réglages ; e2e `tests/e2e/update.spec.ts`. À consigner en tâche 6 : progression non couverte en e2e (hors /Applications le téléchargement échoue aussitôt) ; après une erreur, une détection sans nouveauté laisse l'état `error` ; non repris : « Mettre à jour Wally » en fin de liste ⌘K, pas de « Plus tard » sur la bannière « prête », `role=status` annonce chaque % à VoiceOver.*
- [x] **6. Documentation** : `CLAUDE.md` (commande `release`, flux « Mises à jour »), `docs/LESSONS.md` (points connus), Review du plan.

### Décisions
- Source : GitHub Releases (API publique sans token, 60 requêtes/h/IP suffisent). Installation à la demande de Noah, au redémarrage ; jamais de coupure silencieuse d'une session.
- Les sessions Claude sont des fichiers JSONL reprenables : relancer l'app ne perd rien, mais on confirme quand même si un run est actif.
- Hors périmètre : signature/notarisation, canal bêta, mise à jour différentielle, Intel.

### Risques
- Gatekeeper sur l'app remplacée (ad hoc) : à vérifier en réel à la tâche 3 (`spctl`, lancement via `open`).
- Rate limit GitHub : échec silencieux, nouvel essai à la prochaine échéance.


---

## Phase 0 — Prouver les hypothèses (spikes jetables dans `spikes/`)

Chaque spike est un script Node minimal sur le vrai SDK, avec un `RESULTAT.md`
(question, mesure, verdict). Aucun code de l'app tant que H1 n'est pas verte.

- [x] **H1 — VERT** (30 nov., `spikes/h1-reprise/RESULTAT.md`) : reprise dans les deux sens, même fichier écrit à la suite, historique intact. Réserve : le sélecteur `/resume` du terminal masque les sessions nées dans l'app (entrypoint `sdk-*`) → bouton « Reprendre au terminal » qui copie la commande. CLI retenu : celui de Noah (`/Users/ndaen/.local/bin/claude`, chemin absolu), l'embarqué en secours. Toujours repasser le `cwd` d'origine. Clé d'index `(sessionId, uuid)`.
  - Détail initial : Une session créée au terminal se reprend avec le SDK (`resume`), et une session créée par le SDK se reprend au terminal (`claude --resume`). Vérifier que les deux écrivent le même JSONL dans `~/.claude/projects/`.
- [x] **H2 — VERT** (30 nov., `spikes/h2-h6-terminal/RESULTAT.md`) : au grain du message, écritures groupées toutes les 100 ms, 0,1-0,3 s de retard, 0 ligne partielle ; rien d'écrit pendant un outil ou une permission. chokidar rate des écritures rapprochées → `fs.watch`.
  - Détail initial : Suivre en direct une session qui tourne au terminal en lisant son JSONL (délai d'écriture, lignes partielles, rotation éventuelle).
- [x] **H3 — VERT** (30 nov., `spikes/h3-h5-agents/RESULTAT.md`) : avec `forwardSubagentText: true`, tout le fil des sous-agents arrive en direct (par bloc), imbrication testée sur 3 niveaux (`parent_tool_use_id` → parent direct ; `task_started.parent_task_id`/`spawn_depth`), agents de fond en direct même après le `result`. Ids identiques direct ⇄ fichiers (`agent_id` = fichier `agent-<id>.jsonl`). `getSubagentMessages()` perd les appels parallèles → lire `subagents/*.jsonl` + `.meta.json` nous-mêmes. Thinking visible seulement avec `thinking: {type:'adaptive', display:'summarized'}`. « Tout fini » = `idle` ET `background_tasks_changed` vide. **H3b** (vérifié ensuite, lecture seule) : `getSessionMessages()` garde bien les appels parallèles du fil principal (31 sessions, 0 perte ; les 8 absents sont sur une branche abandonnée, comme au terminal) — `spikes/h3b-paralleles/`.
  - Détail initial : Le SDK transmet en direct le texte des sous-agents (`forwardSubagentText` ou équivalent) et l'imbrication sur 2 niveaux (agent qui lance un agent) via `parent_tool_use_id`. Lister ce qui manque et vérifier que `subagents/*.jsonl` comble le manque.
- [x] **H5 — VERT** : `interrupt()` arrête tout par défaut ; avec `perTaskStopAffordance: true` (retenu, comme Échap au terminal) il n'arrête que le tour ; `stopTask(agent_id)` tue un agent et ses Bash en 8 ms ; `close()` en quittant ; aucun orphelin sur 8 arrêts. Ne jamais SIGKILL le CLI nous-mêmes.
  - Détail initial : « Stop » (interrupt / abort) arrête aussi les agents de fond. Sinon, identifier les processus enfants à tuer nous-mêmes.
- [x] **H6 — VERT** : registre `~/.claude/sessions/<pid>.json` (statut `busy`/`waiting`+`waitingFor`/`idle` en < 0,1 s ; vie = `kill(pid,0)` + `procStart`) ; `entrypoint` distingue terminal (`cli`), `-p` (`sdk-cli`), SDK (`sdk-ts`). Deux processus peuvent tenir la même session → verrou côté Wally.
  - Détail initial : Détecter de façon fiable qu'une session est en cours au terminal (processus `claude` + cwd + session id, verrou, fraîcheur du JSONL).
- [x] **H7 — ORANGE** (30 nov., `spikes/h7-lecture-sdk/RESULTAT.md`) : le SDK suffit pour la liste (`listSessions({dir})` projet par projet, 150-200 ms ; jamais sans `dir`), les sous-agents, renommer/archiver/taguer (partagé avec le CLI) et la conversation, avec la même forme qu'en direct (fusion par `uuid`). Manques : historique d'avant la dernière compaction, `meta.json` des sous-agents, liens symboliques des forks, recherche (→ ripgrep + vérif JSON, pas d'index ni de SQLite en v1). Filtrer claude-mem explicitement par dossier. Rétention CLI de Noah : `cleanupPeriodDays: 14`. Les sessions `claude -p` de scripts (115 dans career-ops) inonderaient la liste.
  - Détail initial : (ajoutée le 30 nov.) Le SDK suffit pour LIRE les sessions : `listSessions`, `getSessionMessages`, `listSubagents`, `getSubagentMessages`, `renameSession`, `archiveSession` — perfs sur toutes les sessions, filtre claude-mem, même forme de messages en historique et en direct. Si oui : pas de lecteur JSONL maison ni de SQLite pour la liste.
- [x] Mesurer le scan complet (fait dans H7 : scan maison 110 ms, SDK par projet 150-200 ms, pas de cache nécessaire) — de `~/.claude/projects/` (1 652 JSONL, 508 Mo) : temps à froid, et ce qu'il faut lire pour la liste (titre, projet, date) sans tout parser. Confirmer le filtre `*claude-mem-observer*`.
- [x] Vérifier l'auth : le token est fourni aux apps du Dock — `launchctl getenv` = `~/.config/claude/oauth-token`, LaunchAgent `com.ndaen.claude-oauth-env` sorti en 0 ; une app lancée par `open -a` l'avait bien reçu le 27 nov. (contre-test final avec la vraie `.app` en phase 1).
- [x] **Go** (30 nov.) : aucun principe ne tombe. `spec.md` §4-§7 et `LESSONS.md` mis à jour, sessions de test supprimées.
- [x] Décisions de Noah (30 nov.) : sessions compactées comme le terminal ; sessions automatiques `claude -p` masquées avec un interrupteur ; rétention passée à 30 jours (`~/.claude/settings.json`, sauvegarde `settings.json.bak-2026-11-30`).

## Phase 1 — Squelette de l'app

- [x] Projet Electron 45 + electron-vite 6 + Vite 8 + React 19 + TypeScript 7, Tailwind 4, Biome 2, Vitest 5. Commandes dans `CLAUDE.md`.
- [x] Pont IPC typé main ⇄ fenêtre (`src/shared/ipc.ts`, preload CommonJS en sandbox, `contextIsolation`, sans `nodeIntegration`) ; premier canal : diagnostic (CLI, token présent ou non, versions).
- [x] Mise en page de la maquette avec des données de démonstration : 3 colonnes repliables (⌘B / ⌘⌥B), thème sombre, accent violet, textes en français ; jetons relevés sur la maquette dans `docs/design.md`.
- [x] `Wally.app` (arm64, non signée) lancée via LaunchServices comme depuis le Dock : token présent dans l'environnement du processus (parent `launchd`), l'app affiche « Claude prêt » (CLI 2.1.332 trouvé).
- [x] Test e2e Playwright `_electron` : fenêtre, 3 colonnes, diagnostic remonté par l'IPC, raccourcis de repli ; captures `phase1-*.png`.

## Phase 2 — Lire les sessions (aucun envoi de prompt ; seules écritures : renommer et archiver via le SDK)

- [x] `sessions/model` (`src/main/sessions/transcript.ts`, `subagents.ts`) : modèle unique alimenté par `getSessionMessages` (fil principal) et par un petit lecteur des `subagents/*.jsonl` + `.meta.json` → modèle (message utilisateur, texte, thinking, tool_use/tool_result, compaction, sous-agents en arbre, notifications de tâche). Tests sur des fixtures produites par de vraies sessions jetables (pas de copie de conversations privées).
- [x] `sessions/liste` (`list.ts`) : liste plate via `listSessions({dir})` projet par projet + `getSessionInfo` à chaque changement (titre `/rename` ou Claude sinon premier prompt, projet, branche, dernière activité), sans SQLite, claude-mem écarté par dossier, sessions automatiques selon la décision de Noah (1, 4, 19).
- [x] `sessions/suivi` (`watch.ts`, `registry.ts`, `service.ts`) : découverte des nouveaux fichiers (surveillance des dossiers), `fs.watch` + stat de secours sur les JSONL ouverts, `subagents/**` compris (2) ; registre `~/.claude/sessions/` pour les sessions du terminal.
- [x] Barre des sessions : liste récente → ancienne, pastilles d'état (en cours dans l'app, au terminal, attend une réponse, terminée) (5, 17), recherche ⌘K sur les titres et dans le contenu (7), renommer, archiver, Archivées (11, 12).
- [x] Chat en lecture (`src/renderer/src/chat/`) : Markdown riche (21), thinking repliable (23), cartes d'outils Read/Edit (diff)/Write/Bash/Grep/Todo/Web (24, 25), regroupement des outils (26), compaction sur une ligne (44), copier un message (50), virtualisation des longues sessions (53).
- [x] Liens cliquables : URL → navigateur ; chemins de fichiers reconnus et cliquables, l'ouverture en onglet se branche en phase 3 (52).
- [x] Sessions en cours au terminal : suivi en direct message par message, lecture seule, badge « dans le terminal » avec l'état (travaille / attend ta réponse / en pause), lecture prolongée ~2 s après la sortie du CLI.
- [x] Preuve réelle (30 nov.) : 156 sessions, liste en 143 ms, conversation ≤ 201 ms ; vues : cette session en direct (badge terminal, actions « En cours »), une session juno ouverte dans un autre terminal, une compactée, la plus longue ; formats vérifiés sur 34 sessions (Read `1\t…` et images, AskUserQuestion, agents). Détail initial : ouvrir 5 vraies sessions variées (longue, avec sous-agents, avec compaction, en cours au terminal) et comparer à ce que montre le terminal.

## Phase 3 — Fichiers (lecture seule)

- [x] Colonne Fichiers : arborescence du projet de la session (lue à la demande, fichiers ignorés en retrait, suivie en direct), recherche floue ⌘P (62), sans opérations d'écriture.
- [x] Onglets façon IDE : Chat toujours premier et non fermable, un onglet par fichier ouvert, ⌘W, ⌃Tab (65).
- [x] Visionneuse : CodeMirror 6 en lecture seule avec coloration et ⌘F (64) ; Markdown rendu avec bascule vers la source (66) ; images et PDF via le protocole `wally-file:` (67).
- [x] Aperçu rapide : barre espace / ⌥-clic → modal, sans créer d'onglet.
- [x] Changements : fichiers modifiés (git status) et leur diff, en lecture seule (70) ; ceux de la session marqués et en tête ; branche en pied de colonne.
- [x] Les chemins cliqués dans le chat ouvrent l'onglet du fichier, à la ligne (52).
- [x] Menu de l'app en français (Édition pour ⌘C/⌘V, plus de « Recharger » ni d'outils de développement dans l'app empaquetée).
- [x] Retours de Noah (1er déc.) : HTML des Markdown rendu et désinfecté (logos centrés des README, images `https:` autorisées) ; bouton « Formater » en mode source (JSON natif, Prettier dans un worker pour JS/TS/CSS/HTML/YAML…), affichage seulement.

## Phase 4 — Piloter Claude depuis la barre de prompt

Plan détaillé (1er déc. 2026). Contrat : `src/shared/runner.ts` + `src/shared/ipc.ts`.

**Décisions** :
- Un run = une `query()` du SDK en mode streaming par session pilotée, gardée vivante entre deux
  tours, fermée après inactivité (la session redevient libre pour le terminal) et en quittant.
- La conversation vient toujours du JSONL (même chemin que les sessions du terminal). Le run n'y
  ajoute que ce qui n'est pas encore écrit : le prompt parti (`pendingPrompt`, masqué par `uuid`) et
  la réponse en cours (`tail`, masquée bloc par bloc via `turn.writtenBlocks`). Un seul rendu.
- File d'attente tenue par le main (elle survit au changement de session) ; Stop = `interrupt()`.
- Préférences (mode par projet, modèle, effort, brouillons, historique) : `localStorage` de la
  fenêtre (persisté dans le dossier de l'app), pas de fichier à gérer côté main.
- Les tests qui lancent un vrai Claude ne tournent que sur demande (`WALLY_E2E_REAL=1`), en haiku,
  avec un `CLAUDE_CONFIG_DIR` temporaire (quota de Noah).

**Main** (`src/main/runner/`) :
- [x] `RunnerService` : démarrer (nouvelle session avec `sessionId` imposé + dossier choisi) ou
  reprendre (`resume` + `cwd` de la session), envoyer, streaming (`includePartialMessages`) → `tail`,
  `pendingPrompt`, activité, jetons, Stop, fermeture sur inactivité et en quittant, sans SIGKILL.
- [x] Options comme au terminal : CLI de Noah, `settingSources` user/project/local (CLAUDE.md, hooks,
  agents, skills, MCP) (83), thinking résumé, `forwardSubagentText`, `perTaskStopAffordance`,
  `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`, environnement nettoyé des variables `CLAUDE*` héritées.
- [x] Verrou : refus d'envoyer dans une session tenue par le terminal ou un autre programme (spec §5).
- [x] Demandes : `canUseTool` → permission (titre, `decisionReason`, Toujours = `suggestions`),
  AskUserQuestion (réponses dans `updatedInput`), ExitPlanMode (approuver / approuver en
  acceptEdits / continuer à planifier) ; aucune limite de temps.
- [x] Réglages en direct : `setModel`, `setPermissionMode`, effort ; catalogue modèles + commandes `/`
  par dossier ; contexte (`getContextUsage`) et limites d'usage (`rate_limit_event`).
- [x] File d'attente : prompts tapés pendant un tour, envoyés un par un à la fin du tour, retirables.

**Fenêtre** :
- [x] Barre de prompt : envoi ↵ / ⇧↵, modèle + effort (32), mode avec ⇧Tab (31, mémorisé par
  projet), pièces jointes coller / déposer / choisir (34), `@` fichiers (35), `/` commandes (36),
  file d'attente (38), historique ↑/↓ (48), brouillon par session (49), Stop + Échap (37).
- [x] Demandes au-dessus de la barre : permission Autoriser / Refuser (avec consigne) / Toujours (27),
  questions (28), plan (30) ; action hors projet signalée.
- [x] Jauge de contexte et d'usage (45), indicateur d'activité avec chrono et jetons (47).
- [x] Nouvelle session : bouton + ⌘N, choix du dossier (récents ou sélecteur), session brouillon
  jusqu'au premier envoi.
- [x] Le direct dans le chat : prompt envoyé et réponse en cours affichés tout de suite, relayés par
  le JSONL sans saut.

**Preuves** :
- [x] Tests unitaires du runner sur un double qui rejoue une séquence réelle enregistrée.
- [x] e2e réel (`WALLY_E2E_REAL=1`) : nouvelle session, streaming, permission, question, Stop, reprise.
- [x] Preuve réelle (1er déc.) : session créée dans l'app, tour joué au terminal (`claude -p --resume`)
  pendant que Wally est au repos, puis reprise dans Wally avec ce tour ; permission laissée 200 s en
  attente puis autorisée ; avec la vraie config de Noah, CLAUDE.md global lu, 123 commandes `/`
  (skills compris), défauts opus / medium / auto. Session jetable supprimée ensuite.

## Phase 5 — Sous-agents

Plan détaillé (1er déc. 2026), validé par Noah : toute la phase d'une traite, une validation finale.
Exécution : `epcc-dev` code chaque tâche, vérification par la session principale, `epcc-reviewer`
(3 tours max), un commit par tâche après APPROVED.

**État de départ** : `Conversation.agents` (map plate par `toolUseId`) construite par
`src/main/sessions/transcript.ts` + `subagents.ts`, rendu récursif AgentCard → NestedItems → AgentCard,
`fs.watch` récursif sur `subagents/`. Manques : `run.ts` jette les messages à `parent_tool_use_id` et
tous les `task_*` ; `background_tasks_changed` n'est qu'un compteur privé ; `RunState` ne dit rien des
tâches ; aucun `stopTask` ; statut `unknown` affiché « Terminé » ; bug : `cleanAgentResultText` retire
`<usage>` avant que la fenêtre le lise (et la clé réelle est `subagent_tokens`) ; la notification d'un
Bash de fond devient une `notice` au lieu d'aller sur sa carte.

**Décisions** :
- **Le contenu des agents vient des fichiers** (`subagents/agent-<id>.jsonl` relus par le watcher, même
  chemin que les sessions du terminal) ; le flux du SDK ne sert qu'aux `task_*`,
  `background_tasks_changed` (état complet, à remplacer) et à `stopTask`. Raisons : le direct d'un
  sous-agent arrive par bloc, jamais mot à mot (H3), et le CLI écrit les fichiers au même rythme (H2) ;
  le rechargement de la fenêtre marche sans état en mémoire ; un seul rendu app/terminal ; le prompt
  d'un agent de fond n'est que dans le fichier. Garde-fou mesuré en tâche 1 : si le délai flux →
  fichier dépasse 1 s (p95) ou si la relecture coûte trop, repli « A minimal » (partie non écrite des
  agents en cours dans `RunState`, `writtenBlocks` par agent).
- **Panneau Agents** dans la colonne de droite (bascule « Fichiers | Agents (n) », ~380 px) : arbre par
  parent, En cours / Terminés, clic → fil complet dans le panneau (retour ←) ; le chat reste visible.
- **Carte** : chrono en direct, outils/jetons, En cours / Terminé / Arrêté / Interrompu (`unknown` hors
  run vivant), Arrêter (run de Wally), lien vers le panneau.
- **Bandeau des tâches de fond** au-dessus de la barre (runs de Wally) : puces (agent ou Bash, chrono,
  ×), « Tout arrêter » = `interrupt()` si un tour tourne puis `stopTask` sur chaque tâche. Échap / Stop
  restent « le tour seulement », comme au terminal.
- Après `close()`/`abort()` (aucun événement) : `finish()` passe les tâches à `stopped`, puis les
  fichiers font foi (`meta` sans `finished` + registre vide → « Interrompu »).
- Types : `AgentNode += parentToolUseId?, background, startedAt?, endedAt?, usage?, report?` ;
  `ToolCall += completion?` (fin d'une tâche de fond) ; `RunTask` + `RunState.tasks` ; IPC
  `stopTask(sessionId, taskId)`, `stopAllTasks(sessionId)`.

**Tâches** :
- [x] 1. **Mesures et séquences réelles** — `spikes/p4-runner/record.mjs` + `reduce.mjs` (garder `task_*`
  et messages à `parent_tool_use_id`), `spikes/p5-agents/RESULTAT.md`, fixtures
  `tests/fixtures/runner/{agents,arret}.json` + session `agents` dans `tests/fixtures/claude-home`.
  Scénario `agents` : 2 agents en parallèle (A `echo alpha` ; B lance un agent de niveau 2 `echo beta`),
  puis un agent de fond (`echo gamma`), réponse FIN. Scénario `arret` : agent de fond en boucle →
  `stopTask` dès 3 ticks ; Bash de fond + agent au premier plan → `interrupt()` + `stopTask` du Bash ;
  agent de fond puis `close()` → aucun événement, instantané des `.meta.json`. Mesures : délai flux →
  fichier par `uuid` (p95 < 1 s) ; relecture avec 3 agents en parallèle (< 150 ms, p99 boucle < 50 ms).
  → Fait (`spikes/p5-agents/RESULTAT.md`) : **décision B confirmée** (p95 flux → fichier 138 ms). Notes pour la suite :
  - M2 ORANGE : une session à 87 Mo de sous-agents relit en 224 ms (p99 boucle 85 ms) → **cache des sous-agents requis** en tâche 2.
  - Un `run_in_background` omis = agent **de fond** pour ce CLI : le statut « de fond » se lit dans
    `task_started.is_backgrounded` / `meta.requestShape`, jamais dans `input.run_in_background === true`
    (à corriger en tâche 4 : `AgentCard.tsx:69`, `cards.tsx:290`).
  - Un agent au premier plan coupé par `interrupt()` est tué (`task_updated killed`, notification `stopped`) mais son
    meta n'a ni `finished` ni `stoppedByUser` : l'arrêt se lit dans le flux ou dans la dernière ligne du fichier
    (« [Request interrupted by user for tool use] ») — à exploiter en tâches 2 et 3.
  - Un agent de fond peut tout envoyer avant OU après le `result` du tour : le réducteur ne dépend pas de l'ordre.
  - Rejeu de `arret.json` : `stopTask(Bash)` est enregistré avant les événements causés par `interrupt()` → se
    synchroniser sur `stopTask`. Après `close()`, une boucle peut encore écrire ~2 s : « figé » se constate après ≥ 6 s.
- [x] 2. **Modèle lu dans les fichiers** — `model.ts`, `transcript.ts` (usage avant nettoyage, `<result>`
  → `report`, parent, fond, début/fin, notification de Bash de fond → `call.completion`,
  `isQueuedCommand`), `subagents.ts` (cache par taille/mtime si la mesure l'exige), `chat/lib/tools.ts`.
  Vérif : `transcript.test.ts` sur la fixture.
- [x] 3. **Tâches dans le runner** — `shared/runner.ts`, `main/runner/tasks.ts` (réducteur pur), `run.ts`
  (`tasks`, `quiet`/`scheduleIdle` sur `tasks`, `finish()`, `stopTask`, `stopAll`), `service.ts`, IPC,
  preload, `replay.ts`. Vérif : `runner.test.ts` rejoue `agents.json` et `arret.json`.
- [x] 4. **Direct sur les cartes** — `state/live.ts` (`withLiveAgents`), `chat/context.tsx`,
  `AgentCard.tsx`, carte de Bash (fin de tâche de fond), demandes (agent demandeur), `chat/sample.ts`.
  Vérif : `live.test.ts`, bacs à sable, captures.
- [x] 5. **Panneau Agents** — `components/AgentsPanel.tsx` (+ lib pure de l'arbre), `FilesPanel.tsx`,
  `App.tsx`. Vérif : tests de l'arbre, e2e sur fixture.
- [x] 6. **Bandeau des tâches de fond** — `composer/StatusStrip.tsx`, `ComposerBar.tsx`, bac à sable
  `?s=tasks`. Vérif : bac à sable + captures.
- [x] 7. **Preuves et documents** — `tests/e2e/agents.spec.ts` (fixture) ; `tests/e2e/agents.real.spec.ts`
  (`WALLY_E2E_REAL=1`, haiku : agent de fond + agent court, bandeau, `win.reload()` → même relevé,
  Arrêter → « Arrêté » < 3 s et ticks figés, `close` puis relance → « Interrompu ») ; preuve manuelle
  dans `Wally.app` avec la vraie config (agents parallèles, imbriqué, fond arrêté à la main, rechargement
  en plein run ; session jetable supprimée) ; `npm run package` ; Review, `spec.md` §6, `LESSONS.md`.

**Hors périmètre** : avertissement en quittant avec des agents vivants ; bandeau pour les sessions du
terminal ; `agentProgressSummaries` (quota).

**Écart d'exécution** (demande de Noah en cours de phase : « gagne un maximum de temps… fais toutes les
tâches d'un coup et review à la fin ») : après la tâche 1, les tâches 3 et 4-6 ont été faites en
parallèle, la tâche 2 relue seule, puis une review globale ; un seul commit pour les tâches 2 à 7.

## Phase 6 — Finitions et livraison

Plan validé par Noah (1er déc. 2026). Choix : icône dessinée par Claude (pistes à choisir) ;
notifications seulement quand Wally n'est pas au premier plan ; points « ouverts » des phases 3-5 qui se
voient à l'usage inclus. Rythme : lots en parallèle par zone de fichiers, une review globale à la fin.
**Contrainte** : ne jamais partager le dossier de données de la vraie Wally (tests) ; pas de
`npm run package` ni d'installation tant que Noah a une session ouverte dans l'app.

**Contrats partagés** : `AppSettings { notifications, openAtLogin }` (`getAppSettings`,
`setAppSettings`, persistés dans `<userData>/settings.json`, `openAtLogin` via `setLoginItemSettings`) ;
`EVENTS.selectSession` (main → fenêtre, clic sur une notification) ; `MenuCommand += 'open-settings' |
'open-palette'` (⌘, et ⌘K dans le menu).

- [x] **Lot 0 — isolation des tests** : `WALLY_USER_DATA` → `app.setPath('userData')` (`src/main/index.ts`),
  `tests/e2e/isolated.ts` (`isolatedEnv`) dans les 5 specs. Vérifié : `Local Storage` créé dans les
  dossiers temporaires, 4 e2e verts pendant que la vraie Wally tourne.
- [x] **Lot A — main** : notifications (`src/main/notify.ts` : « Claude attend ta réponse » / « Claude a
  fini », runs de Wally et sessions du terminal, seulement sans fenêtre focalisée, clic → session,
  pastille du Dock = sessions en attente), réglages (`src/main/settings.ts`), menu ⌘, / ⌘K,
  `requestSingleInstanceLock`.
- [x] **Lot B — fenêtre** : palette ⌘K (actions, sessions dont contenu, fichiers du projet), écran
  Réglages (notifications, démarrage, sessions automatiques, diagnostic), `EVENTS.selectSession`.
- [x] **Lot C — performance et ouverts** : mesures (ouverture de la plus longue session < 500 ms, liste
  < 300 ms, mémoire au repos, re-rendus pendant un run) puis correctifs (`useNow` partagé, contexte des
  contrôles scindé, `BashCard` et lignes de liste mémoïsées) ; agent relancé par `SendMessage` ;
  `@"chemin avec espaces"` ; file d'attente rendue à la barre quand un run tombe.
- [x] **Lot D — icône** : 3 pistes SVG (`docs/icone/pistes.html`) → choix de Noah → `build/icon.icns`,
  `electron-builder.yml`, icône du Dock en dev.
- [x] **Lot E — preuves et livraison** : e2e fixture (palette, Réglages, notification) ; e2e réel ciblé
  (arrêt d'un agent au premier plan, mention `@"…"`) ; review globale ; quand Noah a fermé Wally :
  paquet + `/Applications` (`npm run install-app`) ; recette finale avec Noah ; ligne de Wally dans
  `~/app-idea/README.md` ; Review, `LESSONS.md`.
  - Fait : e2e fixture `palette.spec.ts` (palette, Mode via la palette, renommage, Réglages, notification
    cliquée) ; e2e réel arrêt d'un agent au premier plan (« Arrêté » en 44 ms, ticks figés, aucun survivant)
    et `@"…"` lu par le CLI ; review globale (main + fenêtre) APPROVED ; README et LESSONS à jour.
  - Installée dans `/Applications/Wally.app` (`npm run install-app`, icône Paravent) ; recette finale de Noah :
    « c'est parfait », aucun écart.

## Fait

- [x] **Renommage par double-clic / clic droit (1.4.0) et mode shell `!commande` (1.5.0)** — 7 déc. 2026 (restes dans le plan « Mode shell et renommage »)
- [x] **Steer (1.2.0) et Épingles (1.3.0)** : ⌘↵ glisse un message dans le tour en cours ; sessions épinglées en tête de liste ; release automatique par GitHub Action — 7 déc. 2026 (restes dans le plan « Steer et Épingles »)
- [x] **Mise à jour automatique de Wally** : release GitHub par script, détection, téléchargement + remplacement de l'app, IPC + planification, bannière / ⌘K / Réglages — 6 déc. 2026 (Review ci-dessous)
- [x] **`/clear` dans la barre de prompt garde l'onglet** : le run adopte le nouvel id de session, l'onglet le suit, la nouvelle session reprend le titre de l'ancienne qui part aux archives — 4 déc. 2026 (Review en fin de fichier)
- [x] **Linky dans Wally** : publier, mettre à jour et retirer une page depuis la colonne Fichiers, les liens du chat, les onglets et ⌘K ; CLI `linky --json` — 3 déc. 2026 (Review ci-dessous, plan détaillé en fin de fichier)
- [x] Dépôt public `ndaen/wally` : README (anglais) avec captures de démo, licence MIT, audit de confidentialité (prompt système retiré des fixtures, empreinte de config retirée des spikes, réglages perso hors dépôt), CLI cherché aux emplacements courants ; historique neuf (l'historique de développement reste en local dans `archive/dev-history`) — 1er déc. 2026
- [x] **v1 livrée** : Wally installée dans `/Applications`, recette finale de Noah sans écart (« c'est parfait ») — 1er déc. 2026
- [x] Phase 6 terminée : palette ⌘K, notifications du bureau, Réglages, instance unique, perf, points ouverts des phases 3-5, icône Paravent, installation ; 472 tests unitaires + 6 e2e (+ 3 e2e réels sur demande) — 1er déc. 2026
- [x] Phase 5 terminée : sous-agents en direct (cartes, panneau Agents, bandeau des tâches de fond), arrêt réel d'un agent ou de tout, contenu lu dans les fichiers ; 436 tests unitaires + 4 e2e (+ 2 e2e réels sur demande), prouvée en réel (dont la vraie config), validée par Noah sur un vrai projet (« c'est vraiment cool ») — 1er déc. 2026
- [x] Phase 4 terminée : runner sur l'Agent SDK, barre de prompt complète, demandes de Claude, direct dans le chat, nouvelle session ; 388 tests unitaires + 3 e2e (+ 1 e2e réel sur demande), prouvée en réel, validée par Noah sur un vrai projet — 1er déc. 2026
- [x] Phase 3 terminée : arborescence, onglets, visionneuse (source, aperçu, diff), aperçu rapide, changements Git, 274 tests unitaires + 3 e2e, vérifiée sur les vraies sessions et dans `Wally.app` — 1er déc. 2026
- [x] Phase 2 terminée : vraies sessions lues, chat rendu, direct sur les sessions du terminal, 159 tests unitaires + 2 e2e sur fixtures — 30 nov. 2026
- [x] Phase 1 terminée : squelette Electron fidèle à la maquette, `Wally.app` lancée depuis le Dock avec le token — 30 nov. 2026
- [x] Phase 0 terminée : H1-H7 vérifiées en réel, verdicts dans `spec.md` §7 — 30 nov. 2026
- [x] Plan v1 validé par Noah — 30 nov. 2026
- [x] Spec v1 validée (`docs/spec.md`), inventaire CloudCLI, maquette — 30 nov. 2026
- [x] Remise à zéro du dossier : ancien code archivé dans `archive/v0`, template app-boilerplate + BMAD v7 — 30 nov. 2026

## Review

### Mise à jour automatique de Wally (6 déc. 2026)
- **Livré** : `scripts/release.sh` (`npm run release`), `Updater` (détection GitHub Releases, téléchargement, contrôle `Info.plist`, script de remplacement détaché), IPC `getUpdateState`/`checkForUpdate`/`installUpdate` + événement `updateState`, planification (30 s puis 6 h), bannière, actions ⌘K, ligne Réglages, e2e `update.spec.ts`.
- **Écarté** : `electron-updater` (signature ad hoc), signature/notarisation, canal bêta, mises à jour différentielles, Intel.
- **Ouvert** : première vraie release v0.1.0 = premier test du chemin de publication ; progression non testée en e2e ; état `error` persistant après détection sans nouveauté ; « Mettre à jour Wally » en fin de liste ⌘K ; pas de « Plus tard » sur la bannière « prête » ; `role=status` verbeux ; course `cleanup()`/`download()`. Détail dans `docs/LESSONS.md`.

### Linky dans Wally (3 déc. 2026)
- **Livré** : CLI `linky --json` (repo linky), service `LinkyService` dans le main (délais, groupe de
  processus), modal de publication (durée, mot de passe généré, domaine, SPA, dossier de la page), pages
  déjà en ligne avec « Mettre à jour » et « Retirer » (confirmation), menu natif au clic droit (arbre,
  recherche, changements Git, liens du chat), bouton dans l'onglet, ⌘K. Facultatif : sans CLI, rien.
- **Preuves** : tests unitaires et 4 e2e Linky (faux CLI), preuves réelles sous le PATH du Dock
  (publication 1 h + mot de passe, mise à jour v1→v2, retrait, URL en 404). Le clic dans le vrai menu
  natif n'est pas automatisable : vérifié par Noah en `npm run dev`.
- **Écarté** : choisir son mot de passe (visible dans `ps`), liste complète des pages et gestion des
  domaines dans Wally, Échap qui désarme la confirmation, `aria-live` permanent.
- **Ouvert** : `ENOTEMPTY` au `rmSync` des `afterEach` e2e et tests `files/service`, `sessions/service`
  instables sous forte charge ; `ls --json` casse sur un chemin avec tabulation (linky).

### Phase 6 (1er déc. 2026)

**Livré** : tests isolés du dossier de données de la vraie Wally (et dev dans `Wally-dev`) ; notifications
du bureau (attend ta réponse / a fini / s’est arrêté, runs de Wally et sessions du terminal, seulement hors
premier plan, clic → session même fenêtre fermée, pastille du Dock), Réglages (⌘,), instance unique ;
palette ⌘K (actions dont Mode / Modèle / Effort, sessions par titre et contenu, fichiers) ; perf (minuteur
partagé, tâches du run dans un store : seule la carte concernée se redessine) ; agent relancé par
`SendMessage` vu « En cours » ; mentions `@"…"` ; file d'attente rendue à la barre quand un run tombe ;
icône « Paravent » (`build/icon.icns`) ; `npm run install-app`. Mesures : plus longue session ouverte en
335 ms (texte 490 ms), liste 160-250 ms, ~460 Mo au repos sans fuite.

**Ouvert** : `lastPushed` (`JSON.stringify` ~45 ms par relecture d'une très grosse session) gardé ; commande
du menu vers une fenêtre en cours de chargement (meilleur effort) ; fichiers joints non rendus avec la file
d'un run tombé (le texte seulement).

### Phase 5 (1er déc. 2026)

**Livré** : mesures et séquences réelles (`spikes/p5-agents/`, fixtures `runner/{agents,arret}.json`,
session `agentsMulti`) ; modèle des agents lu dans les fichiers (parent, fond, chrono, usage, rapport,
fin des tâches de fond sur leur carte, notifications des fils d'agents, relance par `SendMessage`, cache des
sous-agents : 224 → 60 ms sur la plus grosse session) ; tâches dans le runner (`RunState.tasks`, réducteur
indépendant de l'ordre, `stopTask` / `stopAllTasks`) ; cartes vivantes (chrono, usage, En cours / Terminé /
Arrêté / Interrompu, Arrêter) ; panneau Agents dans la colonne de droite ; bandeau des tâches de fond avec
« Tout arrêter ». Preuves : e2e réel (rechargement en plein run : cartes revenues en 322 ms ; Arrêter →
« Arrêté » en 31 ms, ticks figés, aucun survivant ; fermeture puis relance → « Interrompu ») et preuve avec
la vraie config (4 agents dont un imbriqué, rechargement, arrêt depuis le bandeau en 48 ms ; session
jetable supprimée). Coût : ~10 sessions haiku au total.

**Corrigé à la review** : agent relancé par `SendMessage` mal relu (rapport du 1er passage) puis affiché en
double dans le direct ; notifications perdues dans les fichiers de sous-agents ; double statut sur la carte
d'un Bash de fond ; `flex` et `hidden` sur un même élément.

**Écarté** : contenu des agents par le flux du SDK (le fichier arrive ~0,1 s après, un seul chemin suffit) ;
`agentProgressSummaries` (quota) ; avertissement en quittant avec des agents vivants.

**Ouvert** :
- Pendant une relance par `SendMessage`, l'agent reste « Terminé » (rapport précédent) jusqu'à la nouvelle
  notification si le CLI ne remet pas `meta.finished` à zéro (non vérifié en réel).
- `stopTask` sur un agent au PREMIER PLAN (bouton Arrêter de sa carte) pas mesuré en réel (seulement fond et Bash).
- Preuve vraie config : une capture prise juste après le rechargement montrait le chat vide ; non reproduit
  ensuite (chat revenu en 0,3 à 0,7 s) : à surveiller pendant un run lourd.
- Bandeau des tâches pour les sessions du terminal (lecture seule).
- Un test unitaire a échoué une fois sous charge (agents en parallèle), sans se reproduire : à surveiller.

### Phase 4 (1er déc. 2026)

**Livré** : contrat `src/shared/runner.ts` ; `src/main/runner/` (une `query()` streaming par session,
demandes sans délai, file d'attente, catalogue par sonde sans hooks ni MCP, fermeture après 10 min
de repos) ; `src/renderer/src/composer/` (barre, cartes de demandes, activité, jauge ; bac à sable
`composer-sandbox.html`) ; `state/live.ts` (le direct fondu bloc par bloc dans la conversation du
JSONL) ; nouvelle session (« + », ⌘N). Coût des preuves : ~30 tours haiku en tout.

**Corrigé à l'intégration** :
- Un processus de Wally au repos gardait un historique périmé si le terminal reprenait la session :
  il se ferme dès que le registre montre un autre détenteur, et un envoi vérifie d'abord que le
  dernier message du JSONL lui est connu (sinon nouvelle reprise).
- Nouvelle session invisible dans la liste quand `projects/` n'existait pas : le runner l'annonce.
- La liste ne suivait plus le bas pendant une réponse longue : collée au bas tant qu'on ne remonte pas.

**Ouvert** :
- `@"chemin avec espaces"` : pas vérifié en réel que le CLI lit la forme entre guillemets.
- Une commande `/` envoyée depuis la barre : son `pendingPrompt` peut rester affiché jusqu'au tour
  suivant si le CLI n'écrit pas notre uuid (non vérifié).
- Catalogue de la sonde sans les commandes des serveurs MCP ; file d'attente perdue si le run tombe.
- Les sauts de ligne simples d'une réponse sont fusionnés par le Markdown (comme en phase 2).

### Phase 3 (1er déc. 2026)

**Livré** : contrat (`src/shared/files.ts`), `src/main/files/` (liste, lecture, recherche floue sur
la liste de ripgrep, `git status` sans verrou, diff HEAD ↔ disque, suivi `fs.watch` regroupé),
protocole `wally-file:` (images et PDF seulement), visionneuse `src/renderer/src/viewer/` (bac à
sable : `npm run sandbox`), colonne Fichiers, onglets par session, aperçu rapide, menu.
Mesures réelles : dossier listé en 5 à 11 ms, statut Git de wally en 9 ms, recherche 0,3 ms une
fois la liste en cache (home : coupée à 50 000 fichiers en ~300 ms), arbre affiché ~0,5 s après la
fenêtre. Cubby : 102 changements, coloration Swift, saut de ligne depuis le chat.

**Écarté** : pdf.js (le lecteur intégré de Chromium marche dans le cadre `wally-file:`) ; ⌘F
global (il faut cliquer dans le fichier d'abord) ; une palette ⌘K complète (spec §4 « Divers »,
plus tard).

**Ouvert** :
- Un test unitaire a échoué deux fois sous forte charge (tests e2e lancés en même temps), puis
  plus jamais en 11 passages sous la même charge ; limite des tests portée à 15 s. À surveiller.
- Sur le home, la liste de recherche (50 000 fichiers) n'est pas toujours la même d'un lancement
  à l'autre (ripgrep parallèle) ; macOS peut demander l'accès à Documents / Bureau la première fois.
- Un fichier ouvert hors du dossier de la session n'est relu qu'en revenant sur son onglet.
- `git status --untracked-files=all` détaille chaque fichier d'un dossier non suivi (102 lignes
  sur cubby) : à regrouper par dossier si ça gêne.

---

## Plan terminé — Linky dans Wally (validé le 1er déc. 2026)

### Objectif

Publier un fichier HTML ou un dossier sur Linky depuis Wally : clic droit dans la colonne Fichiers
(et ⌘K, puis les liens `.html` du chat et les onglets), modal de réglages, URL copiée. Si le
chemin est déjà publié, « Mettre à jour » (`linky push`). Linky reste **facultatif** : sans la CLI,
rien n'apparaît (Wally est public, MIT).

### Contexte

**Décisions de Noah** : périmètre « publier + mettre à jour », plus « retirer une page » (ajouté le
2 déc. après la tâche 3 ; le reste de la gestion des pages reste hors de Wally) ; Wally lit une sortie `--json` ajoutée à la CLI `linky` ; la tâche 1 (CLI, repo
`~/app-idea/linky`) tourne en sous-agent **en parallèle** de la tâche 2 (Wally).

**Décisions de Claude**
- Mot de passe : **généré seulement** (`--lock` sans valeur). Un mot de passe choisi passerait en
  argument, visible dans `ps` : la règle de Linky l'interdit. Le mot de passe généré revient dans le JSON.
- Avec `--json`, la CLI ne touche pas au presse-papier ; Wally copie l'URL lui-même après la publication.
- Menu contextuel **natif** (`Menu.popup`), via un canal IPC générique `popupMenu` ; les e2e
  remplacent ce canal par `app.evaluate(({ ipcMain }) => …)`, comme `dialog.showOpenDialog` aujourd'hui.
- Publiable : un dossier, ou un fichier `.html` / `.htm`. Rien d'autre.
- Durée par défaut : 7 j (règle du skill Linky pour une démo).

**Contrat `--json` de la CLI** (tâche 1, lu par Wally en tâches 2-4). En mode `--json` : stdout ne
contient que le JSON (une ligne) en succès ; en échec, stdout est vide, le message (français) est sur
stderr et le code de sortie est non nul. `--json` est accepté à n'importe quelle position.
- `linky <cible> [--for d] [--lock] [--folder] [--spa] [--on domaine] --json` →
  `{"key","url","domain","target","files","expiresAt":<epoch s>|null,"password":<str>|null,"warnings":[<str>]}`
  (l'avertissement « fichiers voisins non publiés » passe dans `warnings`).
- `linky push <clé> --json` → `{"key","url","sent","removed","unchanged"}`.
- `linky ls --json` → `[{"key","url","domain","target","protected","expiresAt"|null,"views","online"}]`
  (mêmes effets de ménage que `ls` en texte ; `online:false` si l'API du domaine ne répond pas).
- `linky domain ls --json` → `[{"domain","default"}]` (local, sans réseau).
- Corrige au passage `push` : aujourd'hui `echo "$(api push …)"` rend 0 quand l'API échoue.

**Pièges relevés à l'exploration**
- Repo linky : travail en cours **non commité** dans `worker/` et `docs/TODO.md` (autre chantier). On ne
  touche que `linky`, `hosted.py` si besoin, `Tests/test_cli_hosted.py`, `README.md` ; on ne commit que
  ceux-là. Les tests CLI lancent le `worker/` local (avec ce travail en cours) : un échec venant de
  `worker/` se signale, il ne se corrige pas.
- Bash 3.2, `set -euo pipefail`, JSON par `python3` (LESSONS de linky) ; app lancée du Dock = PATH
  minimal → `/usr/bin/python3` 3.9 : HTTPS jamais essayé avec, à prouver en réel (tâche 2).
- `linky ls` n'est pas en lecture seule (oublie les pages disparues, supprime les échues) et peut
  durer (60 s d'attente par domaine injoignable) : la modal ne l'attend pas pour publier.
- Wally : `run()` (`src/main/files/exec.ts`) jette stderr → ajouter la capture en option.
  Aucun menu contextuel dans l'app aujourd'hui.

**À réutiliser (Wally)**
- Trouver un binaire facultatif : `findGit` / `isExecutable` (`src/main/files/git.ts:27-53`).
- Lancer : `run()` (`src/main/files/exec.ts`), arrêt dans `will-quit` (`src/main/index.ts:260`).
- IPC : `WallyInvokeApi` + `INVOKE` (`src/shared/ipc.ts`), preload (`src/preload/index.ts`),
  `handlers` + validateurs `absolutePathArg` (`src/main/files/paths.ts:14`), `stringArg`,
  `booleanArg` (`src/main/index.ts:91-129`) ; erreurs `new Error('…')` + `ipcErrorMessage`.
- Modal : motif `<dialog>` de `SettingsDialog.tsx` ; `Row` (interrupteur), `ActionButton`,
  `CardInput` (`composer/parts.tsx`), `CopyButton` (`chat/ui.tsx:120`), `showFlash` (`App.tsx:72`).
- Fichiers : `TreeItem` (`FilesPanel.tsx:304-365`), résultats (`:438`), changements (`:516`).
- ⌘K : `paletteActions` (`App.tsx:316-383`), `root`, `activePath`.
- Chat / onglets : `FileLink` (`chat/ui.tsx:27-56`), `ChatActions` (`chat/context.tsx:19-29`),
  `actions` de `FileTabView` + `ToolbarButton` (`viewer/FileViewer.tsx:452`), `ChatPane.tsx:143-155`.
- Tests : vrais binaires dans des dossiers temporaires (`src/main/files/testing.ts`), aucun `vi.mock` ;
  e2e isolés (`tests/e2e/isolated.ts`), crochet d'environnement sur le modèle de `WALLY_CLAUDE_CLI`.

**Vérification (Wally)** : `export PATH=/opt/homebrew/bin:$PATH` puis `npm test`,
`npm run typecheck`, `./node_modules/.bin/biome check .`, `npm run test:e2e`.
**Vérification (linky)** : `bash -n linky`, `python3 -m unittest discover -s Tests`.

### Tâches

- [x] **1. CLI `linky --json`** (repo `~/app-idea/linky`, sous-agent, en parallèle de la tâche 2)
  - `linky` (+ `hosted.py` si `push` doit rendre ses compteurs) : `--json` sur publier, `push`, `ls`,
    `domain ls` selon le contrat ; pas de `pbcopy` en `--json` ; code de sortie de `push` corrigé.
  - `Tests/test_cli_hosted.py` : un cas par commande en `--json` (JSON valide, champs, rien d'autre
    sur stdout), échec de `push` → code non nul ; `README.md` : l'option.
  - Vérif : `bash -n linky`, `python3 -m unittest discover -s Tests`, et `domain ls --json` sous
    `env -i HOME=$HOME PATH=/usr/bin:/bin:/usr/sbin:/sbin`.
  - Commit (repo linky, fichiers de la tâche seulement) : `feat: add json output to the cli`.
  - *Fait le 1er déc. 2026.* En plus du contrat : `--json` refusé (stderr, code 1) par les commandes qui
    ne le gèrent pas ; erreurs d'usage sur stderr en `--json` ; échéance calculée une seule fois (le JSON
    était faux d'une seconde dans ~30 % des publications). `CLAUDE.md` de linky mentionne `--json`.
    Ouvert (rare) : un chemin avec tabulation casse `ls --json` ; `domains.json` illisible → trace Python.

- [x] **2. Service Linky dans le main** (Wally)
  - `src/shared/linky.ts` : types (`LinkyInfo`, `LinkyPage`, `LinkyPublishRequest` {path, duration
    `'1h'|'24h'|'7d'|'never'`, lock, folder, spa, domain}, `LinkyPublished`, `LinkyPushed`).
  - `src/main/files/exec.ts` : option de capture de stderr (rétrocompatible pour `git.ts`).
  - `src/main/linky.ts` (pur Node) : `linkyCandidates` (`WALLY_LINKY_CLI`, `~/.local/bin/linky`,
    `/opt/homebrew/bin/linky`, `/usr/local/bin/linky`), `findLinky()` → `null` si absent ;
    `LinkyService` : `info()` (domain ls), `pagesFor(path)` (ls, filtré sur le `realpath` du chemin,
    NFC), `publish(req)`, `push(key)` ; env `LINKY_NO_COPY=1` ; délais (10 s / 3 min / 10 min) ;
    erreurs = dernière ligne de stderr ; `stop()` branché dans `will-quit`.
  - IPC : `getLinky`, `linkyPagesFor`, `linkyPublish`, `linkyPush` ; validation dans le main
    (chemin absolu publiable, durée connue, domaine connu, clé `^[0-9a-f]{8}$`).
  - Tests : `src/main/linky.test.ts` avec un faux `linky` (script bash dans un dossier temporaire qui
    note ses arguments et rend un JSON) : arguments construits, JSON lu, erreur stderr → message,
    délai dépassé, CLI absente → `null`. Test réel sauté sans linky : `domain ls --json` et
    `ls --json` sous PATH minimal (preuve de `/usr/bin/python3` en HTTPS).
  - Commit : `feat: add linky service in the main process`.
  - *Fait le 1er déc. 2026.* Écarts et décisions : le domaine est vérifié par sa forme dans le main (la
    CLI refuse un domaine non branché) ; `run()` a une option `group` : `linky` (bash qui lance
    `python3`) tourne dans son propre groupe de processus, tué d'un bloc (délai, `will-quit`). Preuve
    réelle sous le PATH du Dock : 6 pages lues, toutes en ligne (`/usr/bin/python3` 3.9 en HTTPS).
    **Pour la tâche 3** : `WALLY_LINKY_CLI` vide = pas de Linky ; le poser par défaut dans
    `tests/e2e/isolated.ts`, sinon les e2e verraient le Linky de Noah (palette, menus).
    Ouvert : l'e2e `palette.spec.ts` échoue parfois (`ENOTEMPTY` au `rmSync` de l'`afterEach`), antérieur.

- [x] **3. Publier depuis la colonne Fichiers et ⌘K** (Wally)
  - IPC `popupMenu(items) → id | null` (`Menu.popup`, attention à l'ordre clic / fermeture).
  - `FilesPanel.tsx` : clic droit sur une ligne de l'arbre (racine comprise), un résultat de
    recherche, un changement Git (pas un fichier supprimé) → « Publier avec Linky… » si publiable.
  - ⌘K : « Publier le fichier avec Linky » (onglet actif publiable), « Publier le projet avec Linky ».
  - `components/LinkyDialog.tsx` : cible ; pages déjà en ligne pour ce chemin (URL, vues, échéance,
    cadenas, « Mettre à jour ») chargées sans bloquer ; durée (1 h / 24 h / 7 j / Jamais), mot de
    passe généré, domaine (si plusieurs), SPA (dossier), « Publier tout le dossier de la page »
    (fichier) ; résultat : URL copiée, Copier, Ouvrir, mot de passe affiché une fois, avertissements ;
    erreurs en pied. Logique pure dans `src/renderer/src/lib/linky.ts` (+ test).
  - e2e `tests/e2e/linky.spec.ts` : faux CLI (`WALLY_LINKY_CLI`), `popupMenu` remplacé ; publier
    puis mettre à jour ; sans CLI, ni menu ni action ⌘K. Captures dans `.claude/screenshots/playwright/`.
  - Preuve réelle dans l'app : page jetable publiée (`1 h`, mot de passe), ouverte, mise à jour, puis
    `linky rm <clé>`.
  - Commit : `feat: publish files with linky from the files column`.
  - *Fait le 2 déc. 2026.* Écarts et décisions :
    - Pendant un envoi, la modal ne se ferme pas (rien ne l'annule ; le mot de passe ne se montre
      qu'une fois) : Échap est arrêtée au `keydown`, en capture sur `window` (voir LESSONS). Tant que
      la modal Linky est ouverte, `runCommand` ignore tout (⌘K, ⌘,, ⌘W…).
    - L'URL est copiée par le main (`copyUrl` dans `src/main/index.ts`, `clipboard` d'Electron), pas
      par `navigator.clipboard`, qui échoue si l'on a changé d'app pendant l'envoi.
    - « Publier » a le focus par `ref` après `showModal()` (Entrée publie) ; `ActionButton` accepte
      `ref` ; `Row` (interrupteur) est exporté de `SettingsDialog.tsx`.
    - Repo linky, commit `30629a5` (`linky` seul) : `list()` relevait l'état distant avant les pages
      locales, donc une page publiée pendant un `ls` (la modal en lance un à l'ouverture) était
      oubliée, encore en ligne mais inconnue de `push`/`rm`.
    - `src/main/linky.test.ts` : les délais de 300 ms sont réservés au test « délai dépassé » (le
      test de publication échouait sous forte charge).
    - Preuve réelle (PATH du Dock, sans `WALLY_LINKY_CLI`, `~/.local/bin/linky` trouvé seul) : publiée
      1 h + mot de passe, URL au presse-papier, protégée puis lisible, v1 → v2 par « Mettre à jour »,
      `linky rm`. Le clic dans le vrai menu natif n'a pas pu être automatisé (accessibilité
      désactivée) : vérifié par Noah en `npm run dev`.
    - Tests de linky : `/opt/homebrew/bin` en tête du PATH, sinon le node x86 de `/usr/local` fait
      échouer la migration wrangler du `setUpClass`.
    - Ouvert : sous forte charge, `ENOTEMPTY` au `rmSync` d'un `afterEach` e2e (aussi `linky.spec.ts`)
      et `sessions/service.test.ts` « suit la conversation ouverte… » rouge une fois, non reproduits.
    - **Pour la tâche 4** : la liste « Déjà en ligne » est `OnlinePages` dans `LinkyDialog.tsx`
      (`busy` = la clé en cours, Échap tenue pendant) ; le faux CLI de `tests/e2e/linky.spec.ts`
      garde la dernière page publiée dans `$dir/pages.json`.

- [x] **4. Retirer une page** (repo linky, puis Wally) — demandé par Noah le 2 déc.
  - Repo linky : `remove()` gère `--json` → `{"key": "<clé>"}` seul sur stdout. Aujourd'hui `rm`
    n'appelle pas `no_json` et écrit son texte sur stdout même en `--json` (contrat cassé).
    `Tests/test_cli_hosted.py` : un cas `rm --json` ; `README.md` : la ligne du tableau `--json`.
    Commit linky (fichiers de la tâche seulement) : `feat: add json output to linky rm`.
  - Wally : `LinkyService.remove(key)` (`rm <clé> --json`, délai `publish`, réponse vérifiée), IPC
    `linkyRemove(key)` validé par `linkyKeyArg` ; test dans `src/main/linky.test.ts`.
  - `LinkyDialog` : bouton « Retirer » à côté de « Mettre à jour » (désactivé si le domaine est
    injoignable) ; 1er clic → confirmation sur place (« Retirer pour de bon ? »), 2e → retrait, la
    ligne disparaît, message « Page retirée : son adresse répond désormais 404. ».
  - e2e : le faux CLI gère `rm` (vide `pages.json`) ; retirer depuis « Déjà en ligne ».
  - Preuve réelle : page jetable publiée puis retirée depuis Wally, URL en 404, absente de `linky ls`.
  - Commit : `feat: remove published pages from the linky dialog`.
  - *Fait le 3 déc. 2026.* Écarts et décisions :
    - Repo linky : `rm` appelait déjà `no_json`, donc `rm --json` était refusé (et non « texte sur
      stdout » comme écrit plus haut). `rm` gère maintenant `--json` ; cas hors ligne testé (page gardée).
      Le `CLAUDE.md` de linky est dans le commit (sa liste `--json`).
    - Un double clic sur « Retirer » retirait sans confirmation (trouvé en review) : le retrait exige
      `e.detail < 2` ; l'e2e fait un `dblclick()`. `ActionButton` a une variante `danger`.
    - La ligne d'une page est le composant `PageRow` (confirmation = état local, annulée au `blur`).
    - Preuve réelle (PATH du Dock, sans `WALLY_LINKY_CLI`) : page jetable 1 h publiée par la CLI,
      retirée depuis Wally ; URL en 404, absente de `linky ls`. Le clic dans le menu natif : par Noah.
    - Non retenu (suggestions de la review) : Échap qui désarme la confirmation, `aria-label` « Retrait… »,
      `aria-live` permanent sur le pied de modal.
    - Ouvert : `ENOTEMPTY` au `rmSync` de l'`afterEach` e2e, ~1 fois sur 6 même sur « sans Linky » seul
      (`maxRetries` l'absorberait) ; tests `files/service` et `sessions/service` instables sous charge.

- [x] **5. Liens `.html` du chat et onglets, docs** (Wally)
  - `FileLink` : clic droit → même menu via `ChatActions` (chemin résolu comme `App.openPath`).
  - Onglet d'un fichier publiable : bouton « Publier » dans la barre d'outils (`actions`).
  - e2e étendu (clic droit sur un lien du chat) ; vérif réelle dans l'app.
  - Docs : README (anglais, intégration facultative), spec (« après la v1 »), Review du plan.
  - Commit : `feat: publish html files with linky from chat and tabs`.
  - *Fait le 3 déc. 2026.* Écarts et décisions :
    - Pas dans `ChatActions` (quatre fournisseurs à modifier) : un `FileMenuContext` unique, posé dans
      `App`, que `FileLink` lit ; `null` sans Linky, donc le lien n'écoute alors pas le clic droit. Le
      chemin vient de `ChatActions.resolve` (le même que `openFile`, y compris dans un aperçu Markdown
      où un lien relatif part du dossier du document), puis `absolutePath`.
    - Le bouton « Publier avec Linky… » de l'onglet ouvre la modal directement (pas de menu à un seul choix).
      Absent sur l'aperçu rapide.
    - e2e : un message de Claude avec deux liens est ajouté à la session de fixture ; un lien `.txt` ne
      déclenche aucun menu ; « sans Linky » vérifie aussi l'absence du bouton.
    - Ouvert : un raté de l'e2e de publication sous charge (titre de la modal encore « Publier » à 228),
      non reproduit.

## Review — `/clear` dans Wally (4 déc. 2026)

**Livré**
- Spike `spikes/clear/` : le SDK garde le même processus après `/clear` ; `conversation_reset` puis `init` avec le nouvel id.
- `Run.sessionId` mutable (adopté à `init`), `RunState.replaces` annoncé une seule fois ; `RunnerService` re-clé `runs`.
- Renderer : `useRuns(onReplaced)`, `App.followClear` (sélection + brouillon le temps que le JSONL soit listé).
- `RunnerService.carryOver` : la nouvelle session reprend le titre de l'ancienne, qui est archivée (réversible).
- Tests : `clear.test.ts`, `runs.test.ts`, e2e réel `tests/e2e/clear.real.spec.ts` (échoue sans le correctif).

**Écarté**
- Migration des onglets de fichiers vers la nouvelle session : elle repart à zéro, comme une conversation neuve.
- `/clear` tapé au terminal : le registre `~/.claude/sessions/` change de `sessionId`, mais Wally ne pilote pas ce processus ; non traité.

**Ouvert**
- Entrer `/clear` valide d'abord le menu des commandes (2ᵉ Entrée nécessaire) ; le texte devient « /clear /clear ».
- `carryOver` n'a pas de test unitaire (couvert par l'e2e réel).

## Export de la conversation en Markdown (inventaire 51 — autonome, 6 déc. 2026)

**Objectif** : exporter la conversation affichée en Markdown (messages, blocs de code, résumés d'outils ; pas de pensées), depuis ⌘K et un bouton de l'en-tête.

**Contexte** : modèle `Conversation` (`src/shared/model.ts`), résumés d'outils réutilisés de `chat/lib/tools.ts` (`toolTarget`, `toolState`, `stateLabel`).

- [x] **1. Export Markdown** (non commité, à la demande de Noah)
  - `src/renderer/src/lib/exportMarkdown.ts` (pur) + `exportMarkdown.test.ts` (7 cas).
  - IPC `saveText(nom, contenu)` : boîte d'enregistrement native (`showSaveDialog`), écriture UTF-8, `null` si annulé.
  - `App` : `exportConversation('save' | 'copy')` sur la conversation affichée (direct compris) ; actions ⌘K « Exporter la conversation en Markdown… » et « Copier la conversation en Markdown » ; `ChatPane` : bouton télécharger → menu natif (Enregistrer / Copier).
  - e2e `tests/e2e/palette.spec.ts` : ⌘K → copie → presse-papier relu côté main.

### Review — export Markdown
**Livré** : module pur testé, deux voies (fichier via dialogue natif, presse-papier), ⌘K et bouton d'en-tête.
**Écarté** : HTML et JSON (inventaire 51) ; résultats d'outils et pensées (volontairement absents) ; contenu des agents (une seule ligne par appel `Agent`).
**Review** : 1 tour, 3 points corrigés — statut réel des agents et Bash de fond (`agentDisplay`, `completion`), presse-papier de Noah restauré par l'e2e, voie « enregistrer » et bouton couverts par e2e (doublures du menu natif et de `showSaveDialog`).
**Ouvert** : texte non-code des lignes d'outil non échappé (`*`, `_`) ; la compaction ne garde que la 1ʳᵉ ligne du résumé (voulu) ; pas de puce dans le README ; pas de 2ᵉ passage du reviewer après corrections.

---

### Plan — Boutons « copier » et « ! » sur les commandes, version 1.5.2 (demande de Noah, 16 déc. 2026)

**Objectif** : livrer en **1.5.2** (correctif de confort, pas de nouvelle fonction du plan v2) : une commande affichée (code en ligne de type `npm run dev` ou bloc shell, dans le chat comme dans un `.md` ouvert en onglet) porte au survol deux boutons : copier dans le presse-papier, et pré-remplir la barre de prompt en `!commande` (jamais d'exécution directe).

**Décisions de Noah** : périmètre = **commandes seulement** (pas les noms de fichiers ni les identifiants) ; « ! » = **pré-remplir** la barre, sans exécuter ; boutons **au survol** (et au focus clavier).

**Contexte** : `src/renderer/src/chat/markdown/Markdown.tsx` (`code:` du Markdown, ~l.215, `INLINE_CODE` ; `Pre` → `CodeBlock`) sert le chat ET `viewer/MarkdownPreview.tsx`. `CodeBlock.tsx` a déjà un `CopyButton` (`chat/ui.tsx`). Barre de prompt : `composer/ComposerBar.tsx` (`shellInput`, brouillon `text`, `onQueueRestored(draftKey, …)` dans `composer/lib/queueRestore.ts` = modèle de bus d'événements) ; une seule `ComposerBar` est montée (`key={draftKey}` dans `PromptArea.tsx`), donc un bus module sans clé suffit, y compris depuis le viewer. Sandboxes : `npm run sandbox`. LESSONS : pas d'`innerHTML`, `navigator.clipboard` déjà employé.

**Tâches** :
- [x] **B1. Détection + bus (logique pure)** : `src/renderer/src/chat/lib/commandLike.ts` (`isCommand(text)` : une ligne, premier mot dans une liste d'exécutables courants `npm npx pnpm yarn node git brew cd ls cat curl gh docker make python pip claude…` ou chemin `./…`, jamais un chemin de fichier ni une URL seule ; `shellCommandOf(codeBlock, lang)` : langs `bash sh zsh shell console`, retire un `$ ` de tête) et `composer/lib/shellPrefill.ts` (bus : `requestShellPrefill(cmd)`, `onShellPrefill(listener)`, `hasShellTarget()` via `useSyncExternalStore`). `ComposerBar` s'abonne : si la saisie est vide, met `!commande`, focus, curseur en fin ; sinon notice « La barre contient déjà un brouillon » sans rien écraser ; verrouillée → pas d'abonné, donc pas de bouton « ! ». Vérif : tests unitaires (détection : positifs/négatifs, `$ `, multi-ligne refusé pour « ! ») + bus.
- [x] **B2. Boutons dans le rendu** : composant `CommandActions` (copier + « ! », visibles au survol/focus, `aria-label`, retour « Copié ») ; branché sur le code en ligne reconnu par `isCommand` (`Markdown.tsx`) et sur `CodeBlock` shell (copier existe déjà ; ajouter « ! » si une seule ligne). Copier pour une commande multi-ligne, « ! » seulement mono-ligne. Marche tel quel dans `MarkdownPreview`. Vérif : tests de rendu (`Markdown.test.ts`), bac à sable `viewer-sandbox` (tableau comme la capture de Noah) + capture dans `.claude/screenshots/playwright/`.
- [x] **B3. e2e + doc** : spec Playwright `_electron` (survol du code en ligne dans un `.md` ouvert, clic « ! » → la barre contient `!npm run dev`, rien d'exécuté ; clic copier) ; ligne dans le README / `docs/spec.md` §fonctions ; pas de bump ici (voir V). Vérif : typecheck, lint, `npm test`, `npm run test:e2e`.

  - Note B3 : la barre de prompt est cachée sur un onglet fichier ; `onShellPrefillRequested` (ChatPane) repasse sur le chat, focus après rendu. Reste connu : le « ! » apparaît aussi dans l'aperçu rapide (modale), où il remplit la barre derrière sans focus.

- [x] **V. Version 1.5.2** : bump `package.json` et `package-lock.json` → `1.5.2` (embarque aussi le commit `7e876e0` : confirmation native mise à jour et confiance, `author` neutre), commit ; Noah pousse `main`, approuve l'environnement `release`, lance `scripts/publish-draft.sh 1.5.2`.

**Questions ouvertes (tranchées par défaut, à corriger si besoin)** : brouillon non vide = refus avec avis (pas de remplacement) ; la liste d'exécutables est volontairement courte et extensible.

**Review** : livré en 1.5.2 (commits `558f0f4`, `d4cd8d9`, `17218b7`, `7760606`, `9076266`) : détection prudente des commandes (liste d'exécutables, une ligne, caractères invisibles refusés), boutons copier et « ! » au survol et au focus (code en ligne et blocs shell, chat et viewer), « ! » = pré-remplissage sans exécution, jamais d'écrasement d'un brouillon, retour au chat depuis un onglet fichier. Revue de sécurité : un bouton dans un lien ne suit plus le lien. Écarté : noms de fichiers et identifiants (décision de Noah). Reste ouvert : « ! » dans l'aperçu rapide (modale) ; « Copier » d'un bloc ne filtre pas les caractères invisibles (existait avant).

