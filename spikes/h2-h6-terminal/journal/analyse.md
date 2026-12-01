## Registre : délais des changements de statut

| Étape | Action (heure) | Statut lu dans le registre | Délai action → statut | statusUpdatedAt → détection |
|---|---|---|---|---|
| p1-texte | 18:12:21.910 | busy à 18:12:22.001 | 91 ms | 24 ms |
| p2-bash-long | 18:13:34.570 | busy à 18:13:34.682 | 112 ms | 14 ms |
| p3-write | 18:14:10.669 | busy à 18:14:10.787 | 118 ms | 25 ms |
| p3-autoriser | 18:14:36.831 | busy à 18:14:36.909 | 78 ms | 33 ms |
| p4-question | 18:14:51.401 | busy à 18:14:51.473 | 72 ms | 14 ms |
| p4-repondre | 18:15:08.859 | busy à 18:15:08.933 | 74 ms | 23 ms |
| p5-sous-agent | 18:15:26.701 | busy à 18:15:26.796 | 95 ms | 26 ms |
| p6-gros-resultat | 18:16:09.863 | busy à 18:16:09.959 | 96 ms | 45 ms |
| compact | 18:16:29.233 | busy à 18:16:29.319 | 85 ms | 15 ms |
| p7-apres-clear | 18:17:11.342 | busy à 18:17:11.441 | 99 ms | 25 ms |
| p8-repris | 18:17:32.753 | busy à 18:17:32.806 | 54 ms | 8 ms |
| b6-prompt-B | 18:20:52.424 | busy à 18:20:52.500 | 76 ms | 17 ms |

## Registre : attente d'une réponse (dialogue affiché à l'écran vs registre)

| Cas | Dialogue visible à l'écran | `waiting` dans le registre (statusUpdatedAt) | Écart écran → registre |
|---|---|---|---|
| permission (Write) | 18:14:12.024 | 18:14:12.002 (waitingFor « permission prompt ») | -22 ms |
| question (AskUserQuestion) | 18:14:52.853 | 18:14:52.827 (waitingFor « input needed ») | -27 ms |
| sélecteur /resume | 18:17:19.207 | 18:17:19.193 (waitingFor « dialog open ») | -14 ms |

## Fin de tour : résumé « … for Ns · done » à l'écran, `idle` dans le registre, ligne `system/turn_duration` dans le JSONL

| Tour | Résumé affiché à l'écran | idle (statusUpdatedAt) | turn_duration sur le disque | Écran → idle | Écran → JSONL |
|---|---|---|---|---|---|
| p1-texte | 18:12:32.819 | 18:12:32.795 | 18:12:32.906 | -24 ms | 87 ms |
| p2-bash-long | 18:13:46.069 | 18:13:45.993 | 18:13:46.041 | -76 ms | -28 ms |
| p3-autoriser | 18:14:38.170 | 18:14:38.122 | 18:14:38.167 | -48 ms | -2 ms |
| p4-repondre | 18:15:09.851 | 18:15:09.778 | 18:15:09.853 | -73 ms | 2 ms |
| p5-sous-agent | 18:15:38.960 | 18:15:38.878 | 18:15:38.984 | -83 ms | 23 ms |
| p6-gros-resultat | 18:16:15.045 | 18:16:14.954 | 18:16:15.060 | -92 ms | 15 ms |
| p7-apres-clear | 18:17:13.176 | 18:17:13.093 | 18:17:13.201 | -83 ms | 25 ms |
| p8-repris | 18:17:34.096 | 18:17:34.019 | 18:17:34.127 | -77 ms | 31 ms |

## Registre : apparitions, disparitions, morts de processus

