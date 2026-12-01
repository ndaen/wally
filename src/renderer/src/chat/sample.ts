import type { AgentNode, Conversation, ToolResult, TranscriptItem, TurnBlock } from '@shared/model'
import type { RunTask } from '@shared/runner'

/**
 * Conversation d'exemple (contenu inventé) pour mettre au point le rendu du chat avant son
 * branchement sur les vraies sessions. Elle couvre chaque type d'élément, chaque carte d'outil,
 * un agent qui lance un agent, un outil en cours, une erreur, un refus, une sortie longue,
 * une sortie déportée, du Markdown riche (tableau, code, Mermaid, tâches), une image, une
 * compaction, des commandes et une notice.
 */

const CWD = '/Users/ndaen/dev/horizon-web'
const MODEL = 'claude-opus-4-5-20251101'
const loadedAt = Date.now()
const minutesAgo = (m: number) => loadedAt - m * 60_000
const abs = (path: string) => `${CWD}/${path}`

const text = (value: string): TurnBlock => ({ type: 'text', text: value })
const thinking = (value: string): TurnBlock => ({ type: 'thinking', text: value })
const ok = (value: string, extra: Partial<ToolResult> = {}): ToolResult => ({
  isError: false,
  text: value,
  ...extra,
})
const fail = (value: string): ToolResult => ({ isError: true, text: value })
const tool = (id: string, name: string, input: Record<string, unknown>, result?: ToolResult): TurnBlock => ({
  type: 'tool',
  call: result ? { id, name, input, result } : { id, name, input },
})
/** Sortie de Read telle que l'écrit le CLI : numéro aligné à droite, flèche, texte. */
const numbered = (lines: string[], start = 1) =>
  lines.map((line, i) => `${String(start + i).padStart(6)}→${line}`).join('\n')

// Petite capture inventée (formulaire de connexion), 160 × 96.
const SCREENSHOT =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAKAAAABgCAIAAAAVRe7OAAABM0lEQVR42u3dPQ5BQRSA0bcF4u8FhT2IzhpU2lcobcEOFBIrUlmCUNiAQqnXTU0kmDsn+aop72lubjNVt1crcJURAFYg4Pu6SaXHx2GRSo+r4zJljoAFWIBlyRJgwIoD3Gp3FDjAgAVYgAVYgAVYgAELsACrZODpbF5UJQL3B8NCAgwYMGDAgAEDBgwYMOBPgc+X608CDBgwYMCALVmWLMCAAQMGDBgwYMCA3wMejSfZBRgwYMCAAQMGDBgwYMCAATt0AAYMGDBgwJYsSxZgwP8BfNruvxxgwIABAwYM2JIFGLBDh0MHYMCAAQMGDBgw4HjAu80tuwADBgwYMGDAgAEDBgwYMGCHDsCAAQMGDBgwYMCAAQN+HdjXdpGBBViABRiwKQAWYAEWYAEWYAEGLMDKoCeZK/YhgrlqoAAAAABJRU5ErkJggg=='

const AUTH_BEFORE = [
  "import { NextResponse, type NextRequest } from 'next/server'",
  "import { verifyToken } from '../lib/jwt'",
  '',
  "const PUBLIC_ROUTES = ['/api/health', '/api/auth']",
  '',
  'export async function authMiddleware(req: NextRequest) {',
  '  const { pathname } = req.nextUrl',
  '  if (PUBLIC_ROUTES.some((route) => pathname.startsWith(route))) {',
  '    return NextResponse.next()',
  '  }',
  '',
  "  const token = req.cookies.get('session')?.value",
  '  if (!token) {',
  "    return NextResponse.json({ error: 'Non authentifié' }, { status: 401 })",
  '  }',
  '',
  '  const payload = await verifyToken(token)',
  '  if (!payload || payload.exp * 1000 < Date.now()) {',
  "    return NextResponse.json({ error: 'Session expirée' }, { status: 401 })",
  '  }',
  '',
  '  return NextResponse.next({',
  "    headers: { 'x-user-id': payload.sub },",
  '  })',
  '}',
]

const SESSION_TS = [
  "import type { NextRequest } from 'next/server'",
  "import { jwtVerify } from 'jose'",
  '',
  'export interface Session {',
  '  userId: string',
  '  customerId: string | null',
  '  expiresAt: number',
  '}',
  '',
  'const secret = new TextEncoder().encode(process.env.SESSION_SECRET)',
  '',
  '/** Lit et vérifie le cookie de session ; `null` s’il manque, est invalide ou expiré. */',
  'export async function validateSession(req: NextRequest): Promise<Session | null> {',
  "  const token = req.cookies.get('session')?.value",
  '  if (!token) return null',
  '  try {',
  '    const { payload } = await jwtVerify(token, secret)',
  '    return { userId: String(payload.sub), customerId: (payload.cid as string) ?? null, expiresAt: payload.exp ?? 0 }',
  '  } catch {',
  '    return null',
  '  }',
  '}',
]

const STRIPE_ROUTE = [
  "import { NextResponse, type NextRequest } from 'next/server'",
  "import Stripe from 'stripe'",
  '',
  'const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? "")',
  'const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET',
  '',
  'export async function POST(req: NextRequest) {',
  '  const event = await req.json()',
  "  if (event.type === 'invoice.paid') {",
  '    await markInvoicePaid(event.data.object.id)',
  '  }',
  '  return NextResponse.json({ received: true })',
  '}',
]

