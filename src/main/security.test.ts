import { describe, expect, it } from 'vitest'
import { type ExpectedPage, hasForbiddenLaunchArg, isPermissionAllowed, isTrustedSender } from './security'

const packaged: ExpectedPage = {
  fileUrl: 'file:///Applications/Wally.app/Contents/Resources/app.asar/out/renderer/index.html',
}
const dev: ExpectedPage = { ...packaged, devOrigin: 'http://localhost:5173' }
const ok = { isMainFrame: true, isMainWindow: true }

describe('isTrustedSender', () => {
  it('accepte la frame principale de la fenêtre principale sur la page attendue', () => {
    expect(isTrustedSender({ url: packaged.fileUrl, ...ok }, packaged)).toBe(true)
    expect(isTrustedSender({ url: `${packaged.fileUrl}#/x?y=1`, ...ok }, packaged)).toBe(true)
  })

  it('refuse une iframe, une autre fenêtre, une frame disparue', () => {
    expect(isTrustedSender({ url: packaged.fileUrl, ...ok, isMainFrame: false }, packaged)).toBe(false)
    expect(isTrustedSender({ url: packaged.fileUrl, ...ok, isMainWindow: false }, packaged)).toBe(false)
    expect(isTrustedSender({ url: null, ...ok }, packaged)).toBe(false)
    expect(isTrustedSender(null, packaged)).toBe(false)
  })

  it('refuse une autre page, un autre schéma, une URL illisible', () => {
    expect(isTrustedSender({ url: 'file:///tmp/evil.html', ...ok }, packaged)).toBe(false)
    expect(isTrustedSender({ url: 'https://evil.example/', ...ok }, packaged)).toBe(false)
    expect(isTrustedSender({ url: 'wally-file://x/index.html', ...ok }, packaged)).toBe(false)
    expect(isTrustedSender({ url: 'about:blank', ...ok }, packaged)).toBe(false)
    expect(isTrustedSender({ url: 'pas une url', ...ok }, packaged)).toBe(false)
    expect(
      isTrustedSender(
        {
          url: 'file://evil/Applications/Wally.app/Contents/Resources/app.asar/out/renderer/index.html',
          ...ok,
        },
        packaged,
      ),
    ).toBe(false) // hôte distant
  })

  it('n’accepte le serveur de dev que s’il est attendu, et sur sa seule origine', () => {
    expect(isTrustedSender({ url: 'http://localhost:5173/', ...ok }, dev)).toBe(true)
    expect(isTrustedSender({ url: 'http://localhost:5173/', ...ok }, packaged)).toBe(false)
    expect(isTrustedSender({ url: 'http://localhost:9999/', ...ok }, dev)).toBe(false)
    expect(isTrustedSender({ url: 'http://evil.example:5173/', ...ok }, dev)).toBe(false)
  })
})

describe('isPermissionAllowed', () => {
  const page = { url: packaged.fileUrl, isMainFrame: true }
  it('refuse tout, sauf l’écriture dans le presse-papiers', () => {
    for (const p of [
      'media',
      'geolocation',
      'notifications',
      'midi',
      'clipboard-read',
      'openExternal',
      'usb',
      '',
    ])
      expect(isPermissionAllowed(p, page, packaged)).toBe(false)
    expect(isPermissionAllowed('clipboard-sanitized-write', page, packaged)).toBe(true)
  })

  it('n’accorde l’écriture qu’à la frame principale de la page attendue', () => {
    const w = 'clipboard-sanitized-write'
    expect(isPermissionAllowed(w, { ...page, isMainFrame: false }, packaged)).toBe(false)
    expect(isPermissionAllowed(w, { url: 'https://evil.example/', isMainFrame: true }, packaged)).toBe(false)
    expect(isPermissionAllowed(w, { url: null, isMainFrame: true }, packaged)).toBe(false)
    expect(isPermissionAllowed(w, null, packaged)).toBe(false)
  })
})

describe('hasForbiddenLaunchArg', () => {
  it.each([
    ['--remote-debugging-port=9222'],
    ['--remote-debugging-pipe'],
    ['--user-data-dir=/tmp/x'],
    ['--inspect'],
    ['--inspect-brk=9229'],
    ['--js-flags=--expose-gc'],
    ['-remote-debugging-port=9222'],
    ['-remote-debugging-pipe'],
    ['-user-data-dir=/tmp/x'],
    ['-js-flags=--expose-gc'],
  ])('refuse %s', (arg) => {
    expect(hasForbiddenLaunchArg(['/Applications/Wally.app/Contents/MacOS/Wally', arg])).toBe(true)
  })

  it('accepte les arguments ordinaires', () => {
    expect(hasForbiddenLaunchArg(['/x/Wally', '--no-sandbox-not', '/tmp/dossier', '-psn_0_12345'])).toBe(
      false,
    )
    expect(hasForbiddenLaunchArg([])).toBe(false)
  })
})