- 18:11:55.655 apparu 89271.json kind=interactive entrypoint=cli sessionId=ee9bceb8 status=undefined
- 18:11:55.745 vie 89271.json non-verifie -> vivant
- 18:17:52.067 disparu 89271.json pid encore vivant=true
- 18:18:43.000 apparu 26769.json kind=interactive entrypoint=cli sessionId=10ae9b51 status=undefined
- 18:18:43.042 vie 26769.json non-verifie -> vivant
- 18:18:55.560 disparu 26769.json pid encore vivant=true
- 18:18:56.340 processus-mort 26769.json 
- 18:19:10.527 apparu 29207.json kind=interactive entrypoint=cli sessionId=395c0b9f status=undefined
- 18:19:10.561 vie 29207.json non-verifie -> vivant
- 18:19:15.108 disparu 29207.json pid encore vivant=true
- 18:19:16.108 processus-mort 29207.json 
- 18:19:26.619 apparu 30622.json kind=interactive entrypoint=cli sessionId=ecb1b567 status=undefined
- 18:19:26.708 vie 30622.json non-verifie -> vivant
- 18:19:31.294 disparu 30622.json pid encore vivant=true
- 18:19:32.251 processus-mort 30622.json 
- 18:19:40.966 apparu 31847.json kind=interactive entrypoint=cli sessionId=dfb45103 status=undefined
- 18:19:41.041 vie 31847.json non-verifie -> vivant
- 18:19:45.472 vie 31847.json vivant -> mort
- 18:19:55.602 disparu 31847.json pid encore vivant=false
- 18:20:22.905 apparu 35325.json kind=interactive entrypoint=cli sessionId=ee9bceb8 status=undefined
- 18:20:22.985 vie 35325.json non-verifie -> vivant
- 18:20:39.080 apparu 36641.json kind=interactive entrypoint=cli sessionId=ee9bceb8 status=undefined
- 18:20:39.118 vie 36641.json non-verifie -> vivant
- 18:21:15.399 disparu 36641.json pid encore vivant=true
- 18:21:16.117 processus-mort 36641.json 
- 18:21:16.145 disparu 35325.json pid encore vivant=true
- 18:21:16.720 processus-mort 35325.json 
- 18:21:27.656 apparu 40799.json kind=interactive entrypoint=sdk-cli sessionId=32ee5c9d status=undefined
- 18:21:27.724 vie 40799.json non-verifie -> vivant
- 18:21:31.176 disparu 40799.json pid encore vivant=true
- 18:21:31.853 processus-mort 40799.json 
- 18:21:58.509 apparu 43247.json kind=interactive entrypoint=sdk-ts sessionId=74d56c7a status=undefined
- 18:21:58.588 vie 43247.json non-verifie -> vivant
- 18:22:00.443 disparu 43247.json pid encore vivant=true
- 18:22:01.212 processus-mort 43247.json 
- lectures déchirées du registre (JSON invalide pendant une réécriture) : 0

Actions de référence :
- 18:16:56.914 clear
- 18:17:19.148 resume
- 18:17:27.957 resume-choix Enter
- 18:17:52.014 exit
- 18:18:42.176 b1-lancement
- 18:18:55.212 b1-ctrl-c C-c
- 18:18:55.523 b1-ctrl-c C-c
- 18:18:55.835 b1-ctrl-c 300
- 18:19:09.915 b2-lancement
- 18:19:15.096 b2-sigterm (kill -TERM 29207)
- 18:19:26.100 b3-lancement
- 18:19:31.282 b3-sighup (kill -HUP 30622)
- 18:19:40.273 b4-lancement
- 18:19:45.455 b4-sigkill (kill -9 31847)
- 18:20:22.352 b5-resume-lancement
- 18:20:38.484 b6-double-resume
- 18:20:52.424 b6-prompt-B
- 18:21:15.346 b6-exit-B
- 18:21:16.104 b6-exit-A
- 18:21:26.979 c1-print
- 18:21:57.485 c2-sdk-debut
- 18:22:01.126 c2-sdk-fin (74d56c7a-814d-4a5d-9571-96fc4aa6ca6d)

## Registre : apparition du fichier après le lancement

| Lancement | Heure | Fichier apparu | Délai | status initial → premier status |
|---|---|---|---|---|
| lancement-1 | 18:11:34.323 | 89271.json à 18:11:55.655 (cli) | 21332 ms | absent → idle (+340 ms) |
| b1-lancement | 18:18:42.176 | 26769.json à 18:18:43.000 (cli) | 824 ms | absent → idle (+221 ms) |
| b2-lancement | 18:19:09.915 | 29207.json à 18:19:10.527 (cli) | 612 ms | absent → idle (+172 ms) |
| b3-lancement | 18:19:26.100 | 30622.json à 18:19:26.619 (cli) | 519 ms | absent → idle (+198 ms) |
| b4-lancement | 18:19:40.273 | 31847.json à 18:19:40.966 (cli) | 693 ms | absent → idle (+192 ms) |
| b5-resume-lancement | 18:20:22.352 | 35325.json à 18:20:22.905 (cli) | 553 ms | absent → idle (+230 ms) |
| b6-double-resume | 18:20:38.484 | 36641.json à 18:20:39.080 (cli) | 595 ms | absent → idle (+239 ms) |
| c1-print | 18:21:26.979 | 40799.json à 18:21:27.656 (sdk-cli) | 677 ms | absent → busy (+33 ms) |
| c2-sdk-debut | 18:21:57.485 | 43247.json à 18:21:58.509 (sdk-ts) | 1024 ms | absent → idle (+26 ms) |