const PUBLIC_ROUTES_TS = [
  '/**',
  ' * Routes accessibles sans session : le middleware les laisse passer telles quelles.',
  ' */',
  "export const PUBLIC_ROUTES = ['/api/health', '/api/auth'] as const",
  '',
  'export function isPublicRoute(pathname: string): boolean {',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: ligne de code TypeScript citée telle quelle
  '  return PUBLIC_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))',
  '}',
]

const TEST_OUTPUT = `> horizon-web@0.4.0 test
> vitest run auth

 RUN  v3.2.4 /Users/ndaen/dev/horizon-web

 ✓ tests/auth/middleware.test.ts (9 tests) 41ms
   ✓ laisse passer /api/health sans session
   ✓ laisse passer /api/auth/callback sans session
   ✓ renvoie 401 sans cookie de session
   ✓ renvoie 401 avec une session expirée
   ✓ renvoie 401 avec une signature invalide
   ✓ ajoute x-user-id pour une session valide
   ✓ ne lit pas le corps de la requête
   ✓ garde les en-têtes existants
   ✓ refuse un cookie vide
 ✓ tests/auth/session.test.ts (6 tests) 18ms
   ✓ validateSession renvoie null sans cookie
   ✓ validateSession renvoie null pour un jeton expiré
   ✓ validateSession renvoie la session pour un jeton valide
   ✓ validateSession ignore les cookies d'un autre domaine
   ✓ rafraîchit la session à moins de 5 minutes de l'expiration
   ✓ journalise les échecs sans le jeton
 ✓ tests/auth/routes.test.ts (3 tests) 25ms
   ✓ /api/users exige une session
   ✓ /api/billing exige une session
   ✓ /api/health reste publique

 Test Files  3 passed (3)
      Tests  18 passed (18)
   Start at  10:51:07
   Duration  1.24s (transform 210ms, setup 0ms, collect 380ms, tests 84ms)`

const ROUTES = [
  'src/app/api/auth/[...nextauth]/route.ts',
  'src/app/api/billing/route.ts',
  'src/app/api/export/route.ts',
  'src/app/api/health/route.ts',
  'src/app/api/users/route.ts',
  'src/app/api/webhooks/stripe/route.ts',
]

const FINAL_ANSWER = `C’est fait. Le middleware utilise maintenant le validateur partagé, sans toucher aux routes publiques ni aux réponses d’erreur de l’API. Les **18 tests d’auth passent** et \`tsc\` ne signale plus rien.

Le nouveau middleware, en entier :

\`\`\`ts
import { NextResponse, type NextRequest } from 'next/server'
import { validateSession } from '../lib/session'
import { isPublicRoute } from './publicRoutes'

export async function authMiddleware(req: NextRequest) {
  if (isPublicRoute(req.nextUrl.pathname)) return NextResponse.next()

  const session = await validateSession(req)
  if (!session) {
    return NextResponse.json({ error: 'Session invalide' }, { status: 401 })
  }
  // L’identifiant suit la requête : les routes n’ont plus à relire le jeton.
  return NextResponse.next({ headers: { 'x-user-id': session.userId } })
}
\`\`\`

Le parcours d’une requête :

\`\`\`mermaid
flowchart LR
  A[Requête] --> B{Route publique ?}
  B -- oui --> C[Laisser passer]
  B -- non --> D[validateSession]
  D -- session valide --> E[x-user-id ajouté]
  D -- absente ou expirée --> F[401 JSON]
\`\`\`

À noter :

1. \`verifyToken\` n’est plus appelé nulle part ; src/lib/jwt.ts pourra être supprimé dans un second temps.
2. L’en-tête \`x-user-id\` remplace la lecture du jeton dans chaque route.
3. Pense à relancer \`npm run dev\` : Next garde l’ancien middleware en cache.

> Les routes de webhooks (\`/api/webhooks/*\`) ne sont pas dans \`PUBLIC_ROUTES\` : si Stripe doit les appeler sans session, il faudra les ajouter.

- [x] Middleware migré
- [x] Routes \`users\` et \`billing\` migrées
- [ ] Doc d’auth à jour (\`docs/auth.md\`)

Détails dans la [doc du middleware de Next.js](https://nextjs.org/docs/app/building-your-application/routing/middleware).`

// ─── Sous-agents ────────────────────────────────────────────────────────────

const AUDIT_PROMPT =
  'Audite toutes les routes de `src/app/api` : pour chacune, indique si elle exige une session, comment elle la valide, et signale les routes qui exposent des données sans contrôle. Ne modifie aucun fichier. Rends un tableau route → protection → risque.'

const STRIPE_PROMPT =
  'Cherche si src/app/api/webhooks/stripe/route.ts vérifie la signature Stripe (`stripe.webhooks.constructEvent`) et si le secret est lu depuis l’environnement. Réponds en trois phrases au plus.'

const EXPORT_PROMPT =
  'Migre src/app/api/export/route.ts vers l’en-tête `x-user-id` posé par le middleware (plus de `verifyToken`), ajoute une limite de 10 000 lignes à l’export, puis lance ses tests.'

