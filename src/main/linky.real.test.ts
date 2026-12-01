/**
 * Test RÉEL : la vraie CLI `linky` de Noah, sous le PATH de l'app lancée du Dock
 * (`/usr/bin:/bin:/usr/sbin:/sbin`, donc `/usr/bin/python3`). Sauté sauf si `WALLY_LINKY_REAL=1` :
 * `linky ls` interroge l'API de chaque domaine et fait le ménage de Linky (pages disparues ou échues).
 * Ne publie rien.
 *
 *   WALLY_LINKY_REAL=1 npx vitest run src/main/linky.real.test.ts
 */
import { describe, expect, it } from 'vitest'
import { run } from './files/exec'
import { findLinky, LinkyService, parsePages } from './linky'

const REAL = process.env.WALLY_LINKY_REAL === '1'
const DOCK_PATH = '/usr/bin:/bin:/usr/sbin:/sbin'
const env = { ...process.env, PATH: DOCK_PATH, WALLY_LINKY_CLI: undefined }

describe.skipIf(!REAL)('la vraie CLI Linky, sous le PATH du Dock', { timeout: 200_000 }, () => {
  const cli = findLinky(env)

  it('est trouvée et donne ses domaines', async () => {
    expect(cli).not.toBeNull()
    const info = await new LinkyService({ cli, env }).info()
    expect(info?.domains.length).toBeGreaterThan(0)
    expect(info?.domains.filter((d) => d.default)).toHaveLength(1)
  })

  it('liste les pages en ligne (HTTPS avec /usr/bin/python3)', async () => {
    const result = await run(cli as string, ['ls', '--json'], {
      env: { ...env, LINKY_NO_COPY: '1' },
      stderr: true,
      timeoutMs: 180_000,
    })
    expect(result.code, result.stderr.toString()).toBe(0)
    const pages = parsePages(JSON.parse(result.stdout.toString()))
    console.log(`[linky réel] ${pages.length} page(s), ${pages.filter((p) => p.online).length} en ligne`)
    // Une page hors ligne voudrait dire que l'API n'a pas répondu (HTTPS cassé sous Python 3.9 ?).
    expect(pages.every((p) => p.online)).toBe(true)
  })
})
