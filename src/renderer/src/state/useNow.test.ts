import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribeNow } from './useNow'

describe('minuteur partagé de useNow', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('un seul setInterval par période, libéré avec le dernier abonné', () => {
    const spy = vi.spyOn(globalThis, 'setInterval')
    const clear = vi.spyOn(globalThis, 'clearInterval')
    const a = vi.fn()
    const b = vi.fn()
    const offA = subscribeNow(1000, a)
    const offB = subscribeNow(1000, b)
    const offC = subscribeNow(60_000, vi.fn())
    expect(spy).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(2000)
    expect(a).toHaveBeenCalledTimes(2)
    expect(b).toHaveBeenCalledTimes(2)
    offA()
    expect(clear).not.toHaveBeenCalled()
    offB()
    expect(clear).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(2000)
    expect(a).toHaveBeenCalledTimes(2)
    offC()
    expect(clear).toHaveBeenCalledTimes(2)
  })
})