const stripeAgent: AgentNode = {
  toolUseId: 'toolu_task_stripe',
  agentId: 'e7f8a9b',
  agentType: 'Explore',
  description: 'Vérifier la signature des webhooks Stripe',
  model: 'claude-haiku-4-5-20251001',
  status: 'done',
  depth: 2,
  parentToolUseId: 'toolu_agent_audit',
  background: false,
  startedAt: minutesAgo(56),
  endedAt: minutesAgo(56) + 9800,
  usage: { tokens: 6120, toolUses: 2, durationMs: 9800 },
  items: [
    { kind: 'prompt', id: 'a2-p1', timestamp: minutesAgo(55), text: STRIPE_PROMPT, images: [] },
    {
      kind: 'turn',
      id: 'a2-t1',
      timestamp: minutesAgo(55),
      model: 'claude-haiku-4-5-20251001',
      blocks: [
        tool(
          'toolu_a2_read',
          'Read',
          { file_path: abs('src/app/api/webhooks/stripe/route.ts') },
          ok(numbered(STRIPE_ROUTE)),
        ),
        tool(
          'toolu_a2_bash',
          'Bash',
          {
            command: 'grep -rn "STRIPE_WEBHOOK_SECRET\\|constructEvent" .env.example src',
            description: 'Cherche le secret et constructEvent',
          },
          ok(
            '.env.example:7:STRIPE_WEBHOOK_SECRET=whsec_...\nsrc/app/api/webhooks/stripe/route.ts:5:const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET',
          ),
        ),
        text(
          'La route lit bien `STRIPE_WEBHOOK_SECRET` (src/app/api/webhooks/stripe/route.ts:5) mais n’appelle jamais `constructEvent` : la signature n’est **pas vérifiée**, n’importe qui peut simuler un paiement.',
        ),
      ],
    },
  ],
}

const auditAgent: AgentNode = {
  toolUseId: 'toolu_agent_audit',
  agentId: 'a1b2c3d',
  agentType: 'security-auditor',
  description: 'Auditer la sécurité des routes d’API',
  model: 'claude-sonnet-4-5-20250929',
  status: 'done',
  depth: 1,
  background: false,
  usage: { tokens: 28417, toolUses: 6, durationMs: 52300 },
  items: [
    { kind: 'prompt', id: 'a1-p1', timestamp: minutesAgo(57), text: AUDIT_PROMPT, images: [] },
    {
      kind: 'turn',
      id: 'a1-t1',
      timestamp: minutesAgo(57),
      model: 'claude-sonnet-4-5-20250929',
      blocks: [
        text('Je liste les routes, puis je cherche comment chacune valide la session.'),
        tool('toolu_a1_glob', 'Glob', { pattern: 'src/app/api/**/route.ts' }, ok(ROUTES.map(abs).join('\n'))),
        tool(
          'toolu_a1_grep',
          'Grep',
          { pattern: 'validateSession|verifyToken', path: abs('src'), output_mode: 'content', '-n': true },
          ok(
            [
              "src/app/api/users/route.ts:2:import { validateSession } from '@/lib/session'",
              "src/app/api/billing/route.ts:2:import { validateSession } from '@/lib/session'",
              "src/app/api/export/route.ts:3:import { verifyToken } from '@/lib/jwt'",
              "src/middleware/auth.ts:2:import { validateSession } from '../lib/session'",
            ].join('\n'),
          ),
        ),
        tool(
          'toolu_a1_read',
          'Read',
          { file_path: abs('src/app/api/webhooks/stripe/route.ts') },
          ok(numbered(STRIPE_ROUTE)),
        ),
        text(
          'La route des webhooks ne contrôle rien. Je confie la vérification de la signature à un agent dédié.',
        ),
        tool(
          'toolu_task_stripe',
          'Task',
          {
            description: 'Vérifier la signature des webhooks Stripe',
            subagent_type: 'Explore',
            prompt: STRIPE_PROMPT,
          },
          ok(
            'La signature n’est pas vérifiée : le secret est lu mais `constructEvent` n’est jamais appelé.\n\nagentId: e7f8a9b (for resuming to continue this agent’s work if needed)',
          ),
        ),
        text(`Audit terminé : 6 routes, une seule réellement exposée.

| Route | Protection | Risque |
|---|---|---|
| \`/api/users\` | middleware (\`validateSession\`) | — |
| \`/api/billing\` | middleware (\`validateSession\`) | — |
| \`/api/export\` | \`verifyToken\` dans la route | aucune limite de taille |
| \`/api/health\` | publique | aucun |
| \`/api/auth/[...nextauth]\` | publique | aucun |
| \`/api/webhooks/stripe\` | **aucune** | signature Stripe jamais vérifiée |`),
      ],
    },
  ],
}

const exportAgent: AgentNode = {
  toolUseId: 'toolu_agent_export',
  agentId: 'd4e5f6a',
  agentType: 'general-purpose',
  description: 'Migrer la route d’export',
  model: 'claude-sonnet-4-5-20250929',
  status: 'running',
  depth: 1,
  background: true,
  items: [
    { kind: 'prompt', id: 'a3-p1', timestamp: minutesAgo(3), text: EXPORT_PROMPT, images: [] },
    {
      kind: 'turn',
      id: 'a3-t1',
      timestamp: minutesAgo(3),
      model: 'claude-sonnet-4-5-20250929',
      blocks: [
        text('Je lis la route d’export.'),
        tool(
          'toolu_a3_read',
          'Read',
          { file_path: abs('src/app/api/export/route.ts') },
          ok(
            numbered([
              "import { NextResponse, type NextRequest } from 'next/server'",
              "import { verifyToken } from '@/lib/jwt'",
              "import { db } from '@/lib/db'",
              '',
              'export async function GET(req: NextRequest) {',
              "  const payload = await verifyToken(req.cookies.get('session')?.value ?? '')",
              '  const rows = await db.order.findMany({ where: { userId: payload.sub } })',
              '  return NextResponse.json(rows)',
              '}',
            ]),
          ),
        ),
        tool(
          'toolu_a3_edit',
          'Edit',
          {
            file_path: abs('src/app/api/export/route.ts'),
            old_string:
              "  const payload = await verifyToken(req.cookies.get('session')?.value ?? '')\n  const rows = await db.order.findMany({ where: { userId: payload.sub } })",
            new_string:
              "  const userId = req.headers.get('x-user-id') ?? ''\n  const rows = await db.order.findMany({ where: { userId }, take: 10_000 })",
          },
          ok('The file has been updated successfully.'),
        ),
        tool('toolu_a3_test', 'Bash', {
          command: 'npm test -- export',
          description: 'Lance les tests de l’export',
        }),
      ],
    },
  ],
}

