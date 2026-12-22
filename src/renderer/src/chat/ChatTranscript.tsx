import type { Conversation, TranscriptItem } from '@shared/model'
import { MessageSquare } from 'lucide-react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { type FollowOutput, Virtuoso, type VirtuosoHandle } from 'react-virtuoso'
import {
  AgentsContext,
  type ChatActions,
  ChatActionsContext,
  ExpansionContext,
  type OpenFileOptions,
} from './context'
import { ItemView } from './items'
import { unbranchableTurns } from './lib/branchCut'
import { resolvePath } from './lib/paths'
import { replaceEqualDeep } from './lib/stable'
import { cx } from './ui'

export interface ChatTranscriptProps {
  /** La conversation affichée ; `null` tant qu'aucune session n'est ouverte. */
  conversation: Conversation | null
  /**
   * Clic sur un chemin de fichier (texte, code en ligne, cartes d'outils). Reçoit un chemin absolu
   * (résolu depuis `conversation.cwd`) ou commençant par `~/`, et la ligne quand elle est connue.
   */
  onOpenFile: (path: string, line?: number, options?: OpenFileOptions) => void
  /** Message quand la conversation est vide ou absente (ex. nouvelle session). */
  empty?: { title: string; hint: string }
}

/** Espacement après chaque élément : large entre deux messages, serré pour les lignes discrètes. */
const SPACING: Record<TranscriptItem['kind'], string> = {
  prompt: 'pb-9',
  turn: 'pb-9',
  command: 'pb-7',
  compaction: 'pb-7',
  notice: 'pb-7',
}

const Row = memo(function Row({ item }: { item: TranscriptItem }) {
  return (
    <div className={cx('mx-auto w-full max-w-[760px] px-6', SPACING[item.kind])}>
      <ItemView item={item} />
    </div>
  )
})

const renderItem = (_index: number, item: TranscriptItem) => <Row item={item} />
const itemKey = (_index: number, item: TranscriptItem) => item.id
const Spacer = () => <div className="h-9" />
const COMPONENTS = { Header: Spacer, Footer: Spacer }

/**
 * Le fil d'une conversation : liste virtualisée (react-virtuoso) qui démarre en bas, suit les
 * nouveaux messages quand on est en bas, et garde l'état déplié des éléments démontés.
 */
export function ChatTranscript({ conversation, onOpenFile, empty }: ChatTranscriptProps) {
  // Partage structurel avec la version précédente : seuls les éléments modifiés changent d'identité.
  const previous = useRef<Conversation | null>(null)
  const stable = useMemo(() => {
    const prev = previous.current
    const next =
      conversation && prev && prev.sessionId === conversation.sessionId
        ? replaceEqualDeep(prev, conversation)
        : conversation
    previous.current = next
    return next
  }, [conversation])

  if (empty && (!stable || stable.items.length === 0)) return <EmptyState {...empty} />
  if (!stable) {
    return <EmptyState title="Aucune session ouverte" hint="Choisis une session dans la colonne de gauche." />
  }
  if (stable.items.length === 0) {
    return <EmptyState title="Conversation vide" hint="Cette session ne contient encore aucun message." />
  }
  return <TranscriptList key={stable.sessionId} conversation={stable} onOpenFile={onOpenFile} />
}

