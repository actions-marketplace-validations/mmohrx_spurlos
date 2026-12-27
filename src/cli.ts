#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { parseArgs, styleText } from 'node:util'
import { installBrowser } from './browser.ts'
import { compare, findings, runChecks, type Result } from './checks.ts'
import { gpcDiff, type GpcDiff } from './gpc.ts'
import { LANGS, MESSAGES, pickLang } from './lang/index.ts'
import { serve } from './mcp.ts'
import { MAX_PAGES, visitAll, type Turn } from './pages.ts'
import { pdf } from './pdf.ts'
import { banner, clean, htmlReports, jsonReports, overview, sarifReports, text, type Report } from './report.ts'
import { AUTH_REJECTED, AUTH_REQUIRED, firstLine, messageOf, ownHosts, REFUSED, scan, toUrl, warnsNoSandbox, type Scan, type ScanOptions, type Step } from './scan.ts'

// colors only in a terminal that wants them: tty.hasColors() honours NO_COLOR, FORCE_COLOR and TERM
const color = process.stdout.isTTY && process.stdout.hasColors()

const OPTIONS = {
  json: { type: 'boolean' },
  html: { type: 'boolean' },
  pdf: { type: 'boolean' },
  sarif: { type: 'boolean' },
  output: { type: 'string', short: 'o', multiple: true },
  baseline: { type: 'string' },
  verbose: { type: 'boolean', short: 'v' },
  lang: { type: 'string' },
  'user-agent': { type: 'string' },
  auth: { type: 'string' },
  own: { type: 'string', multiple: true },
  mobile: { type: 'boolean' },
  gpc: { type: 'boolean' },
  'gpc-diff': { type: 'boolean' },
  pages: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const

const langList = LANGS.join('|')

let parsed
try {
  parsed = parseArgs({ allowPositionals: true, options: OPTIONS })
} catch (e) {
  // a wrong option is a usage error (2), not a red finding (1)
  console.error(`spurlos: ${messageOf(e)}\n\n${MESSAGES[pickLang(undefined).lang].usage(langList)}`)
  process.exit(2)
}
const { values, positionals } = parsed

const { lang, unknown } = pickLang(values.lang)
const say = MESSAGES[lang]

// the help comes even with an unknown language, in the one that applies without it
const arg = positionals[0]
if (values.help || !arg) {
  console.log(`${banner(color)}\n\n${say.usage(langList)}`)
  process.exit(values.help ? 0 : 2)
}

if (unknown) {
  console.error(clean(`spurlos: ${say.unknownLang(unknown.from, unknown.value, langList)}`))
  process.exit(2)
}

// spurlos mcp: a server for AI assistants on stdin and stdout; it ends when stdin closes
if (arg === 'mcp') await mcp()
else if (arg === 'install-browser') await install()
else await check(positionals)

async function mcp() {
  // the format is the client's to choose, per call
  const ignored = (['json', 'html', 'pdf', 'sarif', 'output', 'baseline', 'auth', 'verbose', 'own', 'mobile', 'gpc', 'gpc-diff', 'pages'] as const).filter(f => values[f]).map(f => `--${f}`)
  if (ignored.length) {
    console.error(`spurlos: ${say.mcpOnly(ignored.join(', '))}`)
    process.exit(2)
  }
  const ua = values['user-agent']
  await serve(ua ? { lang, userAgent: ua } : { lang })
}

/** spurlos install-browser: once before the first check, and again when an update of spurlos needs a newer browser */
async function install() {
  if (positionals.length > 1 || Object.keys(values).some(k => k !== 'lang')) {
    console.error(`spurlos: ${say.installOnly}`)
    process.exit(2)
  }
  if (await installBrowser()) return console.log(say.browserReady)
  console.error(`spurlos: ${say.browserFailed}`)
  process.exitCode = 2
}

type Format = 'text' | 'json' | 'html' | 'pdf' | 'sarif'

/** the format of a report: the flag, else the file's extension with -o, else text */
function formatOf(file: string | undefined): Format {
  if (values.json) return 'json'
  if (values.html) return 'html'
  if (values.pdf) return 'pdf'
  if (values.sarif) return 'sarif'
  const ext = file ? extname(file).toLowerCase() : ''
  return ext === '.json' ? 'json' : ext === '.html' || ext === '.htm' ? 'html' : ext === '.pdf' ? 'pdf' : ext === '.sarif' ? 'sarif' : 'text'
}

/**
 * The results per page of an earlier --json: one object for one page, a list for several. Pages are found by the
 * address asked for, else by the one they ended on (firma.de and www.firma.de may both end on www.firma.de, so the
 * address asked for goes first); a baseline of a single page fits a single page whatever its address.
 */
async function readBaseline(file: string): Promise<(url: string, finalUrl: string, single: boolean) => Result[]> {
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(file, 'utf8'))
  } catch (e) {
    console.error(clean(`spurlos: ${e instanceof SyntaxError ? say.notBaseline(file) : say.cannotRead(file, messageOf(e))}`))
    process.exit(2)
  }
  type Entry = { scan?: { url?: unknown; finalUrl?: unknown }; results?: unknown }
  const entries = (Array.isArray(parsed) ? parsed : [parsed]) as Entry[]
  // read every finding now, so a broken file is said to be one, and not blamed on the page checked
  const valid = (e: Entry) =>
    typeof e === 'object' && e !== null && Array.isArray(e.results) && e.results.every(r => typeof r === 'object' && r !== null && typeof r.check === 'string')
  let readable = entries.length > 0 && entries.every(valid)
  try {
    if (readable) entries.forEach(e => (e.results as Result[]).forEach(findings))
  } catch {
    readable = false
  }
  if (!readable) {
    console.error(clean(`spurlos: ${say.notBaseline(file)}`))
    process.exit(2)
  }
  return (url, finalUrl, single) => {
    const found = single && entries.length === 1 ? entries[0] : (entries.find(e => e.scan?.url === url) ?? entries.find(e => e.scan?.finalUrl === finalUrl))
    // a page the baseline does not know: everything on it is new
    return (found?.results ?? []) as Result[]
  }
}

