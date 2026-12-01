import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SettingsStore } from './settings'

const dir = () => mkdtemp(join(tmpdir(), 'wally-settings-'))

describe('SettingsStore', () => {
  it('défauts, puis persistance des notifications', async () => {
    const file = join(await dir(), 'sub', 'settings.json')
    const store = new SettingsStore(file, null)
    await store.load()
    expect(store.get()).toEqual({ notifications: true, openAtLogin: false })
    expect(await store.set({ notifications: false, openAtLogin: true })).toEqual({
      notifications: false,
      openAtLogin: true,
    })
    const again = new SettingsStore(file, null)
    await again.load()
    expect(again.notificationsEnabled).toBe(false)
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ notifications: false })
  })

  it('lecture tolérante', async () => {
    const file = join(await dir(), 'settings.json')
    await writeFile(file, '{ pas du json')
    const store = new SettingsStore(file, null)
    await store.load()
    expect(store.notificationsEnabled).toBe(true)
    await writeFile(file, JSON.stringify({ notifications: 'oui' }))
    await store.load()
    expect(store.notificationsEnabled).toBe(true)
  })

  it('openAtLogin passe par le système quand il est fourni', async () => {
    let login = false
    const store = new SettingsStore(join(await dir(), 's.json'), {
      get: () => login,
      set: (v) => (login = v),
    })
    await store.set({ openAtLogin: true })
    expect(login).toBe(true)
    expect(store.get().openAtLogin).toBe(true)
  })

  it('retour arrière en mémoire si l’écriture échoue', async () => {
    const f = join(await dir(), 'f')
    await writeFile(f, 'ordinaire')
    const store = new SettingsStore(join(f, 'settings.json'), null)
    await expect(store.set({ notifications: false })).rejects.toThrow()
    expect(store.notificationsEnabled).toBe(true)
  })
})