(lancement-1 : le délai inclut les dialogues de confiance et MCP ; le fichier est apparu 144 ms après la dernière touche.)

## Registre : sortie du processus

| Mode de sortie | Action | Fichier supprimé | Processus mort | Fichier orphelin ? |
|---|---|---|---|---|
| /exit | 18:17:52.014 | 18:17:52.067 (+54 ms) | — (non suivi) | non |
| Ctrl+C ×2 | 18:18:55.523 | 18:18:55.560 (+37 ms) | 18:18:56.340 (+817 ms) | non |
| kill -TERM | 18:19:15.096 | 18:19:15.108 (+12 ms) | 18:19:16.108 (+1012 ms) | non |
| kill -HUP | 18:19:31.282 | 18:19:31.294 (+12 ms) | 18:19:32.251 (+969 ms) | non |
| kill -9 | 18:19:45.455 | 18:19:55.602 (+10147 ms) | 18:19:45.472 (+17 ms) | oui, supprimé par un autre processus Claude Code à +10 s |
| /exit (B) | 18:21:15.346 | 18:21:15.399 (+52 ms) | 18:21:16.117 (+771 ms) | non |
| /exit (A) | 18:21:16.104 | 18:21:16.145 (+41 ms) | 18:21:16.720 (+616 ms) | non |

## JSONL : prompt → ligne `user` sur le disque

| Prompt | Entrée | Ligne user détectée | Délai |
|---|---|---|---|
| p1-texte | 18:12:21.910 | 18:12:22.182 | 272 ms |
| p2-bash-long | 18:13:34.570 | 18:13:34.718 | 148 ms |
| p3-write | 18:14:10.669 | 18:14:10.828 | 160 ms |
| p4-question | 18:14:51.401 | 18:14:51.568 | 167 ms |
| p5-sous-agent | 18:15:26.701 | 18:15:26.859 | 158 ms |
| p6-gros-resultat | 18:16:09.863 | 18:16:10.004 | 141 ms |
| p7-apres-clear | 18:17:11.342 | 18:17:11.569 | 227 ms |
| p8-repris | 18:17:32.753 | 18:17:32.921 | 168 ms |

## JSONL : texte de l'assistant, premier affichage à l'écran vs ligne sur le disque

| Fichier#ligne | Taille du texte | 1er affichage écran | Ligne sur le disque | Écran → disque | `timestamp` → disque |
|---|---|---|---|---|---|
| ee9bceb8…#31 | 1583 car. | 18:12:30.805 | 18:12:32.905 | 2100 ms | 148 ms |
| ee9bceb8…#52 | 84 car. | 18:13:45.964 | 18:13:46.040 | 75 ms | 120 ms |
| ee9bceb8…#67 | 97 car. | 18:14:38.070 | 18:14:38.167 | 97 ms | 111 ms |
| ee9bceb8…#86 | 20 car. | 18:15:09.851 | 18:15:09.852 | 1 ms | 108 ms |
| ee9bceb8…#100 | 180 car. | 18:15:29.862 | 18:15:29.902 | 41 ms | 117 ms |
| ee9bceb8…#111 | 124 car. | 18:15:38.960 | 18:15:38.983 | 23 ms | 131 ms |
| ee9bceb8…#131 | 87 car. | 18:16:13.335 | 18:16:13.945 | 609 ms | 666 ms |
| ee9bceb8…#138 | 35 car. | 18:16:15.045 | 18:16:15.060 | 15 ms | 129 ms |
| 994b7ec6…#33 | 205 car. | 18:17:13.074 | 18:17:13.200 | 126 ms | 151 ms |
| ee9bceb8…#198 | 7 car. | 18:17:33.997 | 18:17:34.126 | 129 ms | 146 ms |
| 32ee5c9d…#26 | 9 car. | — | 18:21:30.903 | — | 57 ms |
| 74d56c7a…#26 | 7 car. | — | 18:22:00.176 | — | 22 ms |

## JSONL : granularité des écritures

