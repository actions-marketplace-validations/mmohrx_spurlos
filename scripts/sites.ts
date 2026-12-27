/**
 * Prüft die Seiten aus scripts/sites.txt erneut und vergleicht mit dem letzten Lauf: Was ließ sich nicht prüfen, wo
 * hat sich eine Ampel geändert, welche Befunde sind neu oder weg. Dazu, über alle Seiten, was spurlos nicht kennt
 * (Hosts, Cookies, Speicher), als Vorschläge für src/services.json.
 *
 *   pnpm sites                             alle Seiten aus sites.txt und sites.local.txt
 *   pnpm sites zeit.de n26.com             nur diese
 *   pnpm sites --jobs 4                    vier Seiten gleichzeitig (Standard 3)
 *
 * Die Ergebnisse liegen in ~/.cache/spurlos-sites/<datum>/ (anders mit SPURLOS_SITES_DIR): je Seite das JSON von
 * spurlos, dazu summary.md mit dem, was auch auf der Ausgabe steht. Der Exit-Code ist 1, wenn sich eine Seite nicht
 * prüfen ließ, die es beim letzten Mal noch tat.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compare, findings, type Result } from '../src/checks.ts'

const ROOT = process.env.SPURLOS_SITES_DIR ?? join(homedir(), '.cache', 'spurlos-sites')
const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const LIST = fileURLToPath(new URL('./sites.txt', import.meta.url))
// sites of one's own or of small businesses, kept out of the public repo (.gitignore)
const LOCAL = fileURLToPath(new URL('./sites.local.txt', import.meta.url))
const TIMEOUT = 180_000
const LIGHT = { red: '🔴', yellow: '🟡', green: '🟢' } as const
// every check, in the order shown: as a Record, so that pnpm typecheck reports one that is missing
const CHECKS: Record<Result['check'], true> = {
  'third-party': true, cookies: true, leaks: true, fingerprinting: true, access: true, legal: true, policy: true, https: true,
  headers: true, resources: true, forms: true, disclosure: true, indexing: true, mobile: true, accessibility: true,
}
const ORDER = Object.keys(CHECKS) as Result['check'][]

type Run = { site: string; file: string; code: number; error?: string; results?: Result[] }

const args = process.argv.slice(2)
const jobsAt = args.indexOf('--jobs')
const jobs = jobsAt >= 0 ? Number(args.splice(jobsAt, 2)[1]) || 3 : 3
// a list in one argument too: "a.de b.de" or a.de,b.de
const listed = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').map(l => l.replace(/#.*/, '').trim()).filter(Boolean) : [])
const sites = args.length ? args.flatMap(a => a.split(/[\s,]+/)).filter(Boolean) : [...new Set([...listed(LIST), ...listed(LOCAL)])]

/** a file name for a site: ikea.com/de/de as ikea.com_de_de */
const fileOf = (site: string) => site.replace(/^https?:\/\//, '').replace(/\/+$/, '').replace(/[^a-z0-9.-]+/gi, '_') + '.json'

function check(site: string, dir: string): Promise<Run> {
  const file = fileOf(site)
  return new Promise(resolve => {
    const child = spawn(process.execPath, [CLI, site, '-o', join(dir, file)], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, SPURLOS_LANG: 'de' } })
    let stderr = ''
    child.stderr.on('data', d => (stderr += d))
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT)
    child.on('close', code => {
      clearTimeout(timer)
      const run: Run = { site, file, code: code ?? -1 }
      const path = join(dir, file)
      if (run.code <= 1 && existsSync(path)) run.results = JSON.parse(readFileSync(path, 'utf8')).results
      else {
        run.error = code === null ? `nach ${TIMEOUT / 1000} s abgebrochen` : stderr.replace(/^spurlos: /gm, '').split('\n').filter(l => l && !l.includes('geschrieben')).join(' ') || `Exit-Code ${code}`
        // so a later run knows the site was tried, and failed
        writeFileSync(path.replace(/\.json$/, '.error'), run.error + '\n')
      }
      resolve(run)
    })
  })
}

async function all(dir: string): Promise<Run[]> {
  const runs: Run[] = []
  let next = 0
  const worker = async () => {
    while (next < sites.length) {
      const site = sites[next++]!
      const run = await check(site, dir)
      runs.push(run)
      console.error(`${String(runs.length).padStart(3)}/${sites.length} ${run.error ? '❌' : '  '} ${site}`)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, jobs) }, worker))
  return runs.sort((a, b) => sites.indexOf(a.site) - sites.indexOf(b.site))
}