// ─── Fil principal ──────────────────────────────────────────────────────────

const items: TranscriptItem[] = [
  {
    kind: 'compaction',
    id: 'c-1',
    timestamp: minutesAgo(96),
    summary: `## Résumé de la session

- Noah veut **remplacer la vérification JWT** du middleware par l’assistant partagé \`validateSession\` (src/lib/session.ts).
- Les routes publiques (\`/api/health\`, \`/api/auth/*\`) doivent rester accessibles sans session.
- Les tests d’auth sont dans \`tests/auth/\` ; ils passaient tous avant la refonte.

Prochaine étape : lire le middleware actuel et recenser les appels à \`verifyToken\`.`,
  },
  {
    kind: 'prompt',
    id: 'p-1',
    timestamp: minutesAgo(92),
    text: 'Peux-tu refaire le middleware d’auth pour qu’il utilise `validateSession` ? Les routes d’API existantes doivent continuer à fonctionner.\nLe fichier est src/middleware/auth.ts, et la doc de Next est là : https://nextjs.org/docs/app/building-your-application/routing/middleware\n\nJe joins une capture de l’écran de connexion, qui renvoie une erreur en ce moment.',
    images: [{ mediaType: 'image/png', dataUrl: SCREENSHOT }],
  },
  {
    kind: 'turn',
    id: 't-1',
    timestamp: minutesAgo(91),
    model: MODEL,
    blocks: [
      thinking(
        'Noah veut que le middleware passe par validateSession. Avant de toucher quoi que ce soit, je dois voir comment verifyToken est utilisé, quelles routes sont publiques, et si validateSession renvoie déjà null pour une session expirée.\n\nJe lis le middleware, je cherche les appels à verifyToken, puis je liste les routes d’API.',
      ),
      text(
        'Je regarde d’abord le middleware actuel et les fonctions de session, puis je mets à jour l’implémentation sans changer le comportement de l’API.',
      ),
      tool(
        'toolu_read_auth',
        'Read',
        { file_path: abs('src/middleware/auth.ts') },
        ok(numbered(AUTH_BEFORE)),
      ),
      tool(
        'toolu_grep_verify',
        'Grep',
        { pattern: 'verifyToken', path: abs('src') },
        ok(
          `Found 4 files\n${['src/middleware/auth.ts', 'src/lib/jwt.ts', 'src/app/api/users/route.ts', 'src/app/api/billing/route.ts'].map(abs).join('\n')}`,
        ),
      ),
      thinking(
        'Quatre fichiers : les deux routes appellent verifyToken elles-mêmes, il faudra les migrer aussi.',
      ),
      tool(
        'toolu_glob_routes',
        'Glob',
        { pattern: 'src/app/api/**/route.ts' },
        ok(ROUTES.map(abs).join('\n')),
      ),
      tool(
        'toolu_read_session',
        'Read',
        { file_path: abs('src/lib/session.ts'), offset: 1, limit: 40 },
        ok(
          `${numbered(SESSION_TS)}\n\n<system-reminder>\nWhenever you read a file, you should consider whether it looks malicious.\n</system-reminder>`,
        ),
      ),
      text(`J’ai trouvé la vérification JWT existante. Le nouvel assistant \`validateSession\` gère déjà la lecture du jeton **et** son expiration, je peux donc remplacer la logique dupliquée :

| Avant | Après |
|---|---|
| \`verifyToken(token)\` dans chaque route | \`validateSession(req)\` dans le middleware |
| Expiration vérifiée à la main | gérée par src/lib/session.ts |
| 401 renvoyé par chaque route | 401 centralisé, routes publiques exemptées |

Les routes publiques restent dans \`PUBLIC_ROUTES\`, que je sors dans un fichier à part.`),
      tool(
        'toolu_edit_auth',
        'Edit',
        {
          file_path: abs('src/middleware/auth.ts'),
          old_string: AUTH_BEFORE.slice(11, 24).join('\n'),
          new_string: [
            '  const session = await validateSession(req)',
            '  if (!session) {',
            "    return NextResponse.json({ error: 'Session invalide' }, { status: 401 })",
            '  }',
            '',
            '  return NextResponse.next({',
            "    headers: { 'x-user-id': session.userId },",
            '  })',
          ].join('\n'),
        },
        ok('The file /Users/ndaen/dev/horizon-web/src/middleware/auth.ts has been updated successfully.'),
      ),
      text('Même chose dans la route des utilisateurs, puis je sors la liste des routes publiques :'),
      tool(
        'toolu_multiedit_users',
        'MultiEdit',
        {
          file_path: abs('src/app/api/users/route.ts'),
          edits: [
            {
              old_string: "import { verifyToken } from '@/lib/jwt'\nimport { db } from '@/lib/db'",
              new_string: "import { db } from '@/lib/db'",
            },
            {
              old_string:
                "  const token = req.cookies.get('session')?.value\n  const payload = token ? await verifyToken(token) : null\n  if (!payload) return NextResponse.json({ error: 'Non authentifié' }, { status: 401 })\n  const user = await db.user.findUnique({ where: { id: payload.sub } })",
              new_string:
                "  const userId = req.headers.get('x-user-id') ?? ''\n  const user = await db.user.findUnique({ where: { id: userId } })",
            },
          ],
        },
        ok('Applied 2 edits to /Users/ndaen/dev/horizon-web/src/app/api/users/route.ts'),
      ),
      tool(
        'toolu_write_public',
        'Write',
        {
          file_path: abs('src/middleware/publicRoutes.ts'),
          content: `${PUBLIC_ROUTES_TS.join('\n')}\n`,
        },
        ok('File created successfully at: /Users/ndaen/dev/horizon-web/src/middleware/publicRoutes.ts'),
      ),
      text('Je lance les tests d’auth et la vérification des types.'),
      tool(
        'toolu_bash_test',
        'Bash',
        { command: 'npm test -- auth', description: 'Lance les tests d’auth' },
        ok(TEST_OUTPUT),
      ),
      tool(
        'toolu_bash_tsc',
        'Bash',
        { command: 'npx tsc --noEmit', description: 'Vérifie les types' },
        fail(
          "Exit code 2\nsrc/app/api/billing/route.ts(14,7): error TS2304: Cannot find name 'verifyToken'.\nsrc/app/api/billing/route.ts(22,11): error TS2304: Cannot find name 'verifyToken'.\n\nFound 2 errors in the same file, starting at: src/app/api/billing/route.ts:14",
        ),
      ),
      text(
        'La route de facturation appelait encore `verifyToken` (src/app/api/billing/route.ts:14). Je la migre aussi.',
      ),
      tool(
        'toolu_edit_billing',
        'Edit',
        {
          file_path: abs('src/app/api/billing/route.ts'),
          old_string:
            "  const payload = await verifyToken(req.cookies.get('session')?.value ?? '')\n  const invoices = await stripe.invoices.list({ customer: payload.customerId })",
          new_string:
            "  const customerId = req.headers.get('x-customer-id')\n  const invoices = await stripe.invoices.list({ customer: customerId ?? undefined })",
        },
        ok(
          'The file /Users/ndaen/dev/horizon-web/src/app/api/billing/route.ts has been updated successfully.',
        ),
      ),
      tool(
        'toolu_todo_1',
        'TodoWrite',
        {
          todos: [
            {
              content: 'Lire le middleware et recenser verifyToken',
              status: 'completed',
              activeForm: 'Lecture du middleware',
            },
            {
              content: 'Migrer le middleware vers validateSession',
              status: 'completed',
              activeForm: 'Migration du middleware',
            },
            {
              content: 'Migrer les routes users et billing',
              status: 'completed',
              activeForm: 'Migration des routes',
            },
            {
              content: 'Relancer les tests et tsc',
              status: 'in_progress',
              activeForm: 'Relance des tests et de tsc',
            },
            { content: 'Mettre à jour docs/auth.md', status: 'pending', activeForm: 'Mise à jour de la doc' },
          ],
        },
        ok(
          'Todos have been modified successfully. Ensure that you continue to use the todo list to track your progress.',
        ),
      ),
      text(FINAL_ANSWER),
    ],
  },
  {
    kind: 'command',
    id: 'cmd-1',
    timestamp: minutesAgo(60),
    name: 'model',
    args: 'opus',
    output: 'Set model to Opus 4.5 (claude-opus-4-5-20251101)',
  },
  {
    kind: 'command',
    id: 'cmd-2',
    timestamp: minutesAgo(59),
    name: '/context',
    output: `Context Usage
claude-opus-4-5-20251101 · 74k/200k tokens (37%)

System prompt: 3.1k tokens (1.6%)
System tools: 12.4k tokens (6.2%)
MCP tools: 4.8k tokens (2.4%)
Custom agents: 1.2k tokens (0.6%)
Memory files: 2.9k tokens (1.5%)
Messages: 49.6k tokens (24.8%)
Free space: 126k (63.0%)

Memory files · /memory
└ Project (/Users/ndaen/dev/horizon-web/CLAUDE.md): 2.9k tokens`,
  },
  {
    kind: 'prompt',
    id: 'p-2',
    timestamp: minutesAgo(58),
    text: 'Lance un agent pour auditer la sécurité de toutes les routes d’API, et regarde ce que la doc d’Auth.js conseille pour valider une session dans un middleware.',
    images: [],
  },
  {
    kind: 'turn',
    id: 't-2',
    timestamp: minutesAgo(57),
    model: MODEL,
    blocks: [
      text(
        'Je lance un agent d’audit sur les routes, et je cherche la recommandation d’Auth.js en parallèle.',
      ),
      tool(
        'toolu_agent_audit',
        'Agent',
        {
          description: 'Auditer la sécurité des routes d’API',
          subagent_type: 'security-auditor',
          model: 'sonnet',
          prompt: AUDIT_PROMPT,
        },
        ok(
          'Audit terminé : 6 routes. Une seule est réellement exposée : `/api/webhooks/stripe` ne vérifie pas la signature Stripe.\n\nagentId: a1b2c3d (for resuming to continue this agent’s work if needed)',
        ),
      ),
      tool(
        'toolu_websearch',
        'WebSearch',
        { query: 'Auth.js v5 middleware validate session' },
        ok(
          'Web search results for query: "Auth.js v5 middleware validate session"\n\nLinks: [{"title":"Protecting Resources | Auth.js","url":"https://authjs.dev/getting-started/session-management/protecting"},{"title":"Migrating to v5 | Auth.js","url":"https://authjs.dev/getting-started/migrating-to-v5"},{"title":"Routing: Middleware | Next.js","url":"https://nextjs.org/docs/app/building-your-application/routing/middleware"},{"title":"Session strategies | Auth.js","url":"https://authjs.dev/concepts/session-strategies"}]\n\nAuth.js v5 recommande d’exporter `auth` comme middleware et de garder les contrôles fins dans les routes.',
        ),
      ),
      tool(
        'toolu_webfetch',
        'WebFetch',
        {
          url: 'https://authjs.dev/getting-started/session-management/protecting',
          prompt: 'Comment protéger des routes avec le middleware ?',
        },
        ok(`## Protéger des routes avec Auth.js v5

- Exporter \`auth\` depuis \`auth.ts\` et s’en servir comme middleware (\`export { auth as middleware }\`).
- Le middleware tourne sur l’Edge : n’y faire que des vérifications légères (présence et validité du jeton).
- Les contrôles fins (rôles, propriétaire d’une ressource) restent dans les routes.
- \`matcher\` dans \`config\` limite les chemins traités par le middleware.`),
      ),
      text(
        'L’agent a trouvé **un vrai trou** : la route des webhooks Stripe ne vérifie pas la signature (src/app/api/webhooks/stripe/route.ts). Le reste suit ce que recommande Auth.js : vérification légère dans le middleware, contrôles fins dans les routes.\n\nAvant de corriger, deux questions :',
      ),
      tool(
        'toolu_ask',
        'AskUserQuestion',
        {
          questions: [
            {
              question: 'Comment corriger la route des webhooks ?',
              header: 'Webhooks',
              multiSelect: false,
              options: [
                {
                  label: 'Vérifier la signature',
                  description: 'stripe.webhooks.constructEvent avec STRIPE_WEBHOOK_SECRET',
                },
                { label: 'Désactiver la route', description: 'en attendant une vraie correction' },
              ],
            },
            {
              question: 'Quelles routes ajouter aux routes publiques ?',
              header: 'Routes',
              multiSelect: true,
              options: [{ label: '/api/webhooks/*' }, { label: '/api/status' }, { label: '/api/og' }],
            },
          ],
        },
        ok(
          'User has answered your questions: "Comment corriger la route des webhooks ?"="Vérifier la signature", "Quelles routes ajouter aux routes publiques ?"="/api/webhooks/*, /api/og". You can now continue with the user\'s answers in mind.',
        ),
      ),
      tool(
        'toolu_plan',
        'ExitPlanMode',
        {
          plan: `# Corriger la route des webhooks Stripe

1. Lire le corps brut de la requête (\`await req.text()\`), pas \`req.json()\`.
2. Vérifier la signature avec \`stripe.webhooks.constructEvent(body, signature, secret)\`.
3. Renvoyer \`400\` si la signature est invalide, sans détail dans la réponse.
4. Ajouter \`/api/webhooks/*\` et \`/api/og\` à \`PUBLIC_ROUTES\`.
5. Ajouter un test avec une signature invalide dans \`tests/webhooks.test.ts\`.

Fichiers touchés : src/app/api/webhooks/stripe/route.ts, src/middleware/publicRoutes.ts et tests/webhooks.test.ts.`,
        },
        ok(
          'User has approved your plan. You can now start coding. Start with updating your todo list if applicable',
        ),
      ),
    ],
  },
  {
    kind: 'turn',
    id: 't-3',
    timestamp: minutesAgo(45),
    model: MODEL,
    blocks: [
      text('Je commence par la route des webhooks.'),
      tool(
        'toolu_edit_stripe',
        'Edit',
        {
          file_path: abs('src/app/api/webhooks/stripe/route.ts'),
          old_string: '  const event = await req.json()',
          new_string:
            "  const body = await req.text()\n  const signature = req.headers.get('stripe-signature') ?? ''\n  const event = stripe.webhooks.constructEvent(body, signature, webhookSecret ?? '')",
        },
        fail(
          "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.",
        ),
      ),
    ],
  },
  { kind: 'notice', id: 'n-1', timestamp: minutesAgo(44), text: 'Requête interrompue par l’utilisateur' },
  {
    kind: 'prompt',
    id: 'p-3',
    timestamp: minutesAgo(5),
    text: 'Attends, garde le corps en JSON pour l’instant : on traitera la signature dans un ticket à part. Continue avec le reste du plan, et migre aussi la route d’export.',
    images: [],
  },
  {
    kind: 'turn',
    id: 't-4',
    timestamp: minutesAgo(4),
    model: MODEL,
    blocks: [
      text(
        'D’accord, je garde `req.json()`. Je confie la route d’export à un agent en arrière-plan pendant que je m’occupe des routes publiques.',
      ),
      tool(
        'toolu_agent_export',
        'Agent',
        {
          description: 'Migrer la route d’export',
          subagent_type: 'general-purpose',
          run_in_background: true,
          prompt: EXPORT_PROMPT,
        },
        ok(
          'Async agent launched successfully.\nagentId: d4e5f6a (internal ID, do not mention it to the user)\nThe agent is working in the background. You will be notified automatically when it completes.',
        ),
      ),
      tool(
        'toolu_read_public',
        'Read',
        { file_path: abs('src/middleware/publicRoutes.ts') },
        ok(numbered(PUBLIC_ROUTES_TS)),
      ),
      tool(
        'toolu_edit_public',
        'Edit',
        {
          file_path: abs('src/middleware/publicRoutes.ts'),
          old_string: "export const PUBLIC_ROUTES = ['/api/health', '/api/auth'] as const",
          new_string:
            "export const PUBLIC_ROUTES = ['/api/health', '/api/auth', '/api/webhooks', '/api/og'] as const",
        },
        ok(
          'The file /Users/ndaen/dev/horizon-web/src/middleware/publicRoutes.ts has been updated successfully.',
        ),
      ),
      tool(
        'toolu_bash_build',
        'Bash',
        { command: 'npm run build', description: 'Compile l’app pour la production' },
        ok(
          `> horizon-web@0.4.0 build
> next build

   ▲ Next.js 15.4.2
   - Environments: .env.local

   Creating an optimized production build ...
 ✓ Compiled successfully in 14.2s
   Linting and checking validity of types ...
   Collecting page data ...
 ✓ Generating static pages (24/24)
   Finalizing page optimization ...

Route (app)                                 Size  First Load JS
┌ ○ /                                     5.2 kB         118 kB
├ ○ /_not-found                            988 B         103 kB
├ ƒ /api/auth/[...nextauth]                152 B         102 kB
├ ƒ /api/billing                           152 B         102 kB`,
          {
            persistedPath:
              '/Users/ndaen/.claude/projects/-Users-ndaen-dev-horizon-web/exemple-chat/tool-results/toolu_bash_build.txt',
          },
        ),
      ),
      text(
        'Le build passe. J’ouvre un ticket pour la signature des webhooks, puisque tu préfères la traiter à part :',
      ),
      tool(
        'toolu_linear',
        'mcp__linear__create_issue',
        {
          title: 'Vérifier la signature des webhooks Stripe',
          team: 'WEB',
          priority: 2,
          description:
            'La route src/app/api/webhooks/stripe/route.ts lit le secret mais n’appelle pas constructEvent.',
        },
        ok(
          'Ticket WEB-412 créé : « Vérifier la signature des webhooks Stripe » (priorité haute)\nhttps://linear.app/horizon/issue/WEB-412',
        ),
      ),
      text(
        'Ticket [WEB-412](https://linear.app/horizon/issue/WEB-412) ouvert. Je relance toute la suite de tests :',
      ),
      tool('toolu_bash_all', 'Bash', { command: 'npm test', description: 'Lance toute la suite de tests' }),
    ],
  },
]

