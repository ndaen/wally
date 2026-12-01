# Design — jetons relevés sur la maquette

Relevés le 30 nov. 2026 sur https://image-coffee-33784424.figma.site/ (capture : `maquette.png`).
Source de vérité dans le code : le bloc `@theme` de `src/renderer/src/styles.css`.
La maquette est rendue à l'échelle ; les tailles de texte ci-dessous sont celles retenues pour l'app.

## Couleurs

| Jeton | Valeur | Usage |
|---|---|---|
| `app` | `#111214` | fond de la fenêtre, zone de conversation |
| `panel` | `#151619` | colonnes Sessions et Fichiers, barre de titre, onglets |
| `card` / `raised` | `#17181b` / `#1a1b1f` | cartes d'outils / barre de prompt |
| `active` / `selected` | `#27282d` / `#292a2f` | session active / fichier sélectionné |
| `line` / `line-strong` | `#292b30` / `#34363d` | bordures |
| `ink-strong` / `ink` / `ink-body` | `#ececef` / `#d7d8dc` / `#b9bbc0` | titres / interface / texte des messages |
| `ink-soft` / `ink-muted` / `ink-faint` | `#91949b` / `#777a81` / `#60636a` | arbre / secondaire / libellés |
| `accent` / `accent-strong` / `accent-ink` | `#8e7be9` / `#6759a9` / `#b7aaff` | sélection / bouton Envoyer / code en ligne |
| `user` (fond, texte, bord) | `#293a58`, `#a9c9fa`, `#3b4e70` | avatar de l'utilisateur |
| `ok` / `warn` | `#62b878` / `#d3a351` | statut « Fait », Claude travaille / attend, fichier modifié |
| `add` / `del` | `#7dc38d` / `#d58a91` | diffs (fonds à 6 % d'opacité) |

## Typographie

- Interface : **Inter** 400/500/600 (sous-ensemble latin embarqué). Code : **DM Mono** 400.
- Tailles : 13 px interface ; 14 px texte des messages (interligne 1,7) ; 12 px code ;
  11–11,5 px secondaire ; 10 px libellés en capitales (`tracking 0.11em`).

## Mise en page

- Barre de titre 38 px (feux macOS natifs, `titleBarStyle: hiddenInset`).
- Colonne Sessions 244 px, colonne Fichiers 258 px, repliables (⌘B, ⌘⌥B).
- En-tête de conversation 57 px, barre d'onglets 36 px ; conversation centrée, 760 px max.
- Rayons : 6 px (session), 7 px (bouton modèle, avatars), 8 px (cartes), 9 px (barre de prompt).
