/**
 * The action's `watch`: checks, compares with what the state file knows, and writes an issue when something changed.
 *
 *   node scripts/watch.ts <state file> <output folder> <urls and options for spurlos …>
 *
 * Pages load something else on every visit, ads above all. So a change counts only if a second check shows it too. The
 * state file holds one line per finding: its history in git is the history of the site. The script writes files only;
 * opening the issue and committing the state is up to the workflow, which has the permissions for it.
 */
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findings, SEVERITY, worst, type Level, type Result } from '../src/checks.ts'
import { MESSAGES, pickLang, type Lang } from '../src/lang/index.ts'
import { clean, labels } from '../src/report.ts'
import { VERSION } from '../src/scan.ts'

/**
 * a red or yellow finding; name: as the report called it when it was found · sometimes: one of two checks did not see it,
 * as with ads, so its absence is no news
 */
export type Known = { key: string; level: Level; name: string; sometimes?: true }
export type State = { spurlos: string; pages: Record<string, Known[]> }
/** what one check saw, per address given; whole: every page could be checked, so what is missing is gone */
export type Seen = { pages: Map<string, Known[]>; whole: boolean }
type Entry = { scan: { url: string; status?: number; incomplete?: true }; results: Result[]; subpage?: unknown }
export type Change = { url: string; fresh: Known[]; gone: Known[] }

const worse = (a: Level, b: Level) => SEVERITY.indexOf(a) < SEVERITY.indexOf(b)

/** the findings of several visits as one list, each at its worst, in a steady order */
function merge(lists: Known[][]): Known[] {
  const all = new Map<string, Known>()
  for (const f of lists.flat()) {
    const had = all.get(f.key)
    all.set(f.key, had ? { ...had, level: worst([had.level, f.level]) } : f)
  }
  return [...all.values()].sort((a, b) => (a.key < b.key ? -1 : 1))
}

/** Reads the output of --json. Subpages count for the address they were found on, as which ones get picked may change. */
export function seen(entries: Entry[], ok: boolean, lang: Lang): Seen {
  const groups = new Map<string, Known[][]>()
  const broken = new Set<string>()
  let main = ''
  for (const { scan, results, subpage } of entries) {
    if (!subpage) main = scan.url
    // an error page or half a page tells nothing of the site
    if (scan.incomplete || (scan.status ?? 0) >= 400) broken.add(main)
    const named = labels(results, lang)
    const list = results.flatMap(findings).filter(f => f.level !== 'green').map(f => ({ ...f, name: named.get(f.key) ?? f.key }))
    groups.set(main, [...(groups.get(main) ?? []), list])
  }
  return { pages: new Map([...groups].filter(([url]) => !broken.has(url)).map(([url, lists]) => [url, merge(lists)])), whole: ok && !broken.size }
}

function delta(known: Known[], now: Known[], whole: boolean): Omit<Change, 'url'> {
  const had = new Map(known.map(f => [f.key, f.level]))
  const has = new Set(now.map(f => f.key))
  return {
    fresh: now.filter(f => !had.has(f.key) || worse(f.level, had.get(f.key)!)),
    gone: whole ? known.filter(f => !f.sometimes && !has.has(f.key)) : [],
  }
}

/**
 * What changed since the state, and the state to keep. again: one more check is needed, for a first look at an address,
 * a change, or a page that could not be checked. open: addresses where only one of two checks worked and showed a
 * change, which waits for the next run. An address the state does not know is only noted.
 */
export function judge(state: State | undefined, checks: Seen[]): { again: boolean; changes: Change[]; started: string[]; open: string[]; state: State } {
  const pages = { ...state?.pages }
  // only where both checks could look at every page
  const both = checks.length > 1 && checks.every(c => c.whole)
  const mark = (list: Known[], lists: Known[][]) => list.map(f => {
    const n = lists.filter(l => l.some(g => g.key === f.key)).length
    return both && n > 0 && n < lists.length ? { ...f, sometimes: true as const } : f
  })
  const result = { again: checks.length < 2 && checks.some(c => !c.whole), changes: [] as Change[], started: [] as string[], open: [] as string[] }
  for (const url of new Set(checks.flatMap(c => [...c.pages.keys()]))) {
    const visits = checks.filter(c => c.pages.has(url))
    const lists = visits.map(c => c.pages.get(url)!)
    const known = Object.hasOwn(pages, url) ? pages[url] : undefined
    if (!known) {
      result.again ||= checks.length < 2
      result.started.push(url)
      pages[url] = mark(merge(lists), lists)
      continue
    }
    const deltas = visits.map(c => delta(known, c.pages.get(url)!, c.whole))
    if (visits.length < 2 && deltas.some(d => d.fresh.length || d.gone.length)) {
      if (checks.length < 2) result.again = true
      else result.open.push(url)
      continue
    }
    const inAll = (what: 'fresh' | 'gone') => (deltas[0]?.[what] ?? []).filter(f => deltas.every(d => d[what].some(g => g.key === f.key)))
    const [fresh, gone] = [inAll('fresh'), inAll('gone')]
    const now = new Map(merge(lists).map(f => [f.key, f.level]))
    const news = new Set(fresh.map(f => f.key))
    const kept = known.filter(f => !gone.includes(f) && !news.has(f.key)).map(f => {
      // milder in every check: remembered, so that it is news when it gets worse again
      const level = now.get(f.key)
      return level && worse(f.level, level) ? { ...f, level } : f
    })
    pages[url] = mark(merge([kept, fresh]), lists)
    if (fresh.length || gone.length) result.changes.push({ url, fresh, gone })
  }
  return { ...result, state: { spurlos: VERSION, pages } }
}

