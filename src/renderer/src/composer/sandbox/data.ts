import type { ComposerCatalog, PendingRequest, RunState } from '@shared/runner'

/** Données fictives du bac à sable de la barre de prompt (aucune vraie session). */

export const ROOT = '/Users/demo/dev/horizon-web'
export const SESSION_ID = '3f1c9a52-7d4e-4b8a-9c21-5e6f7a8b9c0d'

export const CATALOG: ComposerCatalog = {
  cwd: ROOT,
  models: [
    {
      value: 'default',
      label: 'Par défaut (recommandé)',
      description: 'Opus 4.5 · le plus capable pour les tâches complexes',
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    {
      value: 'opus',
      label: 'Opus 4.5',
      description: 'Le plus capable, pour les tâches complexes',
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    {
      value: 'sonnet',
      label: 'Sonnet 4.5',
      description: 'Rapide et capable, pour le travail de tous les jours',
      efforts: ['low', 'medium', 'high'],
    },
    {
      value: 'sonnet[1m]',
      label: 'Sonnet 4.5 (1M)',
      description: 'Sonnet avec une fenêtre de contexte d’un million de jetons',
      efforts: ['low', 'medium', 'high'],
    },
    {
      value: 'haiku',
      label: 'Haiku 4.5',
      description: 'Le plus rapide, pour les réponses simples',
      efforts: [],
    },
  ],
  commands: [
    {
      name: 'compact',
      description: 'Compacte la conversation en gardant un résumé',
      argumentHint: '<consignes>',
    },
    { name: 'clear', description: 'Efface la conversation et repart de zéro', argumentHint: '' },
    { name: 'context', description: 'Montre ce qui occupe la fenêtre de contexte', argumentHint: '' },
    { name: 'review', description: 'Relit une pull request', argumentHint: '<numéro>' },
    {
      name: 'security-review',
      description: 'Cherche les failles dans les changements en cours',
      argumentHint: '',
    },
    { name: 'init', description: 'Crée un CLAUDE.md qui décrit ce projet', argumentHint: '' },
    {
      name: 'usage',
      description: 'Affiche l’usage et les limites du forfait',
      argumentHint: '',
      aliases: ['cost', 'stats'],
    },
    { name: 'memory', description: 'Ouvre les fichiers de mémoire (CLAUDE.md)', argumentHint: '' },
    {
      name: 'pr-comments',
      description: 'Récupère les commentaires d’une pull request',
      argumentHint: '<numéro>',
    },
    {
      name: 'loop',
      description: 'Relance une consigne à intervalle régulier',
      argumentHint: '<intervalle> <consigne>',
    },
    { name: 'simplify', description: 'Relit le code modifié et le simplifie', argumentHint: '' },
    {
      name: 'code-review',
      description: 'Relit le diff en cours à la recherche de bugs, à l’effort demandé',
      argumentHint: '[low|medium|high] [cible]',
    },
    { name: 'bmad-agent-dev', description: 'Amelia, la développeuse de BMAD', argumentHint: '' },
    { name: 'bmad-agent-pm', description: 'John, le chef de produit de BMAD (PRD)', argumentHint: '' },
    { name: 'todos', description: 'Liste les tâches en cours', argumentHint: '' },
  ],
  defaults: { effort: 'high', mode: 'default' },
}

export const FILES = [
  'README.md',
  'package.json',
  'tsconfig.json',
  'next.config.js',
  '.env.local',
  'src/app/layout.tsx',
  'src/app/page.tsx',
  'src/app/api/auth/route.ts',
  'src/app/api/session/route.ts',
  'src/app/api/users/[id]/route.ts',
  'src/components/Header.tsx',
  'src/components/Navigation.tsx',
  'src/components/UserMenu.tsx',
  'src/components/forms/LoginForm.tsx',
  'src/components/forms/SignupForm.tsx',
  'src/lib/jwt.ts',
  'src/lib/session.ts',
  'src/lib/db.ts',
  'src/lib/rate-limit.ts',
  'src/middleware.ts',
  'src/middleware/auth.ts',
  'src/middleware/cors.ts',
  'src/middleware/logging.ts',
  'src/types/session.d.ts',
  'tests/middleware/auth.test.ts',
  'tests/lib/session.test.ts',
  'docs/architecture.md',
  'docs/notes de réunion.md',
  'public/logo.svg',
  'public/images/hero.png',
]

/** Recherche floue minimale : chaque lettre de la saisie, dans l'ordre. */
export function fakeSearch(query: string): Promise<string[]> {
  const q = query.toLowerCase()
  const matches = FILES.filter((path) => {
    let i = 0
    for (const char of path.toLowerCase()) if (char === q[i]) i++
    return i === q.length
  }).sort((a, b) => a.length - b.length)
  return new Promise((resolve) => setTimeout(() => resolve(matches), 150))
}

export const HISTORY = [
  'Lance les tests du middleware et corrige ce qui casse',
  '/review 482',
  'Explique-moi src/lib/session.ts en détail,\nsurtout la gestion des erreurs\net le renouvellement du jeton',
  'Refactor le middleware d’auth pour utiliser validateSession',
]

// ─── Runs ───────────────────────────────────────────────────────────────────

export function baseRun(patch: Partial<RunState> = {}): RunState {
  return {
    sessionId: SESSION_ID,
    cwd: ROOT,
    phase: 'idle',
    settings: {},
    requests: [],
    queue: [],
    tail: [],
    tasks: [],
    ...patch,
  }
}

const inSeconds = (ms: number) => Math.round((Date.now() + ms) / 1000)

export const CONTEXT_OK = { usedTokens: 45_200, windowTokens: 200_000, percent: 22.6 }
export const LIMITS_OK = [
  { window: 'five_hour', percent: 32, resetsAt: inSeconds(2.5 * 3600_000) },
  { window: 'seven_day', percent: 61, resetsAt: inSeconds(3 * 86_400_000) },
]

// ─── Demandes ───────────────────────────────────────────────────────────────

const t0 = Date.now()

export const PERM_BASH: PendingRequest = {
  kind: 'permission',
  id: 'toolu_bash_1',
  createdAt: t0,
  toolName: 'Bash',
  title: 'Claude veut lancer une commande',
  input: {
    command: 'npm test -- --run src/middleware && npx tsc --noEmit -p tsconfig.json',
    description: 'Lance les tests du middleware puis vérifie les types',
  },
  canAlwaysAllow: true,
  alwaysLabel: 'Bash(npm test:*) dans ce projet',
  defaultToNo: false,
}

export const PERM_BASH_LONG: PendingRequest = {
  kind: 'permission',
  id: 'toolu_bash_long',
  createdAt: t0,
  toolName: 'Bash',
  title: 'Claude veut lancer une commande',
  input: {
    command: Array.from({ length: 40 }, (_, i) =>
      i === 29 ? 'echo LIGNE_30_DISTINCTE' : `echo étape ${i + 1}`,
    ).join('\n'),
    description: 'Lance les tests du middleware puis vérifie les types',
  },
  canAlwaysAllow: true,
  alwaysLabel:
    'Bash(npm test:*), Bash(npx tsc:*), Bash(npm run build:*) et l’accès à ~/un/dossier/assez/long/pour/passer/sur/deux/lignes dans ce projet',
  defaultToNo: false,
}

export const PERM_BASH_ONELINER: PendingRequest = {
  kind: 'permission',
  id: 'toolu_bash_oneliner',
  createdAt: t0,
  toolName: 'Bash',
  title: 'Claude veut lancer une commande',
  input: {
    command: `echo ${'a'.repeat(3000)} QUEUE_DISTINCTE`,
    description: 'Lance les tests du middleware puis vérifie les types',
  },
  canAlwaysAllow: true,
  alwaysLabel: 'Bash(npm test:*) dans ce projet',
  defaultToNo: false,
}

export const PERM_EDIT_OUTSIDE: PendingRequest = {
  kind: 'permission',
  id: 'toolu_edit_2',
  createdAt: t0,
  agentId: 'a7f3e91c2b',
  toolName: 'Edit',
  title: 'Claude veut modifier ~/.zshrc',
  description: '~/.zshrc',
  decisionReason: 'Path is outside allowed working directories',
  blockedPath: '/Users/demo/.zshrc',
  input: {
    file_path: '/Users/demo/.zshrc',
    old_string: 'export PATH="/usr/local/bin:$PATH"\nalias gs="git status"',
    new_string:
      'export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"\nexport NODE_OPTIONS="--max-old-space-size=8192"\nalias gs="git status"',
  },
  canAlwaysAllow: true,
  alwaysLabel: 'Accès à ~ pour cette session',
  defaultToNo: true,
}

export const PERM_WRITE: PendingRequest = {
  kind: 'permission',
  id: 'toolu_write_3',
  createdAt: t0 + 1,
  toolName: 'Write',
  title: 'Claude veut créer src/lib/validate-session.ts',
  input: {
    file_path: `${ROOT}/src/lib/validate-session.ts`,
    content: [
      "import { verifyToken } from './jwt'",
      "import { getSession } from './session'",
      '',
      'export async function validateSession(req: Request) {',
      "  const token = req.headers.get('authorization')?.replace(/^Bearer /, '')",
      '  if (!token) return null',
      '  const payload = await verifyToken(token)',
      '  if (!payload) return null',
      '  const session = await getSession(payload.sid)',
      '  if (!session || session.expiresAt < Date.now()) return null',
      '  return session',
      '}',
      '',
      'export type ValidSession = NonNullable<Awaited<ReturnType<typeof validateSession>>>',
    ].join('\n'),
  },
  canAlwaysAllow: false,
  defaultToNo: false,
}

export const PERM_FETCH: PendingRequest = {
  kind: 'permission',
  id: 'toolu_fetch_4',
  createdAt: t0 + 2,
  toolName: 'WebFetch',
  title: 'Claude veut consulter nextjs.org',
  input: {
    url: 'https://nextjs.org/docs/app/building-your-application/routing/middleware',
    prompt: 'Comment chaîner plusieurs middlewares dans Next.js 15 ?',
  },
  canAlwaysAllow: true,
  alwaysLabel: 'WebFetch(domain:nextjs.org)',
  defaultToNo: false,
}

export const QUESTION_SIMPLE: PendingRequest = {
  kind: 'question',
  id: 'toolu_ask_5',
  createdAt: t0,
  questions: [
    {
      question: 'Où ranger la nouvelle fonction de validation de session ?',
      header: 'Emplacement',
      multiSelect: false,
      options: [
        { label: 'src/lib/session.ts', description: 'À côté de getSession, un seul fichier à lire' },
        { label: 'Nouveau fichier', description: 'src/lib/validate-session.ts, plus facile à tester seul' },
        { label: 'Dans le middleware', description: 'Pas d’export : seul le middleware s’en sert' },
      ],
    },
  ],
}

const LAYOUT_A = `┌──────────────────────────────┐
│  Logo        Accueil  Docs  ☰ │
├──────────────────────────────┤
│                              │
│   Titre                      │
│   Sous-titre                 │
│   [ Commencer ]              │
│                              │
└──────────────────────────────┘`

const LAYOUT_B = `┌────────┬─────────────────────┐
│ Logo   │  Titre              │
│        │                     │
│ Accueil│  Contenu            │
│ Docs   │                     │
│ Profil │                     │
│        │                     │
│ ⚙      │                     │
└────────┴─────────────────────┘`

export const QUESTIONS_MULTI: PendingRequest = {
  kind: 'question',
  id: 'toolu_ask_6',
  createdAt: t0,
  questions: [
    {
      question: 'Quelle navigation pour la nouvelle mise en page ?',
      header: 'Navigation',
      multiSelect: false,
      options: [
        {
          label: 'Barre en haut',
          description: 'Comme aujourd’hui, menu replié sur mobile',
          preview: LAYOUT_A,
        },
        { label: 'Colonne à gauche', description: 'Plus de place pour les sections', preview: LAYOUT_B },
        {
          label: 'Les deux',
          description: 'Barre en haut, colonne dans les réglages',
          preview: '```tsx\n<Layout nav="top">\n  <Settings nav="side" />\n</Layout>\n```',
        },
      ],
    },
    {
      question: 'Quels tests ajouter avec ce changement ?',
      header: 'Tests',
      multiSelect: true,
      options: [
        { label: 'Unitaires', description: 'validateSession et ses cas limites' },
        { label: 'Intégration', description: 'Les routes /api avec une vraie session' },
        { label: 'De bout en bout', description: 'Connexion puis navigation dans Playwright' },
      ],
    },
    {
      question: 'Faut-il garder l’ancienne fonction verifyToken exportée ?',
      header: 'Compat',
      multiSelect: false,
      options: [
        { label: 'Oui, dépréciée', description: 'Avec un commentaire @deprecated' },
        { label: 'Non', description: 'Plus personne ne l’importe' },
      ],
    },
  ],
}

export const PLAN: PendingRequest = {
  kind: 'plan',
  id: 'toolu_plan_7',
  createdAt: t0,
  planFilePath: '/Users/demo/.claude/plans/refactor-auth-middleware.md',
  plan: `# Refactor du middleware d’authentification

## Contexte
Le middleware \`src/middleware/auth.ts\` vérifie le JWT lui-même, en double de \`src/lib/session.ts\`.
Les routes publiques (\`/api/health\`, \`/api/auth/*\`) doivent rester accessibles sans session.

## Étapes
1. Créer \`validateSession(req)\` dans \`src/lib/validate-session.ts\` (jeton → session, expiration comprise).
2. Remplacer \`verifyToken\` par \`validateSession\` dans \`src/middleware/auth.ts\`.
3. Garder la liste des routes publiques, déplacée dans \`src/middleware/public-routes.ts\`.
4. Adapter \`tests/middleware/auth.test.ts\` et ajouter des tests pour \`validateSession\`.

## Ce qui change pour les routes
| Route | Avant | Après |
|---|---|---|
| \`/api/users/[id]\` | JWT vérifié | Session vérifiée |
| \`/api/health\` | public | public |

\`\`\`ts
export async function middleware(req: NextRequest) {
  if (isPublic(req.nextUrl.pathname)) return NextResponse.next()
  const session = await validateSession(req)
  return session ? NextResponse.next() : unauthorized()
}
\`\`\`

## Vérification
- \`npm test\` vert, \`npx tsc --noEmit\` sans erreur.
- Connexion manuelle sur la préversion.`,
}

/** Permission demandée par l'agent « en cours » de `agentStatesSample` (`agentId` = `srun`). */
export const PERM_EDIT_OUTSIDE_FROM_SAMPLE: PendingRequest = { ...PERM_EDIT_OUTSIDE, agentId: 'srun' }