export const sampleConversation: Conversation = {
  sessionId: 'exemple-chat-phase-2',
  cwd: CWD,
  items,
  agents: {
    [auditAgent.toolUseId]: auditAgent,
    [stripeAgent.toolUseId]: stripeAgent,
    [exportAgent.toolUseId]: exportAgent,
  },
  startsAtCompaction: true,
}

function suffixItem(item: TranscriptItem, suffix: string): TranscriptItem {
  if (item.kind !== 'turn') return { ...item, id: `${item.id}${suffix}` }
  return {
    ...item,
    id: `${item.id}${suffix}`,
    blocks: item.blocks.map((b) =>
      b.type === 'tool' ? { ...b, call: { ...b.call, id: `${b.call.id}${suffix}` } } : b,
    ),
  }
}

/** L'exemple répété `times` fois (identifiants suffixés), pour éprouver la virtualisation sur une longue session. */
export function repeatedSample(times: number): Conversation {
  const repeatedItems: TranscriptItem[] = []
  const agents: Record<string, AgentNode> = {}
  for (let i = 0; i < times; i++) {
    const suffix = `~${i}`
    repeatedItems.push(...sampleConversation.items.map((item) => suffixItem(item, suffix)))
    for (const agent of Object.values(sampleConversation.agents)) {
      const toolUseId = `${agent.toolUseId}${suffix}`
      agents[toolUseId] = { ...agent, toolUseId, items: agent.items.map((item) => suffixItem(item, suffix)) }
    }
  }
  return {
    ...sampleConversation,
    sessionId: `${sampleConversation.sessionId}-x${times}`,
    items: repeatedItems,
    agents,
  }
}