/**
 * The site in the last earlier run that tried it: its results, null if it failed then, undefined if no run tried it.
 * A run of only some sites leaves the others to the runs before.
 */
function before(site: string): { results: Result[] | null; run: string } | undefined {
  for (const run of previous) {
    const path = join(ROOT, run, fileOf(site))
    // the error first: a page that did not finish loading leaves an incomplete report next to it
    if (existsSync(path.replace(/\.json$/, '.error'))) return { results: null, run }
    if (existsSync(path)) return { results: JSON.parse(readFileSync(path, 'utf8')).results, run }
  }
  return undefined
}

const lights = (results: Result[]) => ORDER.map(c => LIGHT[results.find(r => r.check === c)?.level ?? 'green']).join('')

/** what spurlos could not name, over all sites: host or name → the sites it showed up on */
function unknowns(runs: Run[]) {
  const found = { hosts: new Map<string, Set<string>>(), cookies: new Map<string, Set<string>>(), storage: new Map<string, Set<string>>() }
  const add = (m: Map<string, Set<string>>, k: string, site: string) => m.set(k, (m.get(k) ?? new Set()).add(site))
  for (const run of runs) {
    for (const r of run.results ?? []) {
      if (r.check === 'third-party') for (const h of r.hosts) if (!h.service && !h.own) add(found.hosts, h.host, run.site)
      if (r.check === 'cookies') {
        for (const c of r.cookies) if (!c.service) add(found.cookies, c.name, run.site)
        for (const s of r.storage) if (!s.service) add(found.storage, s.key, run.site)
      }
    }
  }
  const top = (m: Map<string, Set<string>>) =>
    [...m].sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0])).slice(0, 25).map(([k, s]) => `  ${String(s.size).padStart(2)}× ${k}  (${[...s].slice(0, 4).join(', ')}${s.size > 4 ? ', …' : ''})`)
  return [
    'Unbekannte Hosts, am häufigsten zuerst:', ...top(found.hosts),
    '', 'Unbekannte Cookies:', ...top(found.cookies),
    '', 'Unbekannte Einträge im Browser-Speicher:', ...top(found.storage),
  ]
}

// local time, so the folders sort and read as the day they ran: 2026-11-21_13-08
const now = new Date()
const stamp = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16).replace('T', '_').replace(':', '-')
mkdirSync(ROOT, { recursive: true })
// newest first
const previous = readdirSync(ROOT).filter(d => /^\d{4}-\d\d-\d\d_/.test(d) && d < stamp).sort().reverse()
const dir = join(ROOT, stamp)
mkdirSync(dir, { recursive: true })
console.error(`spurlos: ${sites.length} Seiten nach ${dir}${previous.length ? ', Vergleich je Seite mit ihrem letzten Lauf' : ''}`)

const runs = await all(dir)
const out: string[] = [`# Lauf ${stamp}`, '', `Ampeln je Seite: ${ORDER.join(' · ')}`, '']
let broke = false
for (const run of runs) {
  const last = before(run.site)
  const old = last?.results
  if (run.error) {
    const fresh = Boolean(old)
    if (fresh) broke = true
    out.push(`❌ ${run.site}: ${run.error}${fresh ? `  ← ging am ${last?.run} noch` : ''}`)
    continue
  }
  const results = run.results ?? []
  const changes: string[] = []
  if (old === null) changes.push(`ließ sich am ${last?.run} nicht prüfen`)
  if (old) {
    for (const c of ORDER) {
      const was = old.find(r => r.check === c)?.level
      const is = results.find(r => r.check === c)?.level
      if (was && is && was !== is) changes.push(`${c} ${LIGHT[was]}→${LIGHT[is]}`)
    }
    const { fresh, gone } = compare(results, old)
    if (fresh.length) changes.push(`neu: ${fresh.map(f => f.key).join(', ')}`)
    if (gone.length) changes.push(`weg: ${gone.map(f => f.key).join(', ')}`)
  }
  const reds = results.flatMap(findings).filter(f => f.level === 'red').length
  out.push(`${lights(results)} ${run.site} (${reds} rot)${changes.length ? `\n      ${changes.join('\n      ')}` : ''}`)
}
out.push('', ...unknowns(runs))

const summary = out.join('\n')
writeFileSync(join(dir, 'summary.md'), summary + '\n')
console.log(summary)
console.error(`\nspurlos: Zusammenfassung in ${join(dir, 'summary.md')}`)
process.exit(broke ? 1 : 0)