- principal : 79 écritures détectées, 329 lignes, 3 ligne(s) par écriture en médiane (max 24), plus grosse écriture 308589 octets
- sous-agent : 6 écritures détectées, 33 lignes, 4 ligne(s) par écriture en médiane (max 15), plus grosse écriture 210489 octets
- écart `timestamp` de la ligne → détection : médiane 121 ms, 185/203 sous 250 ms (les gros écarts sont des blocs gardés jusqu'à la fin du message : thinking, attachments)
- lignes partielles (fin de lecture sans \n) : 0 ; lignes illisibles : 0 ; troncatures : 0
- plus grosses lignes : 129 Ko, 129 Ko, 129 Ko, 85 Ko, 85 Ko

## JSONL : types de lignes rencontrés

- data-flow-records : 27 (max 1 Ko)
- user / chaine : 21 (max 5 Ko)
- api-request : 21 (max 2 Ko)
- atis-latch : 19 (max 0 Ko)
- attachment / total_tokens_reminder : 19 (max 1 Ko)
- api-request-blob / text : 18 (max 56 Ko)
- last-prompt : 17 (max 0 Ko)
- file-history-snapshot : 15 (max 0 Ko)
- assistant / text : 14 (max 3 Ko)
- mode : 12 (max 0 Ko)
- attachment / prompt_snapshot : 12 (max 129 Ko)
- ai-title : 12 (max 0 Ko)
- permission-mode : 10 (max 0 Ko)
- system / turn_duration : 10 (max 1 Ko)
- cost-state : 9 (max 1 Ko)
- attachment / deferred_tools_delta : 8 (max 27 Ko)
- assistant / tool_use : 8 (max 2 Ko)
- user / tool_result : 8 (max 39 Ko)
- tools-used : 7 (max 0 Ko)
- attachment / environment : 6 (max 3 Ko)
- attachment / model : 6 (max 1 Ko)
- attachment / agent_listing_delta : 6 (max 25 Ko)
- attachment / skill_listing : 6 (max 60 Ko)
- attachment / instructions : 6 (max 12 Ko)
- attachment / session_context : 6 (max 1 Ko)
- attachment / date : 6 (max 1 Ko)
- attachment / remote_session_change : 6 (max 1 Ko)
- api-request-shape : 6 (max 85 Ko)
- queue-operation : 6 (max 1 Ko)
- attachment / language : 5 (max 1 Ko)
- attachment / mcp_instructions_delta : 5 (max 8 Ko)
- assistant / thinking : 5 (max 6 Ko)
- api-request-blob / text+text+text : 4 (max 7 Ko)
- derived-from : 4 (max 0 Ko)
- attachment / file : 2 (max 3 Ko)
- api-request-blob / chaine : 2 (max 4 Ko)
- file-history-delta : 1 (max 0 Ko)
- attachment / hook_success : 1 (max 1 Ko)
- system / compact_boundary : 1 (max 1 Ko)
- system / local_command : 1 (max 1 Ko)
- api-request-blob / text+text+text+text+text+text : 1 (max 7 Ko)
- api-request-blob : 1 (max 0 Ko)
- api-request-blob / text+text+text+text+text+text+text+text+text : 1 (max 9 Ko)
- user / text : 1 (max 1 Ko)

## JSONL : ordre (parentUuid)

- ee9bceb8-39fc-4cbc-ae90-404f5515a27d.jsonl : 92 lignes avec parent, 0 parent écrit APRÈS l'enfant, 0 parent absent du fichier
- ee9bceb8-39fc-4cbc-ae90-404f5515a27d/subagents/agent-a284dc4 : 23 lignes avec parent, 0 parent écrit APRÈS l'enfant, 0 parent absent du fichier
- 994b7ec6-1add-44a1-b873-c9c6ea0e3584.jsonl : 19 lignes avec parent, 0 parent écrit APRÈS l'enfant, 0 parent absent du fichier
- 32ee5c9d-322d-4557-b45a-fc5036adcece.jsonl : 15 lignes avec parent, 0 parent écrit APRÈS l'enfant, 0 parent absent du fichier
- 74d56c7a-814d-4a5d-9571-96fc4aa6ca6d.jsonl : 14 lignes avec parent, 0 parent écrit APRÈS l'enfant, 0 parent absent du fichier

## Détection : chokidar vs stat 20 ms (session réelle)

- croissances vues d'abord par chokidar : 62, par le stat 20 ms : 23
- quand le stat était premier, chokidar a suivi dans 9 cas (médiane 49 ms)
- sans signal chokidar pour cette taille (raté, ou absorbé pendant une lecture en cours) : 14 ; délai jusqu'à l'écriture suivante du même fichier (ce qu'aurait attendu un suiveur chokidar seul) : 0.4 s, 61.8 s, 1.1 s, 1.4 s, 1.2 s, 1.2 s, 8.3 s, 19.1 s, 0.6 s, 14.9 s, 17.9 s, 0.1 s, 1.1 s, 0.3 s
