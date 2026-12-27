import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { issue, judge, readState, seen, stateText, type Known, type Seen, type State } from '../scripts/watch.ts'
import type { Level } from '../src/checks.ts'
import { VERSION } from '../src/scan.ts'

const A = 'https://www.firma.de/'
const f = (key: string, level: Level = 'red'): Known => ({ key, level, name: key })
const saw = (list: Known[], whole = true, url = A): Seen => ({ pages: new Map([[url, list]]), whole })
const nothing: Seen = { pages: new Map(), whole: false }
const state = (...list: Known[]): State => ({ spurlos: VERSION, pages: { [A]: list } })
const keys = (s: State) => s.pages[A]?.map(k => `${k.key} ${k.level}`)

test('the first look at an address is noted, with what either of two checks saw, and is no change', () => {
  expect(judge(undefined, [saw([f('a')])])).toMatchObject({ again: true, started: [A] })
  const r = judge(undefined, [saw([f('a')]), saw([f('b', 'yellow')])])
  expect(r).toMatchObject({ again: false, changes: [], started: [A] })
  expect(r.state.pages[A]).toEqual([{ ...f('a'), sometimes: true }, { ...f('b', 'yellow'), sometimes: true }])
})

test('nothing new needs no second check', () => {
  expect(judge(state(f('a')), [saw([f('a')])])).toMatchObject({ again: false, changes: [], open: [] })
})

test('only what both checks show is a change', () => {
  const old = state(f('a'), f('b'), f('c'))
  expect(judge(old, [saw([f('a'), f('neu')])]).again).toBe(true)
  // b is gone in both, c only in the first; neu is in both, werbung only in the second
  const r = judge(old, [saw([f('a'), f('neu')]), saw([f('a'), f('c'), f('neu'), f('werbung')])])
  expect(r.changes).toEqual([{ url: A, fresh: [f('neu')], gone: [f('b')] }])
  expect(keys(r.state)).toEqual(['a red', 'c red', 'neu red'])
  // c comes and goes: from now on its absence is no news, that of a is
  expect(r.state.pages[A]).toEqual([f('a'), { ...f('c'), sometimes: true }, f('neu')])
  expect(judge(r.state, [saw([f('a'), f('neu')])])).toMatchObject({ again: false, changes: [], state: r.state })
  expect(judge(r.state, [saw([f('neu')]), saw([f('neu')])]).changes).toEqual([{ url: A, fresh: [], gone: [f('a')] }])
  // told once
  expect(judge(r.state, [saw([f('a'), f('c'), f('neu')])])).toMatchObject({ again: false, changes: [] })
})

test('a finding that got worse is a change, one that got milder is remembered as that', () => {
  const worse = judge(state(f('a', 'yellow')), [saw([f('a')]), saw([f('a')])])
  expect(worse.changes[0]?.fresh).toEqual([f('a')])
  expect(keys(worse.state)).toEqual(['a red'])
  // worse in one check only: neither told nor kept
  expect(keys(judge(state(f('a', 'yellow')), [saw([f('a')]), saw([f('a', 'yellow')])]).state)).toEqual(['a yellow'])
  const milder = judge(state(f('a')), [saw([f('a', 'yellow')])])
  expect(milder).toMatchObject({ again: false, changes: [] })
  expect(keys(milder.state)).toEqual(['a yellow'])
})

test('a page that could not be checked changes nothing, and where one failed nothing counts as gone', () => {
  const old = state(f('a'), f('b'))
  expect(judge(old, [nothing]).again).toBe(true)
  expect(judge(old, [nothing, nothing])).toMatchObject({ changes: [], state: old })
  // only one of two worked, and shows a change: left to the next run
  expect(judge(old, [saw([f('a')]), nothing])).toMatchObject({ again: false, changes: [], open: [A], state: old })
  expect(judge(old, [saw([f('a')], false), saw([f('a')], false)])).toMatchObject({ changes: [], state: old })
  // nor is what one of them missed only there sometimes
  expect(judge(old, [saw([f('a')], false), saw([f('a'), f('b')])]).state).toEqual(old)
})

test('subpages count for the address they were found on; an error page or half a page counts for nothing', () => {
  const missing = (...m: string[]) => [{ check: 'headers' as const, level: 'yellow' as const, missing: m, checked: 5, weak: [] }]
  const entries = [
    { scan: { url: A }, results: missing('Referrer-Policy') },
    { scan: { url: `${A}kontakt` }, results: missing('Referrer-Policy', 'Permissions-Policy'), subpage: {} },
    { scan: { url: 'https://andere.de/', status: 503 }, results: missing('X-Frame-Options') },
  ]
  const s = seen(entries, true, 'de')
  expect([...s.pages.keys()]).toEqual([A])
  expect(s.whole).toBe(false)
  expect(s.pages.get(A)!.map(k => k.name)).toEqual(['Sicherheits-Header: Permissions-Policy fehlt', 'Sicherheits-Header: Referrer-Policy fehlt'])
  expect(seen([{ scan: { url: A, incomplete: true }, results: [] }], true, 'de').pages.size).toBe(0)
  expect(seen(entries.slice(0, 2), true, 'de').whole).toBe(true)
})

