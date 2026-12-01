import { describe, expect, it } from 'vitest'
import { HISTORY_START, onFirstLine, onLastLine, stepHistory } from './history'

const HISTORY = ['le plus récent', 'le précédent', 'le plus ancien']

describe('stepHistory', () => {
  it('remonte du plus récent au plus ancien en gardant le brouillon', () => {
    const one = stepHistory(HISTORY_START, HISTORY, 'mon brouillon', 'up')
    expect(one).toEqual({ nav: { index: 0, draft: 'mon brouillon' }, text: 'le plus récent' })
    const two = one && stepHistory(one.nav, HISTORY, one.text, 'up')
    expect(two).toEqual({ nav: { index: 1, draft: 'mon brouillon' }, text: 'le précédent' })
  })

  it('s’arrête au plus ancien', () => {
    expect(stepHistory({ index: 2, draft: '' }, HISTORY, 'le plus ancien', 'up')).toBeNull()
    expect(stepHistory(HISTORY_START, [], '', 'up')).toBeNull()
  })

  it('redescend jusqu’au brouillon, puis plus rien', () => {
    const down = stepHistory({ index: 1, draft: 'mon brouillon' }, HISTORY, 'le précédent', 'down')
    expect(down).toEqual({ nav: { index: 0, draft: 'mon brouillon' }, text: 'le plus récent' })
    const bottom = down && stepHistory(down.nav, HISTORY, down.text, 'down')
    expect(bottom).toEqual({ nav: { index: -1, draft: '' }, text: 'mon brouillon' })
    expect(bottom && stepHistory(bottom.nav, HISTORY, bottom.text, 'down')).toBeNull()
  })
})

describe('onFirstLine / onLastLine', () => {
  it('situe le curseur dans un texte de plusieurs lignes', () => {
    const text = 'un\ndeux\ntrois'
    expect(onFirstLine(text, 2)).toBe(true)
    expect(onFirstLine(text, 3)).toBe(false)
    expect(onLastLine(text, 8)).toBe(true)
    expect(onLastLine(text, 7)).toBe(false)
    expect(onFirstLine('', 0) && onLastLine('', 0)).toBe(true)
  })
})
