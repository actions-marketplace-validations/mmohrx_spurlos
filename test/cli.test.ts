import { execFile, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'

// each run starts a process, some tests several: more than the default 5 s on a slow CI machine
vi.setConfig({ testTimeout: 30_000 })

// only what the CLI decides before it opens a page: these runs need no network
const cli = (...args: string[]) => spawnSync(process.execPath, ['src/cli.ts', ...args], { encoding: 'utf8', env: { ...process.env, SPURLOS_LANG: 'de' } })
const dir = mkdtempSync(join(tmpdir(), 'spurlos-'))

test('a baseline that is missing or no output of --json ends with exit code 2 before any scan', () => {
  const missing = cli('shop.example', '--baseline', join(dir, 'fehlt.json'))
  expect(missing.status).toBe(2)
  expect(missing.stderr).toContain('ließ sich nicht lesen')

  const file = join(dir, 'kaputt.json')
  writeFileSync(file, '{"scan": {}}')
  expect(cli('shop.example', '--baseline', file)).toMatchObject({ status: 2, stderr: expect.stringContaining('keine Ausgabe von spurlos --json') })
  writeFileSync(file, 'kein json')
  expect(cli('shop.example', '--baseline', file).status).toBe(2)
})

test('a baseline whose findings cannot be read is said to be broken, not the page', () => {
  const file = join(dir, 'leer.json')
  for (const body of ['{"results":[null]}', '{"results":[{"check":"third-party","hosts":[null]}]}']) {
    writeFileSync(file, body)
    expect(cli('shop.example', '--baseline', file)).toMatchObject({ status: 2, stderr: expect.stringContaining('keine Ausgabe von spurlos --json') })
  }
})

test('several -o go by their extensions, without a format flag', () => {
  expect(cli('shop.example', '--json', '-o', join(dir, 'a.json'), '-o', join(dir, 'a.html'))).toMatchObject({ status: 2, stderr: expect.stringContaining('Mit mehreren -o') })
})

test('a login applies to one origin only', () => {
  const r = spawnSync(process.execPath, ['src/cli.ts', 'staging.firma.de', 'www.partner.de'], { encoding: 'utf8', env: { ...process.env, SPURLOS_LANG: 'de', SPURLOS_AUTH: 'team:geheim' } })
  expect(r).toMatchObject({ status: 2, stderr: expect.stringContaining('gelten nur für eine Adresse') })
})

test('every address is checked before the first scan', () => {
  expect(cli('shop.example', 'http://')).toMatchObject({ status: 2, stderr: expect.stringContaining('http:// ist keine gültige Adresse.') })
})

test('--own takes host names only', () => {
  for (const value of ['https://cdn.firma.de', 'cdn', 'cdn.firma.de/bilder']) {
    expect(cli('shop.example', '--own', value)).toMatchObject({ status: 2, stderr: expect.stringContaining('--own braucht einen Hostnamen') })
  }
  expect(cli('shop.example', '--own', 'bilderdienst.net,cdn')).toMatchObject({ status: 2, stderr: expect.stringContaining('nicht cdn.') })
})

test('--sarif is one format among the others', () => {
  expect(cli('shop.example', '--json', '--sarif')).toMatchObject({ status: 2, stderr: expect.stringContaining('--json, --html, --pdf und --sarif gehen nur einzeln.') })
})

test('--pages takes a number from 1 to 10', () => {
  for (const value of ['0', '11', 'viele', '2.5', '']) {
    expect(cli('shop.example', `--pages=${value}`)).toMatchObject({ status: 2, stderr: expect.stringContaining('--pages braucht eine Zahl von 1 bis 10') })
  }
  expect(cli('mcp', '--pages', '3')).toMatchObject({ status: 2, stderr: expect.stringContaining('nicht --pages') })
})

test('a download, a login or an error page among the links is said and left out, and does not end the run with 2', { timeout: 60_000 }, async () => {
  // a server of its own on this machine: the exit code only shows in the real CLI
  const server = createServer((req, res) => {
    if (req.url === '/prospekt') res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment' }).end('x')
    else if (req.url === '/kunden') res.writeHead(401).end()
    else if (req.url === '/kaputt') res.writeHead(500, { 'content-type': 'text/html' }).end('kaputt')
    else res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>x</title><a href="/prospekt">P</a><a href="/kunden">K</a><a href="/kaputt">F</a>')
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  try {
    const r = await new Promise<{ code: unknown; stdout: string; stderr: string }>(done =>
      execFile(process.execPath, ['src/cli.ts', url, '--pages', '5', '--json'], { env: { ...process.env, SPURLOS_LANG: 'de', SPURLOS_AUTH: '' } }, (e, stdout, stderr) => done({ code: e?.code ?? 0, stdout, stderr })),
    )
    // red as it is http, not failed
    expect(r.code).toBe(1)
    expect(JSON.parse(r.stdout)).toHaveLength(1)
    expect(r.stderr).toContain(`${url}prospekt ausgelassen, keine Unterseite zum Prüfen: ist ein Download.`)
    expect(r.stderr).toContain(`${url}kunden ausgelassen, keine Unterseite zum Prüfen: verlangt eine Anmeldung.`)
    expect(r.stderr).toContain(`${url}kaputt ausgelassen, keine Unterseite zum Prüfen: antwortet mit Status 500.`)
    expect(r.stderr).toContain(`${url} verlinkt nur 3 passende Unterseiten, gefragt waren 4.`)
  } finally {
    server.close()
  }
})

test('a missing browser is said with the command that downloads it', () => {
  const r = spawnSync(process.execPath, ['src/cli.ts', 'shop.example'], { encoding: 'utf8', env: { ...process.env, SPURLOS_LANG: 'de', PLAYWRIGHT_BROWSERS_PATH: join(dir, 'leer') } })
  expect(r).toMatchObject({ status: 2, stderr: expect.stringContaining('spurlos install-browser') })
  expect(r.stderr).not.toContain('Executable')
})

test('install-browser takes no address or option, and ends with 2 if the download fails', () => {
  expect(cli('install-browser', 'shop.example')).toMatchObject({ status: 2, stderr: expect.stringContaining('nimmt nichts außer --lang') })
  expect(cli('install-browser', '--json')).toMatchObject({ status: 2, stderr: expect.stringContaining('nimmt nichts außer --lang') })
  // into a folder of its own, from a port nothing listens on: no network, and the browsers installed stay as they are
  const env = { ...process.env, SPURLOS_LANG: 'de', PLAYWRIGHT_BROWSERS_PATH: join(dir, 'browser'), PLAYWRIGHT_DOWNLOAD_HOST: 'http://127.0.0.1:9' }
  const r = spawnSync(process.execPath, ['src/cli.ts', 'install-browser'], { encoding: 'utf8', env })
  expect(r).toMatchObject({ status: 2, stderr: expect.stringContaining('ließ sich nicht installieren') })
}, 60_000)

test('--gpc-diff goes neither with --gpc nor with --pages', () => {
  for (const other of [['--gpc'], ['--pages', '3']]) expect(cli('shop.example', '--gpc-diff', ...other)).toMatchObject({ status: 2, stderr: expect.stringContaining('nicht zusammen mit --gpc oder --pages') })
})

test('--gpc-diff opens the page twice without and twice with the signal, and says what goes away', { timeout: 60_000 }, async () => {
  const signals: unknown[] = []
  let broken = false
  const server = createServer((req, res) => {
    if (req.url !== '/' || !req.headers['user-agent']?.includes('Mozilla')) return void res.writeHead(200).end()
    const gpc = req.headers['sec-gpc'] === '1'
    signals.push(gpc)
    // a cookie only for visitors without the signal, one for all, and one with a new name each time
    const cookies = [...(gpc ? [] : ['_fbp=1; Max-Age=9999']), '_ga=1; Max-Age=9999', `r${signals.length}=1; Max-Age=9999`]
    res.writeHead(gpc && broken ? 500 : 200, { 'content-type': 'text/html', 'set-cookie': cookies }).end('<!doctype html><title>x</title>')
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const run = (...args: string[]) =>
    new Promise<{ code: unknown; stdout: string; stderr: string }>(done =>
      execFile(process.execPath, ['src/cli.ts', url, '--gpc-diff', ...args], { env: { ...process.env, SPURLOS_LANG: 'de', SPURLOS_AUTH: '' } }, (e, stdout, stderr) => done({ code: e?.code ?? 0, stdout, stderr })),
    )
  try {
    const json = JSON.parse((await run('--json')).stdout)
    expect(signals.toSorted()).toEqual([false, false, true, true])
    expect(signals[0]).toBe(false)
    expect(json.gpc.gone.map((f: { key: string }) => f.key)).toEqual([expect.stringContaining('cookie _fbp')])
    expect(json.gpc.stays.map((f: { key: string }) => f.key)).toEqual([expect.stringContaining('cookie _ga')])
    expect(json.gpc.new).toEqual([])
    // an error page has no cookies either: that is no answer to the signal
    broken = true
    const failed = await run()
    expect(failed).toMatchObject({ code: 2, stderr: expect.stringContaining('ließ sich nicht mit und ohne GPC vergleichen') })
    expect(failed.stdout).toContain('Cookies und Speicher')
    expect(failed.stdout).not.toContain('Mit Global Privacy Control:')
  } finally {
    server.close()
  }
})

test('a page that never finishes loading gives a report and exit code 2', { timeout: 90_000 }, async () => {
  let opened = 0
  const server = createServer((req, res) => {
    if (req.url === '/haengt.png') return
    if (req.url === '/' && req.headers['user-agent']?.includes('Mozilla')) opened++
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>x</title><img src="/haengt.png">')
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  try {
    // takes the full time a page may load
    const r = await new Promise<{ code: unknown; stdout: string; stderr: string }>(done =>
      execFile(process.execPath, ['src/cli.ts', url, '--json', '--gpc-diff'], { env: { ...process.env, SPURLOS_LANG: 'de', SPURLOS_AUTH: '' } }, (e, stdout, stderr) => done({ code: e?.code ?? 0, stdout, stderr })),
    )
    expect(r).toMatchObject({ code: 2, stderr: expect.stringContaining(`${url} lud nicht fertig, der Bericht ist unvollständig.`) })
    const json = JSON.parse(r.stdout)
    expect(json.scan.incomplete).toBe(true)
    // nothing to compare with, so the page is not opened three more times
    expect(json.gpc).toBeUndefined()
    expect(opened).toBe(1)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