test('the state has one line per finding and reads back; anything else is refused', () => {
  const s = state(f('a'), f('b', 'yellow'))
  expect(readState(stateText(s))).toEqual(s)
  expect(stateText(s).split('\n').filter(l => l.includes('"key"'))).toHaveLength(2)
  expect(readState(stateText({ spurlos: VERSION, pages: { [A]: [] } }))).toEqual({ spurlos: VERSION, pages: { [A]: [] } })
  for (const bad of ['', '[]', '{"scan":{}}', '{"spurlos":"1","pages":{"x":[null]}}']) expect(readState(bad)).toBeUndefined()
})

test('in the issue, names from the page are code: no mention, no link, no picture', () => {
  const evil = { key: 'x', level: 'red' as const, name: 'a` @torvalds ![x](https://boese.example/p.png)\n# Titel' }
  const { title, body } = issue([{ url: A, fresh: [f('gelb', 'yellow'), evil], gone: [f('b')] }], VERSION, 'de')
  expect(title).toBe('spurlos: 2 neu, 1 weg auf www.firma.de')
  expect(body).toContain("- 🔴 `a' @torvalds ![x](https://boese.example/p.png) # Titel`\n- 🟡 `gelb`\n")
  expect(body).not.toContain('spurlos selbst')
  expect(issue([{ url: A, fresh: [f('a')], gone: [] }], '0.1.0', 'en').body).toContain(`(0.1.0 → ${VERSION})`)
  const many = Array.from({ length: 5000 }, (_, i) => ({ ...f(`k${i}`), name: 'n'.repeat(500) }))
  const pages = Array.from({ length: 30 }, () => ({ url: A, fresh: many, gone: many }))
  expect(issue(pages.slice(0, 2), VERSION, 'de').body).toContain('- 4950 weitere')
  expect(issue(pages, VERSION, 'de').body.length).toBeLessThan(65_536)
})

test('the action, run three times: notes the state, tells a change once with the text for an issue, and stays quiet then', { timeout: 120_000 }, async () => {
  // the script as it stands in action.yml
  const yml = readFileSync('action.yml', 'utf8')
  const script = yml.slice(yml.indexOf('      run: |\n        out=') + '      run: |\n'.length).replace(/^ {8}/gm, '')
  const dir = mkdtempSync(join(tmpdir(), 'spurlos-watch-'))
  let extra = ''
  const server = createServer((_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><html lang="de"><title>x</title><p>Hallo</p>${extra}`))
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const state = join(dir, 'state.json')
  const run = async (n: number, more: Record<string, string> = {}) => {
    const output = join(dir, `output-${n}`)
    writeFileSync(output, '')
    const env = { ...process.env, RUNNER_TEMP: dir, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(dir, 'summary'), URLS: `${url}\n`, WATCH: state, BASELINE: '', ARGS: '', USER_AGENT: '', OWN: '', SPURLOS_LANG: 'de', SPURLOS_AUTH: '', SPURLOS: 'src/cli.ts', WATCHER: 'scripts/watch.ts', ...more }
    const r = await new Promise<{ code: unknown; log: string }>(done => execFile('bash', ['-eo', 'pipefail', '-c', script], { env }, (e, stdout, stderr) => done({ code: e?.code ?? 0, log: stdout + stderr })))
    return { ...r, output: readFileSync(output, 'utf8') }
  }
  try {
    expect(await run(1)).toMatchObject({ code: 0, output: expect.stringContaining('changed=false\n'), log: expect.stringContaining('ist neu in der Merkdatei') })
    const first = readFileSync(state, 'utf8')
    extra = '<form action="/suche"><input name="q"></form>'
    const second = await run(2)
    // red findings, as there is no Impressum, do not fail the step
    expect(second).toMatchObject({ code: 0, output: expect.stringContaining('changed=true\n') })
    expect(second.output).toMatch(/^title=spurlos: \d+ neu, 0 weg auf 127\.0\.0\.1:\d+$/m)
    expect(readFileSync(/^issue=(.*)$/m.exec(second.output)![1]!, 'utf8')).toContain('Barrierefreiheit: 1 Formularfeld ohne Beschriftung')
    expect(readFileSync(state, 'utf8')).not.toBe(first)
    const third = await run(3)
    expect(third).toMatchObject({ code: 0, output: expect.stringContaining('changed=false\n'), log: expect.stringContaining('Nichts Neues zu melden') })

    expect(await run(4, { BASELINE: 'b.json' })).toMatchObject({ code: 2, log: expect.stringContaining('do not go together') })
    const kept = readFileSync(state, 'utf8')
    expect(await run(5, { URLS: 'http://127.0.0.1:1/' })).toMatchObject({ code: 2, output: expect.stringContaining('changed=false\n') })
    expect(readFileSync(state, 'utf8')).toBe(kept)
    writeFileSync(state, 'kaputt')
    expect(await run(6)).toMatchObject({ code: 2, log: expect.stringContaining('keine Merkdatei') })
    expect(readFileSync(state, 'utf8')).toBe('kaputt')
    expect(existsSync(join(dir, 'spurlos', 'report.html'))).toBe(true)
  } finally {
    server.close()
  }
})
