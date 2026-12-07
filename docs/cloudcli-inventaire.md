# Inventaire CloudCLI — à trier

Source : code de `~/claudecodeui` (v1.37.10+) et changelog jusqu'à v1.37.11, analysés le 30 nov. 2026.

**Comment trier :** coche `[x]` ce que tu veux, ou réponds simplement avec les numéros (« 1-5, 12, 40 »).
★ = colle directement à ton besoin exprimé (sessions groupées par dossier, ouvrir des fichiers, meilleure UI que le terminal, agents qui marchent).

## A. Projets & sessions (barre latérale)
- [ ] 1 ★ Découverte auto de toutes les sessions existantes (`~/.claude/projects`), y compris celles lancées au terminal
- [ ] 2 ★ Mise à jour live de la liste (nouvelle session → apparaît sans recharger)
- [ ] 3 ★ Projets = dossiers, avec leurs sessions dessous
- [ ] 4 Flux « conversations récentes » tous projets confondus
- [ ] 5 ★ Onglet « En cours » : sessions actives, y compris celles du terminal
- [ ] 6 Onglet « Archivées »
- [ ] 7 ★ Recherche : noms de projets + plein texte dans les conversations
- [ ] 8 Projets favoris (étoile)
- [ ] 9 Renommer / supprimer / archiver / restaurer un projet
- [ ] 10 Créer un projet : dossier existant, nouveau dossier ou clone GitHub
- [ ] 11 Renommer une session (double-clic)
- [ ] 12 Archiver / supprimer une session, sélection multiple
- [x] 13 Épingler des sessions
- [ ] 14 Forker une session (« repartir d'ici » sur un message), forks affichés en arbre
- [ ] 15 Copier l'ID de session
- [ ] 16 Barre redimensionnable / repliable, projets dépliés mémorisés, tri
- [ ] 17 ★ Indicateurs d'état par session (actif, attend ta réponse, travail en fond)
- [ ] 18 ★ Reprendre n'importe quelle session et continuer
- [ ] 19 Titre de session = titre généré par Claude plutôt que le premier prompt

## B. Chat
- [ ] 20 ★ Streaming en temps réel
- [ ] 21 ★ Rendu Markdown riche (tableaux, code coloré, copier, Mermaid, LaTeX)
- [ ] 22 Images du projet affichées dans les réponses
- [ ] 23 Raisonnement (thinking) repliable
- [ ] 24 ★ Cartes d'outils lisibles (Bash, Edit avec diff, Read, Grep, Todo, Web…)
- [ ] 25 Diff des fichiers modifiés par une commande Bash
- [ ] 26 Outils consécutifs regroupés en blocs repliables
- [ ] 27 ★ Demandes de permission : Autoriser / Refuser / Toujours autoriser
- [ ] 28 ★ Questions de Claude (AskUserQuestion) en panneau cliquable
- [ ] 29 Formulaires MCP (élicitation)
- [ ] 30 ★ Plan mode : affichage et validation du plan
- [ ] 31 ★ Modes de permission (default / acceptEdits / plan / auto), mémorisés par projet
- [ ] 32 Choix du modèle et de l'effort par session
- [ ] 33 Modèle affiché sur chaque réponse
- [ ] 34 ★ Pièces jointes : images et fichiers (glisser, coller)
- [ ] 35 ★ Mention de fichiers avec `@`
- [ ] 36 ★ Slash commands (intégrées, perso, skills) avec autocomplétion
- [ ] 37 ★ Interrompre (Stop / Échap)
- [ ] 38 File d'attente des messages tapés pendant que Claude travaille
- [x] 39 « Steer » : glisser un message dans le tour en cours
- [ ] 40 Questions à côté (fork jetable, sans polluer la session)
- [ ] 41 Messages programmés (dans 1 h, demain…)
- [ ] 42 Éditer et renvoyer un ancien message
- [ ] 43 Vider le contexte de la session
- [ ] 44 Compaction affichée proprement
- [ ] 45 Jauge de contexte / tokens / coût / reset de limite
- [ ] 46 Bandeau des tâches de fond avec arrêt par tâche
- [ ] 47 Indicateur d'activité (chrono, « Thinking… »)
- [ ] 48 Historique des prompts avec ↑/↓
- [ ] 49 Brouillons gardés par session
- [ ] 50 Copier un message (MD / texte), lecture à voix haute
- [ ] 51 Export de la conversation (HTML / MD / JSON)
- [ ] 52 ★ Chemins de fichiers cliquables dans le chat → ouvrent l'éditeur
- [ ] 53 Longues conversations paginées / virtualisées
- [ ] 54 Dictée vocale
- [ ] 55 Envoi par Ctrl+Entrée (option)
- [ ] 56 Alerte de perte de connexion

## C. Sous-agents & tâches de fond (le point faible de CloudCLI)
- [ ] 57 ★ Carte de sous-agent : prompt, type, modèle, statut, étapes en direct
- [ ] 58 ★ Sous-agents imbriqués (agent lancé par un agent) consultables
- [ ] 59 Carte de workflow : agents d'un run et leur état
- [ ] 60 ★ Notifications de fin de tâche rattachées à la bonne carte
- [ ] 61 ★ Arrêter une tâche de fond / tout arrêter

## D. Fichiers & éditeur
- [ ] 62 ★ Arborescence de fichiers (recherche, icônes, vues simple/détaillée)
- [ ] 63 Opérations fichiers : créer, renommer, supprimer, upload, copier le chemin
- [ ] 64 ★ Éditeur de code avec coloration et sauvegarde (Cmd+S)
- [ ] 65 Éditeur en panneau latéral ou en modal
- [ ] 66 ★ Aperçu Markdown (avec Mermaid)
- [ ] 67 Aperçu images / audio / vidéo / PDF
- [ ] 68 Fichiers binaires : téléchargement
- [ ] 69 Réglages de l'éditeur (thème, police, retour à la ligne, minimap)

## E. Git
- [ ] 70 Changements : status, diff, stage, discard
- [ ] 71 Commit avec message généré par IA
- [ ] 72 Branches : créer, changer, supprimer
- [ ] 73 Historique avec graphe et diff par commit
- [ ] 74 Comparer avec une branche
- [ ] 75 Fetch / Pull / Push
- [ ] 76 Worktrees : créer, ouvrir, merger, supprimer

## F. Terminal
- [ ] 77 Terminal intégré (shell ou `claude --resume` dans un vrai pty)
- [ ] 78 Terminal gardé en vie quand on change d'onglet

## G. Réglages Claude
- [ ] 79 Gérer les serveurs MCP (ajout, suppression, portée)
- [ ] 80 Gérer les skills
- [ ] 81 Permissions : outils autorisés / bloqués
- [ ] 82 Voir les règles des `settings.json`
- [ ] 83 Respecter CLAUDE.md, hooks, agents du projet et de l'utilisateur

## H. Autres agents
- [ ] 84 Codex
- [ ] 85 Cursor CLI
- [ ] 86 OpenCode
- [ ] 87 Statut de connexion par agent, versions des CLI
- [ ] 88 Alerte si une clé API court-circuite l'abonnement

## I. Extras
- [ ] 89 Navigateur piloté par l'agent (Playwright) avec captures en direct
- [ ] 90 TaskMaster : kanban de tâches + éditeur de PRD
- [ ] 91 Système de plugins (onglets perso)
- [ ] 92 Notifications du bureau (permission demandée, run terminé…)
- [ ] 93 Notifications push sur téléphone / webhook
- [ ] 94 Accès depuis le téléphone (PWA, via Tailscale)
- [ ] 95 Login / mot de passe (utile seulement si accès distant)
- [ ] 96 API REST pour lancer des agents
- [ ] 97 Palette de commandes Cmd+K (sessions, messages, fichiers, actions)
- [ ] 98 Thème clair / sombre / système
- [ ] 99 Interface en français
- [ ] 100 Réglages rapides (afficher thinking, paramètres bruts…)

---

## Pourquoi les sous-agents marchent mal dans CloudCLI (à ne pas reproduire)

CloudCLI passe par l'Agent SDK, un processus par tour, et reconstruit l'affichage après coup à partir des fichiers JSONL.

1. **Peu de contenu en direct** : l'option `forwardSubagentText` n'est pas activée, donc seuls les appels d'outils d'un sous-agent remontent, ni texte ni raisonnement.
2. **Agents de fond quasi muets** : le dossier `subagents/` n'est pas surveillé et le cache ne se rafraîchit que sur le fichier principal, d'où des étapes périmées.
3. **Pas d'imbrication** : regroupement sur un seul niveau, les messages d'un sous-sous-agent disparaissent.
4. **Cycle de vie calqué sur le tour** : Stop n'arrête pas les agents de fond, pas de « tout arrêter », plafond de 30 min codé en dur.
5. **Heuristiques fragiles** sur le JSONL : conversation tronquée, session bloquée, retours d'agents affichés comme des messages de l'utilisateur.

**À faire chez nous :** activer `forwardSubagentText`, regrouper récursivement par `parent_tool_use_id`, surveiller `subagents/**`, garder le processus vivant tant que des tâches de fond tournent, et traiter le cycle de vie des agents comme un objet à part entière.