// ─── États des cartes d'agents et de tâches de fond ─────────────────────────

const LAUNCHED =
  'Async agent launched successfully.\nThe agent is working in the background. You will be notified automatically when it completes.'

const miniAgent = (id: string, extra: Partial<AgentNode>): AgentNode => ({
  toolUseId: `toolu_s_${id}`,
  agentId: `s${id}`,
  agentType: 'general-purpose',
  model: 'claude-sonnet-4-5-20250929',
  status: 'done',
  depth: 1,
  background: false,
  items: [],
  ...extra,
})

const miniThread = (id: string, prompt: string, step: ToolResult | null, last: string): TranscriptItem[] => [
  { kind: 'prompt', id: `s${id}-p`, timestamp: minutesAgo(2), text: prompt, images: [] },
  {
    kind: 'turn',
    id: `s${id}-t`,
    timestamp: minutesAgo(2),
    blocks: [
      ...(step ? [tool(`toolu_s${id}_read`, 'Read', { file_path: abs('src/lib/session.ts') }, step)] : []),
      text(last),
    ],
  },
]

const stateAgents: AgentNode[] = [
  miniAgent('run', {
    agentType: 'Explore',
    description: 'Cartographier les routes d’API',
    status: 'running',
    background: true,
    startedAt: loadedAt - 83_000,
    usage: { tokens: 8200, toolUses: 4 },
    items: miniThread(
      'run',
      'Liste les routes d’API et leur protection.',
      ok(numbered(SESSION_TS)),
      'Je lis la suite…',
    ),
  }),
  miniAgent('stop', {
    description: 'Migrer les tests du middleware',
    status: 'stopped',
    startedAt: loadedAt - 190_000,
    endedAt: loadedAt - 140_000,
    usage: { tokens: 15400, toolUses: 9 },
    items: miniThread('stop', 'Migre les tests du middleware.', null, 'Début de la migration…'),
  }),
  miniAgent('lost', {
    description: 'Rechercher les usages de verifyToken',
    status: 'unknown',
    background: true,
    startedAt: loadedAt - 600_000,
    usage: { tokens: 3100, toolUses: 2 },
    items: miniThread('lost', 'Cherche les usages de verifyToken.', null, 'Je commence par un Grep.'),
  }),
  miniAgent('bg', {
    agentType: 'security-auditor',
    description: 'Auditer les dépendances',
    background: true,
    startedAt: loadedAt - 420_000,
    endedAt: loadedAt - 330_000,
    usage: { tokens: 22800, toolUses: 7, durationMs: 90_000 },
    report:
      'Audit terminé : **2 dépendances** à mettre à jour.\n\n| Paquet | Version | Correctif |\n|---|---|---|\n| `jose` | 5.2.0 | 5.2.4 |\n| `next` | 15.4.2 | 15.4.5 |',
    items: miniThread('bg', 'Audite les dépendances.', null, 'Audit terminé.'),
  }),
]

