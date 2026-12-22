# TODO — wally

Plan de travail **en cours**. Les numéros entre parenthèses renvoient à `docs/cloudcli-inventaire.md`.
Un item = une action vérifiable ; un commit par tâche. La v1 et tous les plans terminés (sécurité,
`!shell`, steer + épingles, mise à jour auto, Linky, phases 0 à 6, `/clear`, export Markdown, boutons commandes 1.5.2) sont
dans `docs/archive/TODO-termine.md` : à consulter seulement pour retrouver une décision ou une preuve.
**Quand un plan est clos, le déplacer dans l'archive** (cf. LESSONS).

---

## Architecture en une page (fil rouge de toutes les phases)

```
Processus principal (Node, Electron)                 Fenêtre (React)
├─ sessions/liste     SDK listSessions par projet     ├─ Barre des sessions
├─ sessions/suivi     fs.watch + registre terminal    ├─ Onglets : Chat | fichiers…
├─ sessions/model     SDK + sous-agents → modèle ◄─┐  ├─ Chat (messages, cartes, agents)
├─ runner             Agent SDK (query, resume)   │   ├─ Barre de prompt + demandes
├─ files              arbo, lecture, git status   │   └─ Colonne fichiers + changements
└─ ipc                pont typé (preload)  ───────┴──► événements normalisés
```

**Décision structurante** : un seul modèle de conversation (`sessions/model`), alimenté
par deux sources : la relecture via le SDK et les fichiers des sous-agents (historique, sessions du terminal) et le flux du
SDK (sessions pilotées par l'app). Les deux produisent les mêmes événements, avec les
sous-agents en arbre récursif par `parent_tool_use_id`. C'est ce qui évite le défaut de
CloudCLI (affichage reconstruit après coup, sur un seul niveau).

---

---

## En cours

### Plan v2 — ordre de livraison (validé par Noah, 8 déc. 2026)

**Objectif** : livrer le reste de la v2 de `docs/spec.md` (§ « v2 probable ») dans l'ordre des dépendances, une version par ligne, de 1.6.0 à 2.0.0.

**Contexte** : départ à 1.5.0. Nouvelle fonction → `1.(x+1).0` ; on passe à `2.0.0` quand toutes les tâches de la v2 sont faites. Les numéros renvoient à `docs/cloudcli-inventaire.md`. Chaque version suit le cycle : plan détaillé en session (explorer, planifier), une tâche par session, un commit par tâche, puis bump de version.

**Versions** (hypothèse : 4 versions avant la 2.0.0 ; à ajuster) :
- [x] **1.6.0 — Export (51) + questions à côté (40)** : petits et indépendants ; l'export est en lecture seule ; les questions à côté prolongent steer (1.2.0).
- [x] **1.7.0 — Éditer et renvoyer un message (42)** : premier branchement de conversation ; spike SDK d'abord (`resumeSessionAt` ou équivalent).
- [ ] **1.8.0 — Forks (14)** : réutilise le mécanisme de branchement de la 1.7.
- [ ] **1.9.0 — Workflows (59)** : le plus flou ; spike + mini-spec avant toute tâche de code.
- [ ] **2.0.0 — Accès depuis le téléphone (94)** : serveur, authentification, autre interface ; taille d'un projet à part.

**Coupes si moins de versions** (dans cet ordre) : 1) le téléphone sort de la v2 et devient un projet à part ; 2) les workflows passent en v3 ; 3) l'export glisse vers la version suivante si la 1.6 est trop chargée.

**Prochaine étape** : 1.8.0, tâche F3 (fenêtre), détail ci-dessous. Les 1.6.0 et 1.7.0 sont livrées et archivées.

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

- [ ] **F4. Fenêtre : forks en arbre dans la liste**.
  - Nouveau `state/forks.ts`, pur : construit les lignes (profondeur, nombre de descendants) à partir des sessions visibles et de `forkOf`. Source archivée, masquée ou supprimée → rattachement à l'ancêtre visible le plus proche, sinon racine. Cycle → racine, sans boucle. Groupes et frères classés par activité.
  - Épingles : une session épinglée emmène ses forks dans « Épinglées » ; un fork épinglé seul y va seul, avec ses descendants.
  - `SessionsSidebar` : retrait plafonné à 3 niveaux, chevron accessible (`aria-expanded`) avec le nombre de forks, repli mémorisé dans `prefs.ts`. Un groupe replié signale un fork qui attend une réponse.
  - Ouvrir ou renommer une session cachée (⌘K, notification, nouvelle branche) déplie ses ancêtres. La palette ⌘K reste à plat.
  - Vérif : tests unitaires de l'arbre, e2e avec un `forks.json` préparé (retrait, repli conservé après relance, recherche à plat, source archivée), capture dans `.claude/screenshots/playwright/`.

- [ ] **V. Version 1.8.0** : e2e réel, inventaire (14 coché), README, leçons, `package.json` + lock → `1.8.0`, commit. Noah pousse, puis `scripts/publish-draft.sh 1.8.0`.

**Vérification d'ensemble**

1. Typecheck, lint, tests unitaires et e2e complets.
2. `tests/e2e/fork.real.spec.ts` (haiku, sur le modèle de `edit.real.spec.ts`) : trois tours ; repartir de la 1ʳᵉ réponse, puis de la dernière. Attendu : nouvelle session avec le bon historique, titre du nouveau message conservé après la fin du tour, retrait sous la source, JSONL de la source identique à l'octet près.
3. Relancer l'app : l'arbre et les replis sont conservés.

**Hors périmètre**

Restaurer les fichiers, déduire les anciennes branches et les forks du terminal, fork depuis le menu de la liste, comparaison de branches.
