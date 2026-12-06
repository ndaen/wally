import { describe, expect, it } from 'vitest'
import { isNewer, parseVersion, Updater, type UpdateState } from './updater'

const release = (over: Record<string, unknown> = {}) => ({
  tag_name: 'v0.2.0',
  body: 'Notes',
  assets: [
    { name: 'Wally-0.2.0-arm64.zip.blockmap', browser_download_url: 'https://x/b' },
    { name: 'Wally-0.2.0-arm64.zip', browser_download_url: 'https://x/w.zip' },
  ],
  ...over,
})

function setup(response: () => Promise<unknown>, currentVersion = '0.1.0') {
  const logs: string[] = []
  const changes: UpdateState[] = []
  const updater = new Updater({
    currentVersion,
    fetch: response as never,
    log: (m) => logs.push(m),
    onChange: (s) => changes.push(s),
  })
  return { updater, logs, changes }
}
const ok = (body: unknown) => async () => ({ ok: true, status: 200, json: async () => body })
const fail = (status: number) => async () => ({ ok: false, status, json: async () => ({}) })

describe('versions', () => {
  it('parse et compare', () => {
    expect(parseVersion('v1.2.3')).toEqual([1, 2, 3])
    expect(parseVersion('nope')).toBeNull()
    expect(isNewer('0.10.0', '0.9.9')).toBe(true)
    expect(isNewer('0.1.0', '0.1.0')).toBe(false)
    expect(isNewer('0.0.9', '0.1.0')).toBe(false)
    expect(isNewer('x', '0.1.0')).toBe(false)
  })
})

describe('Updater.check', () => {
  it('release plus récente → available avec l’asset .zip', async () => {
    const { updater, changes } = setup(ok(release()))
    const s = await updater.check()
    expect(s).toMatchObject({
      status: 'available',
      version: '0.2.0',
      assetUrl: 'https://x/w.zip',
      notes: 'Notes',
    })
    expect(changes).toHaveLength(1)
  })

  it('un second check identique n’émet rien de plus', async () => {
    const { updater, changes } = setup(ok(release()))
    await updater.check()
    await updater.check()
    expect(changes).toHaveLength(1)
  })

  it('version identique ou plus ancienne → idle', async () => {
    expect((await setup(ok(release({ tag_name: 'v0.1.0' }))).updater.check()).status).toBe('idle')
    expect((await setup(ok(release({ tag_name: 'v0.0.5' }))).updater.check()).status).toBe('idle')
  })

  it('sans asset .zip, brouillon ou préversion → idle', async () => {
    expect((await setup(ok(release({ assets: [] }))).updater.check()).status).toBe('idle')
    expect((await setup(ok(release({ draft: true }))).updater.check()).status).toBe('idle')
    expect((await setup(ok(release({ prerelease: true }))).updater.check()).status).toBe('idle')
  })

  it.each([404, 403])('HTTP %i → silencieux, état inchangé', async (code) => {
    const { updater, logs, changes } = setup(fail(code))
    expect((await updater.check()).status).toBe('idle')
    expect(logs[0]).toContain(String(code))
    expect(changes).toHaveLength(0)
  })

  it('JSON invalide et hors ligne → silencieux', async () => {
    const bad = setup(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('bad json')
      },
    }))
    expect((await bad.updater.check()).status).toBe('idle')
    const off = setup(async () => {
      throw new TypeError('fetch failed')
    })
    expect((await off.updater.check()).status).toBe('idle')
    expect(off.logs[0]).toContain('fetch failed')
  })

  it('une erreur ne fait pas oublier une mise à jour déjà détectée', async () => {
    let n = 0
    const { updater } = setup(async () => (n++ === 0 ? ok(release())() : fail(403)()))
    await updater.check()
    expect((await updater.check()).status).toBe('available')
  })

  it('ne touche pas à un téléchargement en cours', async () => {
    const { updater } = setup(ok(release()))
    updater.setState({ status: 'downloading', version: '0.2.0', progress: 0.5 })
    expect((await updater.check()).status).toBe('downloading')
  })

  it('appels simultanés partagés', async () => {
    let calls = 0
    const { updater } = setup(async () => {
      calls++
      return ok(release())()
    })
    await Promise.all([updater.check(), updater.check()])
    expect(calls).toBe(1)
  })

  it.each(['v0.2.0', 'v0.1.0'])(
    'un téléchargement lancé pendant la requête (%s) n’est pas écrasé',
    async (tag) => {
      const holder: { u?: Updater } = {}
      const { updater, changes } = setup(async () => {
        holder.u?.setState({ status: 'downloading', version: '0.2.0', progress: 0 })
        return ok(release({ tag_name: tag }))()
      })
      holder.u = updater
      updater.setState({ status: 'available', version: '0.2.0', assetUrl: 'u', assetName: 'n', notes: '' })
      expect((await updater.check()).status).toBe('downloading')
      expect(changes.at(-1)?.status).toBe('downloading')
    },
  )
})