const agentCall = (agent: AgentNode, resultText: string | null, background: boolean): TurnBlock =>
  tool(
    agent.toolUseId,
    'Agent',
    {
      description: agent.description,
      subagent_type: agent.agentType,
      // Omis : le CLI lance quand même en fond ; la carte lit `agent.background`.
      ...(background ? {} : { run_in_background: false }),
      prompt: agent.items[0]?.kind === 'prompt' ? agent.items[0].text : '',
    },
    resultText ? ok(resultText) : undefined,
  )

const [runAgent, stopAgent, lostAgent, bgAgent] = stateAgents as [AgentNode, AgentNode, AgentNode, AgentNode]

/** Cartes pour les états des tâches 4 à 6 : en cours, arrêté, interrompu, de fond avec rapport, Bash de fond. */
export const agentStatesSample: Conversation = {
  sessionId: 'exemple-etats-agents',
  cwd: CWD,
  startsAtCompaction: false,
  items: [
    {
      kind: 'turn',
      id: 'st-1',
      timestamp: minutesAgo(3),
      model: MODEL,
      blocks: [
        text('Voici les états possibles d’un agent et d’une tâche de fond.'),
        agentCall(runAgent, null, true),
        agentCall(stopAgent, 'The user doesn’t want to proceed. Agent stopped.', false),
        agentCall(lostAgent, LAUNCHED, true),
        agentCall(bgAgent, LAUNCHED, true),
        text('Une compilation lancée en fond, terminée depuis :'),
        {
          type: 'tool',
          call: {
            id: 'toolu_s_bash_done',
            name: 'Bash',
            input: { command: 'npm run build', description: 'Compile l’app', run_in_background: true },
            result: ok('Command running in background with ID: bdone01. Output is being written to a file.'),
            completion: { status: 'completed', summary: 'Command "npm run build" completed (exit code 0)' },
          },
        },
        text('Les tests de bout en bout ont échoué :'),
        {
          type: 'tool',
          call: {
            id: 'toolu_s_bash_fail',
            name: 'Bash',
            input: { command: 'npm run e2e', description: 'Tests de bout en bout', run_in_background: true },
            result: ok('Command running in background with ID: bfail01.'),
            completion: { status: 'failed', summary: 'Command "npm run e2e" failed (exit code 1)' },
          },
        },
        text('Et un serveur toujours en cours :'),
        tool(
          'toolu_s_bash_run',
          'Bash',
          { command: 'npm run dev', description: 'Serveur de développement', run_in_background: true },
          ok('Command running in background with ID: brun01.'),
        ),
      ],
    },
  ],
  agents: Object.fromEntries(stateAgents.map((a) => [a.toolUseId, a])),
}

/** Les tâches du run qui accompagnent `agentStatesSample` : un agent et un Bash de fond en cours. */
export const sampleTasks: RunTask[] = [
  {
    id: runAgent.agentId,
    kind: 'agent',
    toolUseId: runAgent.toolUseId,
    description: runAgent.description ?? '',
    ...(runAgent.agentType ? { agentType: runAgent.agentType } : {}),
    status: 'running',
    background: true,
    startedAt: loadedAt - 83_000,
    usage: { tokens: 8200, toolUses: 4 },
  },
  {
    id: 'brun01',
    kind: 'bash',
    toolUseId: 'toolu_s_bash_run',
    description: 'Serveur de développement',
    status: 'running',
    background: true,
    startedAt: loadedAt - 312_000,
  },
]
