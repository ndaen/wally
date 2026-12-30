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
- [x] **1.8.0 — Forks (14)** : réutilise le mécanisme de branchement de la 1.7.
- [x] **1.9.0 — Installable par des amis** : `npx wally-app`, aide au premier lancement, marche sans jeton (hors spec v2, demande de Noah).
- [x] **1.9.1** — ouvrir une page HTML dans le navigateur (sans Linky) ; bouton vers l'autorisation des notifications de macOS (elles étaient refusées par macOS, voir LESSONS).
- [x] **1.9.2** — depuis une session : ouvrir le Terminal dans son dossier, y commencer une nouvelle session (⌘⇧N).
- [x] **1.9.3** — liste des sessions : la date et les icônes ne se superposent plus.
- **Workflows (59)** : repoussés en v3 (décision de Noah, 24 déc. 2026). À reprendre par un spike : ce que le CLI transmet en direct et garde sur le disque.
- [ ] **2.0.0 — Accès depuis le téléphone (94)** : serveur, authentification, autre interface ; taille d'un projet à part.

**Coupes si moins de versions** (dans cet ordre) : 1) le téléphone sort de la v2 et devient un projet à part ; 2) les workflows passent en v3 ; 3) l'export glisse vers la version suivante si la 1.6 est trop chargée.

**À vérifier** : `npx wally-app` chez un premier ami (un autre Mac, première ouverture sans signature Apple), avant de l'envoyer aux autres.

**Prochaine étape** : 2.0.0, accès depuis le téléphone (94), à cadrer avec Noah (dans Wally ou projet à part). Les 1.6.0 à 1.9.0 sont publiées et archivées.
