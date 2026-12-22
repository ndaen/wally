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
- [ ] **1.7.0 — Éditer et renvoyer un message (42)** : premier branchement de conversation ; spike SDK d'abord (`resumeSessionAt` ou équivalent).
- [ ] **1.8.0 — Forks (14)** : réutilise le mécanisme de branchement de la 1.7.
- [ ] **1.9.0 — Workflows (59)** : le plus flou ; spike + mini-spec avant toute tâche de code.
- [ ] **2.0.0 — Accès depuis le téléphone (94)** : serveur, authentification, autre interface ; taille d'un projet à part.

**Coupes si moins de versions** (dans cet ordre) : 1) le téléphone sort de la v2 et devient un projet à part ; 2) les workflows passent en v3 ; 3) l'export glisse vers la version suivante si la 1.6 est trop chargée.

**Prochaine étape** : recette de Noah puis publication de la 1.7.0 (push, `scripts/publish-draft.sh 1.7.0`), archiver ce plan, puis 1.8.0 (forks). Pour la 1.7.0, voir « Détail 1.7.0 » en fin de fichier. La 1.6.0 est livrée et archivée.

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