function TranscriptList({
  conversation,
  onOpenFile,
}: {
  conversation: Conversation
  onOpenFile: ChatTranscriptProps['onOpenFile']
}) {
  const virtuoso = useRef<VirtuosoHandle>(null)
  /**
   * Collé au bas : suivre ce qui arrive. Seul l'utilisateur décolle la liste (en remontant) ; une
   * réponse qui grandit vite ferait sinon croire à Virtuoso qu'on a quitté le bas.
   */
  const stick = useRef(true)
  const openFileRef = useRef(onOpenFile)
  useLayoutEffect(() => {
    openFileRef.current = onOpenFile
  })
  // Un état déplié par conversation : la liste est remontée (clé) quand on change de session.
  const [expansion] = useState(() => new Map<string, boolean>())
  const { cwd, items, agents } = conversation

  const toBottom = useCallback(() => {
    if (stick.current) virtuoso.current?.scrollTo({ top: Number.MAX_SAFE_INTEGER })
  }, [])

  const firstPromptId = firstPromptOf(items)
  const blockedKey = useMemo(() => unbranchableTurns(items), [items])
  const actions = useMemo<ChatActions>(
    () => ({
      cwd,
      resolve: (path) => resolvePath(path, cwd),
      openFile: (path, line, options) => openFileRef.current(resolvePath(path, cwd), line, options),
      contentResized: toBottom,
      firstPromptId,
      unbranchable: new Set(blockedKey.split(' ')),
    }),
    [cwd, toBottom, firstPromptId, blockedKey],
  )

  // En direct, le dernier tour grandit (texte, résultats d'outils, sous-agents) sans que le nombre
  // d'éléments change : recoller au bas si on y était. Grâce au partage structurel, `conversation`
  // ne change d'identité que si son contenu a changé. Un prompt qu'on vient d'envoyer ramène
  // toujours au bas, même si on lisait plus haut.
  const seenPrompt = useRef<string | null>(lastPromptId(items))
  useEffect(() => {
    void conversation
    const promptId = lastPromptId(items)
    if (promptId && promptId !== seenPrompt.current) stick.current = true
    seenPrompt.current = promptId
    toBottom()
  }, [conversation, items, toBottom])

  const followOutput: FollowOutput = useCallback((): 'auto' | false => (stick.current ? 'auto' : false), [])
  // Remonter (molette, trackpad, clavier) décolle ; revenir tout en bas recolle.
  const scrollerRef = useCallback((el: HTMLElement | Window | null) => {
    if (!(el instanceof HTMLElement)) return
    el.addEventListener('wheel', (e) => {
      if (e.deltaY < 0) stick.current = false
    })
    el.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'PageUp', 'Home'].includes(e.key)) stick.current = false
    })
  }, [])

  return (
    <ChatActionsContext.Provider value={actions}>
      <AgentsContext.Provider value={agents}>
        <ExpansionContext.Provider value={expansion}>
          <Virtuoso
            ref={virtuoso}
            style={{ height: '100%' }}
            data={items}
            computeItemKey={itemKey}
            itemContent={renderItem}
            initialTopMostItemIndex={{ index: 'LAST', align: 'end' }}
            followOutput={followOutput}
            scrollerRef={scrollerRef}
            atBottomStateChange={(atBottom) => {
              if (atBottom) stick.current = true
            }}
            increaseViewportBy={{ top: 800, bottom: 800 }}
            components={COMPONENTS}
          />
        </ExpansionContext.Provider>
      </AgentsContext.Provider>
    </ChatActionsContext.Provider>
  )
}

/** Le premier prompt, tant qu'aucune compaction ne le précède (après une compaction, tout prompt a un parent). */
function firstPromptOf(items: readonly TranscriptItem[]): string | null {
  for (const item of items) {
    if (item.kind === 'compaction') return null
    if (item.kind === 'prompt') return item.id
  }
  return null
}

function lastPromptId(items: readonly TranscriptItem[]): string | null {
  const last = items[items.length - 1]
  return last?.kind === 'prompt' ? last.id : null
}

function EmptyState({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="grid h-full place-items-center px-6">
      <div className="flex flex-col items-center text-center">
        <div className="mb-3 grid size-9 place-items-center rounded-lg border border-line bg-card text-ink-faint">
          <MessageSquare size={16} strokeWidth={1.75} />
        </div>
        <p className="text-[13px] font-medium text-ink">{title}</p>
        <p className="mt-1 text-[12px] text-ink-muted">{hint}</p>
      </div>
    </div>
  )
}