/** One line per finding, so that git shows what came and went. */
export function stateText({ spurlos, pages }: State): string {
  const list = Object.keys(pages).sort().map(url => `    ${JSON.stringify(url)}: [${pages[url]!.map(f => `\n      ${JSON.stringify(f)}`).join(',')}${pages[url]!.length ? '\n    ' : ''}]`)
  return `{\n  "spurlos": ${JSON.stringify(spurlos)},\n  "pages": {\n${list.join(',\n')}\n  }\n}\n`
}

export function readState(text: string): State | undefined {
  try {
    const s = JSON.parse(text) as State
    const valid = typeof s.spurlos === 'string' && Object.values(s.pages).every(l => Array.isArray(l) && l.every(f => typeof f.key === 'string' && typeof f.name === 'string' && SEVERITY.includes(f.level)))
    return valid ? s : undefined
  } catch {
    return undefined
  }
}

const LIGHT: Record<Level, string> = { red: '🔴', yellow: '🟡', green: '🟢' }
/** GitHub takes 65,536 characters: so many addresses, and so many findings of up to 200 characters in all */
const MOST_PAGES = 10
const MOST_FINDINGS = 250
// names come from the page: as code, a mention pings nobody, and a link or picture is only text
const code = (s: string) => `\`${clean(s.replace(/\s+/g, ' ')).replace(/`/g, "'").trim().slice(0, 200)}\``

/** The issue in Markdown. */
export function issue(changes: Change[], before: string, lang: Lang): { title: string; body: string } {
  const t = MESSAGES[lang].watch
  const most = Math.min(50, Math.floor(MOST_FINDINGS / 2 / Math.min(MOST_PAGES, changes.length || 1)))
  const count = (what: 'fresh' | 'gone') => changes.reduce((n, c) => n + c[what].length, 0)
  const part = (title: string, list: Known[]) => {
    if (!list.length) return []
    const sorted = SEVERITY.flatMap(l => list.filter(f => f.level === l))
    return [`**${title}**`, '', ...sorted.slice(0, most).map(f => `- ${LIGHT[f.level]} ${code(f.name)}`), ...(sorted.length > most ? [`- ${MESSAGES[lang].others(sorted.length - most)}`] : []), '']
  }
  const hosts = [...new Set(changes.map(c => new URL(c.url).host))]
  return {
    title: t.title(hosts.slice(0, 3).join(', ') + (hosts.length > 3 ? ' …' : ''), count('fresh'), count('gone')),
    body: [
      ...changes.slice(0, MOST_PAGES).flatMap(c => [`### ${code(c.url)}`, '', ...part(t.fresh, c.fresh), ...part(t.gone, c.gone)]),
      ...(changes.length > MOST_PAGES ? [t.morePages(changes.length - MOST_PAGES), ''] : []),
      ...(before !== VERSION ? [t.updated(before, VERSION), ''] : []),
      t.twice,
      '',
      MESSAGES[lang].disclaimer,
      '',
    ].join('\n'),
  }
}

function main([file, out, ...args]: string[]) {
  if (!file || !out || !args.length) throw new Error('watch.ts <state file> <output folder> <urls and options …>')
  const { lang } = pickLang(undefined)
  const t = MESSAGES[lang].watch
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
  const old = existsSync(file) ? readState(readFileSync(file, 'utf8')) : undefined
  if (existsSync(file) && !old) {
    console.error(clean(`spurlos: ${t.broken(file)}`))
    process.exitCode = 2
    return
  }
  mkdirSync(out, { recursive: true })
  const check = (json: string, more: string[]) => {
    rmSync(json, { force: true })
    const { status } = spawnSync(process.execPath, [cli, ...args, '-o', json, ...more], { stdio: 'inherit' })
    const entries = existsSync(json) ? ([JSON.parse(readFileSync(json, 'utf8'))].flat() as Entry[]) : []
    return seen(entries, status === 0 || status === 1, lang)
  }
  const checks = [check(join(out, 'report.json'), ['html', 'txt', 'sarif'].flatMap(ext => ['-o', join(out, `report.${ext}`)]))]
  let result = judge(old, checks)
  if (result.again) {
    console.error(`spurlos: ${t.again}`)
    checks.push(check(join(out, 'again.json'), []))
    result = judge(old, checks)
  }
  for (const url of result.started) console.error(clean(`spurlos: ${t.started(url)}`))
  for (const url of result.open) console.error(clean(`spurlos: ${t.open(url)}`))

  const { title, body } = issue(result.changes, old?.spurlos ?? VERSION, lang)
  const issueFile = join(out, 'issue.md')
  if (result.changes.length) writeFileSync(issueFile, body)
  if (Object.keys(result.state.pages).length) writeFileSync(file, stateText(result.state))
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${result.changes.length > 0}\ntitle=${title.replace(/[\r\n]+/g, ' ')}\nissue=${issueFile}\n`)
  console.error(clean(result.changes.length ? title : `spurlos: ${t.nothing}`))
  // changes are told by the issue; the step fails only where a page could not be checked twice in a row
  process.exitCode = checks.some(c => c.whole) ? 0 : 2
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2))