/**
 * A turning wheel and what the scan does now, on stderr and only in a terminal: nothing of it reaches a pipe, a file
 * or a CI log. The line is wiped before anything else gets written.
 */
function spinner(label: string): { step: (step: Step) => void; stop: () => void } | undefined {
  if (!process.stderr.isTTY) return undefined
  const frames = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'
  const wheel = (s: string) => (process.stderr.hasColors() ? styleText('cyan', s, { validateStream: false }) : s)
  let i = 0
  let doing = ''
  const draw = () => {
    // one line only: a wrapped one would not be wiped by \r
    const line = clean(`${label}${doing ? ` – ${doing}` : ''}`).slice(0, Math.max(0, (process.stderr.columns || 80) - 3))
    process.stderr.write(`\r\x1b[K${wheel(frames[i++ % frames.length]!)} ${line}`)
  }
  draw()
  const timer = setInterval(draw, 80)
  return {
    step: step => {
      doing = say.step[step]
      draw()
    },
    stop: () => {
      clearInterval(timer)
      process.stderr.write('\r\x1b[K')
    },
  }
}

async function check(args: string[]) {
  if ([values.json, values.html, values.pdf, values.sarif].filter(Boolean).length > 1) {
    console.error(`spurlos: ${say.oneFormat}`)
    process.exit(2)
  }
  // one scan, as many reports as files; without -o one on the output
  // a flag names the format of every file; with several, the extensions decide
  if ((values.output?.length ?? 0) > 1 && (values.json || values.html || values.pdf || values.sarif)) {
    console.error(`spurlos: ${say.formatWithOutputs}`)
    process.exit(2)
  }
  const targets: { file?: string; format: Format }[] = values.output?.length ? values.output.map(file => ({ file, format: formatOf(file) })) : [{ format: formatOf(undefined) }]
  // said before the scan, not after: binary in a terminal garbles it
  if (targets.some(t => t.format === 'pdf' && !t.file) && process.stdout.isTTY) {
    console.error(`spurlos: ${say.pdfToTerminal}`)
    process.exit(2)
  }

  const urls: string[] = []
  for (const arg of args) {
    const url = toUrl(arg)
    if (!url) {
      console.error(clean(`spurlos: ${say.invalidUrl(arg)}`))
      process.exit(2)
    }
    urls.push(url)
  }

  // user:password, split at the first colon: a password may hold one, a user name may not
  const login = values.auth ?? (process.env.SPURLOS_AUTH || undefined)
  const colon = login?.indexOf(':') ?? -1
  if (login !== undefined && colon < 1) {
    console.error(`spurlos: ${say.authFormat}`)
    process.exit(2)
  }
  const auth = login ? { username: login.slice(0, colon), password: login.slice(colon + 1) } : undefined
  // the password goes to the address checked only: with several, they must share one origin
  if (auth && new Set(urls.map(u => new URL(u).origin)).size > 1) {
    console.error(`spurlos: ${say.authOneOrigin}`)
    process.exit(2)
  }
  if (auth && urls.some(u => u.startsWith('http:'))) console.error(`spurlos: ${say.authOverHttp}`)

  // host names only, as the browser writes them (Bäckerei.de as xn--bckerei-5wa.de); *.cdn.de means cdn.de and its subdomains
  const owned = ownHosts((values.own ?? []).flatMap(v => v.split(',')))
  if ('invalid' in owned) {
    console.error(clean(`spurlos: ${say.invalidOwn(String(owned.invalid))}`))
    process.exit(2)
  }
  const own = owned.hosts

  const pages = values.pages === undefined ? 1 : /^\d{1,2}$/.test(values.pages) ? Number(values.pages) : 0
  if (pages < 1 || pages > MAX_PAGES) {
    console.error(clean(`spurlos: ${say.invalidPages(values.pages ?? '', MAX_PAGES)}`))
    process.exit(2)
  }

  if (values['gpc-diff'] && (values.gpc || pages > 1)) {
    console.error(`spurlos: ${say.gpcDiffAlone}`)
    process.exit(2)
  }

  const baselineFile = values.baseline
  const baseline = baselineFile ? await readBaseline(baselineFile) : undefined

  const ua = values['user-agent']
  // the picture only goes into HTML and PDF
  const screenshot = targets.some(t => t.format === 'html' || t.format === 'pdf')
  let failed = false
  let warned = false
  /** three more visits, one without GPC and two with it, to tell what the signal changes; the report stands without them too */
  const withGpc = async (url: string, label: string, options: ScanOptions, first: Scan, results: Result[]): Promise<GpcDiff | undefined> => {
    const progress = spinner(`${label} – ${say.gpcVisits}`)
    try {
      const visits = await Promise.allSettled([scan(url, options), scan(url, { ...options, gpc: true }), scan(url, { ...options, gpc: true })])
      const [again, gpc, gpcAgain] = visits.map(v => {
        if (v.status === 'rejected') throw v.reason
        // an error page has no trackers: nothing GPC did
        if (v.value.status !== first.status) throw new Error(say.errorPage(v.value.status ?? first.status ?? 0))
        if (v.value.incomplete) throw new Error(say.incompleteScan(url))
        return runChecks(v.value)
      })
      return gpcDiff([results, again!], [gpc!, gpcAgain!])
    } catch (e) {
      progress?.stop()
      console.error(clean(`spurlos: ${say.gpcFailed(url, firstLine(e))}`))
      failed = true
      return undefined
    } finally {
      progress?.stop()
    }
  }
  // one after the other: each scan starts its own Chromium
  const visit = async (url: string, { n, total, picked }: Turn): Promise<Report | undefined> => {
    const { host, pathname } = new URL(url)
    const label = `${total > 1 ? `(${n}/${total}) ` : ''}${host}${pages > 1 && pathname !== '/' ? pathname : ''}`
    const progress = spinner(label)
    const options = { ...(ua ? { userAgent: ua } : {}), ...(auth ? { auth } : {}), ...(own.length ? { own } : {}), ...(values.mobile ? { mobile: true } : {}) }
    try {
      const s = await scan(url, { ...options, ...(screenshot ? { screenshot } : {}), ...(values.gpc ? { gpc: true } : {}), ...(progress ? { onStep: progress.step } : {}) }).finally(() => progress?.stop())
      const results = runChecks(s)
      const before = baseline?.(s.url, s.finalUrl, urls.length === 1 && pages === 1)
      // on stderr, so it neither ends up in --json nor gets lost
      if (warnsNoSandbox(s) && !warned) console.error(`spurlos: ${say.noSandbox}`)
      warned = true
      // a report, but none to rely on: green may only mean that nothing came
      if (s.incomplete) {
        console.error(clean(`spurlos: ${say.incompleteScan(url)}`))
        failed = true
      }
      const gpc = values['gpc-diff'] && !s.incomplete ? await withGpc(url, label, options, s, results) : undefined
      return { scan: s, results, ...(gpc ? { gpc } : {}), ...(before && baselineFile ? { compare: { file: baselineFile, comparison: compare(results, before), before } } : {}) }
    } catch (e) {
      const why = firstLine(e)
      // a link spurlos picked itself may lead to no page a visitor sees: said, but no failure of the addresses given
      const none = !picked ? undefined
        : /Download is starting/.test(why) ? say.isDownload
        : why === AUTH_REQUIRED || why === AUTH_REJECTED ? say.needsLogin
        : why.startsWith(`${REFUSED} `) ? say.turnsAway(why.slice(REFUSED.length + 1))
        : undefined
      if (none) {
        console.error(clean(`spurlos: ${say.skipped(url, none)}`))
        return undefined
      }
      // it may quote what the server sent
      console.error(clean(`spurlos: ${say.failed(url, why)}`))
      failed = true
      return undefined
    }
  }
  // the login goes to the address given only, so no link leads it elsewhere
  const reports = await visitAll(urls, pages, visit, note => console.error(clean(`spurlos: ${note.kind === 'few' || note.kind === 'login' ? say.pagesNote(note) : say.skipped(note.url, say.pagesNote(note))}`)), auth && urls[0] ? new URL(urls[0]).origin : undefined)
  if (!reports.length) {
    process.exitCode = 2
    return
  }

  // html and pdf share one page
  let page: string | undefined
  const htmlPage = () => (page ??= htmlReports(reports, lang))
  for (const { file, format } of targets) {
    // into a file plain text at the usual width, as when redirected
    const width = file ? 80 : Math.min(process.stdout.columns || 80, 100)
    let report: string | Buffer
    if (format === 'pdf') {
      try {
        report = await pdf(htmlPage())
      } catch (e) {
        // printing starts a browser of its own, which may fail: an error (2), and the other files still get written
        console.error(clean(`spurlos: ${say.pdfFailed(firstLine(e))}`))
        failed = true
        continue
      }
    } else
      report =
        format === 'json' ? jsonReports(reports, lang, pages > 1)
        : format === 'sarif' ? sarifReports(reports, lang)
        : format === 'html' ? htmlPage()
        : [overview(reports, lang, { color: color && !file, width }), ...reports.map(r => text(r.scan, r.results, lang, { color: color && !file, verbose: values.verbose ?? false, width, ...(r.compare ? { compare: r.compare } : {}), ...(r.subpage ? { subpage: r.subpage } : {}), ...(r.gpc ? { gpc: r.gpc } : {}) }))].filter(s => s !== undefined).join('\n\n\n')
    if (file) {
      try {
        await writeFile(file, typeof report === 'string' ? report + '\n' : report)
      } catch (e) {
        console.error(clean(`spurlos: ${say.cannotWrite(file, messageOf(e))}`))
        failed = true
        continue
      }
      console.error(clean(`spurlos: ${say.written(file)}`))
    } else if (typeof report === 'string') console.log(report)
    else process.stdout.write(report)
  }
  // with a baseline only what is new counts: a site with known problems can still keep watch for new ones
  const red = reports.some(r => (r.compare ? r.compare.comparison.fresh : r.results).some(f => f.level === 'red'))
  // exitCode, not exit(): on a pipe stdout is written asynchronously, and exit() would cut a long report short
  process.exitCode = failed ? 2 : red ? 1 : 0
}
