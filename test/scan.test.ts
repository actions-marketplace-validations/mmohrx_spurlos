import type { BrowserContext } from 'playwright'
import { describe, expect, test } from 'vitest'
import { findings, hostLevel, runChecks, type Result } from '../src/checks.ts'
import { html, text } from '../src/report.ts'
import { MESSAGES } from '../src/lang/index.ts'
import { BOT_AGENT, cnamesOf, PHONE, REFUSED, scan, TIMED_OUT } from '../src/scan.ts'
import { fetched, offline, redirects, seen, SITE, staysOnHttp } from './site.ts'

const pick = <C extends Result['check']>(results: Result[], check: C) => {
  const r = results.find(r => r.check === check)
  if (!r) throw new Error(`no ${check} result`)
  return r as Extract<Result, { check: C }>
}

describe('scan', { timeout: 30_000 }, () => {
  test('a clean page passes every check', async () => {
    const s = await scan(`${SITE}/`, { setup: offline, fetch: redirects })
    const results = runChecks(s)
    expect(Object.fromEntries(results.map(r => [r.check, r.level]))).toEqual({
      'third-party': 'green',
      cookies: 'green',
      leaks: 'green',
      fingerprinting: 'green',
      access: 'green',
      legal: 'green',
      policy: 'green',
      https: 'green',
      headers: 'green',
      resources: 'green',
      forms: 'green',
      disclosure: 'green',
      indexing: 'green',
      mobile: 'green',
      accessibility: 'green',
    })
    expect(pick(results, 'https').http).toBe('redirects')
    expect(pick(results, 'accessibility').statement?.href).toBe(`${SITE}/barrierefreiheit`)
    expect(s.legal.map(v => v.url)).toEqual([`${SITE}/impressum`, `${SITE}/datenschutz`])
    expect(s).toMatchObject({ metaCsp: "default-src 'self'", metaReferrer: 'no-referrer' })

    // green checks take one line each; their findings show with verbose
    const short = text(s, results, 'de')
    expect(short).toMatch(/^beim Aufruf \d+ Anfragen, [\d,]+ kB; keine an andere Domains$/m)
    // when the first content showed and everything before the first move had loaded, in that order
    expect(s.timing).toBeDefined()
    expect(s.timing!.idle).toBeGreaterThanOrEqual(Math.max(s.timing!.load, s.timing!.firstPaint ?? 0))
    expect(short).toMatch(/^(erster Inhalt nach [\d.,]+ m?s, )?alles geladen nach [\d.,]+ m?s$/m)
    expect(short).not.toContain('Impressum: „Impressum“')
    expect(short).toContain('--verbose')
    const long = text(s, results, 'de', { verbose: true })
    expect(long).toContain('Impressum: „Impressum“')
    expect(long).not.toContain('--verbose')
  })

  test('a tracker behind a subdomain of the page is found by its CNAME; the page’s own host is never asked, a CDN is hosting', async () => {
    const asked: string[] = []
    const names: Record<string, string> = { 'metrics.shop.example': 'shop.example.sc.omtrdc.net', 'cdn.shop.example': 'd111.cloudfront.net' }
    const resolveCname = async (host: string) => {
      asked.push(host)
      const name = names[host]
      if (!name) throw Object.assign(new Error('queryCname ENODATA'), { code: 'ENODATA' })
      return [name]
    }
    const s = await scan(`${SITE}/cloaked.html`, { setup: offline, fetch: redirects, resolveCname })
    expect(asked).not.toContain('shop.example')
    expect(s.cnames).toEqual({ 'metrics.shop.example': ['shop.example.sc.omtrdc.net'], 'cdn.shop.example': ['d111.cloudfront.net'] })
    const r = pick(runChecks(s), 'third-party')
    expect(r.level).toBe('red')
    expect(r.hosts.map(h => [h.host, h.service?.name, h.cname, h.own])).toEqual([['metrics.shop.example', 'Adobe Analytics', 'shop.example.sc.omtrdc.net', undefined]])
    expect(text(s, runChecks(s), 'de')).toContain('Adobe Analytics, getarnt per CNAME auf shop.example.sc.omtrdc.net (1 Anfrage)')
    expect(text(s, runChecks(s), 'en')).toContain('Adobe Analytics, cloaked by CNAME to shop.example.sc.omtrdc.net (1 request)')
  })

  test('what the cookie banner reports by the TCF is asked without a click; a stub that never answers is yellow', async () => {
    const at = async (query: string) => {
      const s = await scan(`${SITE}/tcf.html?${query}`, { setup: offline, fetch: redirects })
      return { tcf: s.tcf, level: pick(runChecks(s), 'third-party').level, de: text(s, runChecks(s), 'de', { verbose: true }) }
    }
    const [granted, denied, abroad, stub] = await Promise.all([at('p=1,7'), at(''), at('us&p=1'), at('stub')])
    expect(granted).toMatchObject({ tcf: { purposes: [1, 7], applies: true }, level: 'red', de: expect.stringContaining('IAB TCF – meldet Zustimmung zu 2 Zwecken (1, 7), bevor jemand etwas gewählt hat') })
    expect(denied).toMatchObject({ tcf: { purposes: [], applies: true }, level: 'green', de: expect.stringContaining('vor jeder Wahl keine Zustimmung') })
    expect(abroad).toMatchObject({ level: 'green', de: expect.stringContaining('die DSGVO gelte für diesen') })
    expect(stub).toMatchObject({ tcf: { purposes: [], unanswered: true }, level: 'yellow', de: expect.stringContaining('IAB TCF – antwortet nicht') })
  })

  test('CNAMEs are followed hop by hop; a loop ends, and a resolver that never answers holds nothing up', async () => {
    const names: Record<string, string> = { 'a.x.de': 'B.y.net.', 'b.y.net': 'c.z.net', 'l1.x.de': 'l2.x.de', 'l2.x.de': 'l1.x.de' }
    const failed = (code: string) => Promise.reject(Object.assign(new Error(code), { code }))
    const resolve = (host: string) =>
      host === 'stuck.x.de' ? new Promise<string[]>(() => {}) : host === 'refused.x.de' ? failed('ECONNREFUSED') : names[host] ? Promise.resolve([names[host]]) : failed(host === 'gone.x.de' ? 'ENOTFOUND' : 'ENODATA')
    expect(await cnamesOf(['a.x.de', 'l1.x.de', 'none.x.de', 'gone.x.de', 'stuck.x.de', 'refused.x.de'], resolve, 100)).toEqual({
      cnames: { 'a.x.de': ['b.y.net', 'c.z.net'], 'l1.x.de': ['l2.x.de'] },
      unknown: ['stuck.x.de', 'refused.x.de'],
    })
    // an error after the chain has left the site is its end; before that, the host stays open
    const chain: Record<string, string> = { 'cp.x.de': 'x.pass.net', 'x.pass.net': 'x.b-cdn.net', 'in.x.de': 'in2.x.de' }
    const fails = (host: string) => (chain[host] ? Promise.resolve([chain[host]]) : failed('ESERVFAIL'))
    expect(await cnamesOf(['cp.x.de', 'in.x.de'], fails)).toEqual({ cnames: { 'cp.x.de': ['x.pass.net', 'x.b-cdn.net'], 'in.x.de': ['in2.x.de'] }, unknown: ['in.x.de'] })
    // a flood of subdomains is cut off, and what was cut is said
    const many = Array.from({ length: 5000 }, (_, i) => `h${i}.x.de`)
    let asked = 0
    const { unknown } = await cnamesOf(many, () => (asked++, failed('ENODATA')))
    expect(asked).toBe(200)
    expect(unknown).toHaveLength(4800)
  })

  /** one page of its own under SITE, everything else empty */
  const only = (body: string, status = 200) => async (context: BrowserContext) => {
    await context.route('**/*', route => (new URL(route.request().url()).origin === SITE ? route.fulfill({ status, contentType: 'text/html', body: `<!doctype html><html lang="de"><title>x</title>${body}` }) : route.fulfill({ status: 200, body: '' })))
  }
  const tracker = async (host: string) => {
    if (host === 'metrics.shop.example') return ['shop.sc.omtrdc.net']
    throw Object.assign(new Error('ENODATA'), { code: 'ENODATA' })
  }

  test('a subdomain DNS tells nothing of is yellow and named, not silently the site’s', async () => {
    const resolveCname = () => Promise.reject(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }))
    const s = await scan(`${SITE}/`, { setup: only('<script src="https://metrics.shop.example/a.js"></script>'), fetch: redirects, resolveCname })
    expect(s.cnamesUnknown).toEqual(['metrics.shop.example'])
    const results = runChecks(s)
    expect(pick(results, 'third-party')).toMatchObject({ level: 'yellow', hosts: [], unresolved: ['metrics.shop.example'] })
    expect(findings(pick(results, 'third-party'))).toEqual([{ key: 'cname unresolved', level: 'yellow' }])
    const de = text(s, results, 'de')
    expect(de).toContain('CNAME von 1 Subdomain nicht zu klären – metrics.shop.example')
    expect(de).not.toContain('Beim Aufruf ging keine Anfrage')
  })

  test('a cloaked tracker asked for only while the legal pages open is one too, and gets the IDs of others', async () => {
    const late = '<script>setTimeout(() => fetch("https://metrics.shop.example/a?g=abc123456789", { mode: "no-cors" }), 3000)</script>'
    const setup = async (context: BrowserContext) => {
      await context.addCookies([{ name: 'IDE', value: 'abc123456789', domain: '.doubleclick.net', path: '/' }])
      await only(late)(context)
    }
    const slow: typeof fetch = async (...args) => (await new Promise(r => setTimeout(r, 5000)), redirects(...args))
    const s = await scan(`${SITE}/`, { settleMs: 1000, setup, fetch: slow, resolveCname: tracker })
    expect(s.requests.at(-1)).toMatchObject({ host: 'metrics.shop.example', afterMove: true, carries: ['id:IDE@doubleclick.net'] })
    expect(pick(runChecks(s), 'third-party')).toMatchObject({ level: 'red', hosts: [{ host: 'metrics.shop.example', cname: 'shop.sc.omtrdc.net' }] })
  })

  test('a form that sends to a cloaked tracker is yellow, though nothing else asked for it', async () => {
    const s = await scan(`${SITE}/`, { setup: only('<form method="post" action="https://metrics.shop.example/s"></form>'), fetch: redirects, resolveCname: tracker })
    expect(pick(runChecks(s), 'forms')).toMatchObject({ level: 'yellow', forms: [{ problem: 'third-party' }] })
  })

  test('an error page says that it is one', async () => {
    const s = await scan(`${SITE}/kaputt`, { setup: only('kaputt', 500), fetch: redirects })
    expect(s.status).toBe(500)
    expect(text(s, runChecks(s), 'de')).toContain('Die Seite antwortet mit Status 500.')
    expect(text(s, runChecks(s), 'en')).toContain('the page answers with status 500.')
  })

  test('of what the TCF interface answers only numbers of purposes get through, whatever the page does to its own arrays', async () => {
    const hostile = '<script>window.__tcfapi = (c, v, cb) => { const f = Array.prototype.filter; Array.prototype.filter = () => [1n, "<b>", 99, 2]; cb({ purpose: {} }, true); Array.prototype.filter = f }</script>'
    const s = await scan(`${SITE}/`, { setup: only(hostile), fetch: redirects })
    expect(s.tcf).toEqual({ purposes: [2] })
    expect(() => JSON.stringify(s)).not.toThrow()
  })

  test('links and forms inside shadow roots count', async () => {
    const s = await scan(`${SITE}/components.html`, { setup: offline, fetch: redirects })
    const results = runChecks(s)
    expect(pick(results, 'legal').level).toBe('green')
    expect(s.legal.map(v => v.url)).toEqual([`${SITE}/impressum`, `${SITE}/datenschutz`])
    expect(pick(results, 'forms').forms.map(f => [f.action, f.problem])).toEqual([['http://shop.example/newsletter', 'unencrypted']])
  })

  test('an Impressum in href on a div, opened by a script, counts', async () => {
    const s = await scan(`${SITE}/divlink.html`, { setup: offline, fetch: redirects })
    expect(pick(runChecks(s), 'legal').level).toBe('green')
    expect(s.legal.map(v => v.url)).toEqual([`${SITE}/impressum`, `${SITE}/datenschutz`])
  })

  test('a banner that agrees in one click and refuses on no button is yellow; one in its provider’s frame that refuses is green, a chat’s frame no banner', async () => {
    const s = await scan(`${SITE}/banner.html`, { setup: offline, fetch: redirects })
    expect(s.banner).toEqual(['Einstellungen', 'Alle akzeptieren'])
    const r = pick(runChecks(s), 'third-party')
    expect(r.banner).toEqual({ accept: 'Alle akzeptieren' })
    expect(r.level).toBe('yellow')
    expect(text(s, runChecks(s), 'de')).toContain('„Alle akzeptieren“ auf der ersten Ebene, kein Knopf zum Ablehnen')

    const framed = await scan(`${SITE}/banner-frame.html`, { setup: offline, fetch: redirects })
    expect(pick(runChecks(framed), 'third-party').banner).toEqual({ accept: 'Akzeptieren', reject: 'Nur notwendige Cookies' })
    expect(framed.banner).not.toContain('Verstanden')
  })

  test('a page that blocks its own renderer ends the scan at the deadline instead of holding it for good', async () => {
    await expect(scan(`${SITE}/hang.html`, { setup: offline, fetch: redirects, timeoutMs: 5000 })).rejects.toThrow(TIMED_OUT)
    expect(MESSAGES.de.failed('https://shop.example/hang.html', TIMED_OUT)).toContain('länger als 2 Minuten')
  })

  test('a page that answers but never finishes loading still gets a report, which says it is incomplete', async () => {
    const setup = async (context: BrowserContext) => {
      await only('<script src="https://www.google-analytics.com/analytics.js"></script><img src="/haengt.png">')(context)
      // a server that throttles: the image never comes
      await context.route('**/haengt.png', () => {})
    }
    const s = await scan(`${SITE}/`, { setup, fetch: redirects, loadMs: 2000 })
    expect(s).toMatchObject({ incomplete: true, settled: false })
    expect(s.timing).toBeUndefined()
    const results = runChecks(s)
    expect(pick(results, 'third-party')).toMatchObject({ level: 'red', hosts: [{ host: 'www.google-analytics.com' }] })
    expect(text(s, results, 'de')).toContain('nicht fertig geladen')
    expect(text(s, results, 'de')).not.toContain('Die Seite lud noch nach')
    expect(html(s, results, 'en')).toContain('had not finished loading after 30 seconds')
    // one that never answers has nothing to report
    const silent = async (context: BrowserContext) => void (await context.route('**/*', () => {}))
    await expect(scan(`${SITE}/`, { setup: silent, fetch: redirects, loadMs: 1000 })).rejects.toThrow('page.goto: Timeout 1000ms exceeded')
  })

  test('a page that takes window.localStorage away is still checked', async () => {
    const s = await scan(`${SITE}/nostorage.html`, { setup: offline, fetch: redirects })
    expect(s.storage).toEqual([])
    expect(s.legal.map(v => v.url)).toEqual([`${SITE}/impressum`, `${SITE}/datenschutz`])
  })

  test('a page that turns spurlos away, as bot checks do, says so instead of checking the error page', async () => {
    await expect(scan(`${SITE}/blocked.html`, { setup: offline, fetch: redirects })).rejects.toThrow(`${REFUSED} 403`)
    expect(MESSAGES.de.failed('https://shop.example/', `${REFUSED} 403`)).toContain('mit Status 403 abgewiesen, oft wegen eines Bot-Schutzes')
    expect(MESSAGES.en.failed('https://shop.example/', `${REFUSED} 429`)).toContain('turned the request away with status 429')
    expect(MESSAGES.de.failed('https://a.example/', 'page.goto: Timeout 30000ms exceeded.')).toBe('https://a.example/ ließ sich nicht prüfen: keine Antwort nach 30 Sekunden')
    expect(MESSAGES.en.failed('https://a.example/', 'page.goto: Timeout 30000ms exceeded.')).toBe('https://a.example/ could not be checked: no answer after 30 seconds')
    // what Chromium says when it will not connect at all
    expect(MESSAGES.de.failed('https://a.example/', 'page.goto: net::ERR_SSL_VERSION_OR_CIPHER_MISMATCH at https://a.example/')).toContain('oft nur das veraltete TLS 1.0 oder 1.1')
    expect(MESSAGES.en.failed('https://a.example/', 'page.goto: net::ERR_CERT_DATE_INVALID at https://a.example/')).toContain('The certificate is invalid (ERR_CERT_DATE_INVALID).')
    expect(MESSAGES.de.failed('https://a.example/', 'page.goto: net::ERR_SSL_PROTOCOL_ERROR at https://a.example/')).toContain('bricht die verschlüsselte Verbindung ab (ERR_SSL_PROTOCOL_ERROR).')
  })

  test('a privacy policy as a PDF opens as a download, and counts as reachable; a script in its link is no text', async () => {
    const s = await scan(`${SITE}/pdf.html`, { setup: offline, fetch: redirects })
    expect(s.legal.find(v => v.url === `${SITE}/datenschutz.pdf`)).toMatchObject({ status: 200 })
    // a script inside the link is not part of its text
    expect(s.links.find(l => l.href === `${SITE}/datenschutz.pdf`)?.text).toBe('Datenschutz')
    expect(pick(runChecks(s), 'legal').level).toBe('green')
  })

  test('a server that refuses http://, often a bot check, leaves the redirect open', async () => {
    const refuses: typeof fetch = async input => {
      const r = new Response(null, { status: 403 })
      Object.defineProperty(r, 'url', { value: String(input) })
      return r
    }
    const s = await scan(`${SITE}/`, { setup: offline, fetch: refuses })
    expect(pick(runChecks(s), 'https')).toMatchObject({ level: 'yellow', http: 'refused' })
  })

  test('a page with fonts, tag manager, video, cookies and leaky forms', async () => {
    const s = await scan(`${SITE}/tracked.html`, { setup: offline, fetch: staysOnHttp })
    const results = runChecks(s)

    const third = pick(results, 'third-party')
    expect(third.level).toBe('red')
    expect(third.hosts.map(h => h.host)).toEqual(
      expect.arrayContaining(['fonts.googleapis.com', 'www.googletagmanager.com', 'www.youtube.com', 'cdn.unbekannt.example']),
    )
    // the second browser that opens the legal pages and http:// must not add to the scan
    expect(s.requests.some(r => r.url.includes('/rechtliches'))).toBe(false)

    const cookies = pick(results, 'cookies')
    expect(cookies.level).toBe('red')
    expect(cookies.cookies.map(c => c.name).sort()).toEqual(['_fbp', '_ga', 'prefs', 'session'])
    expect(cookies.storage).toEqual([{ area: 'localStorage', key: 'theme', service: undefined }])

    const legal = pick(results, 'legal')
    expect(legal.level).toBe('red')
    expect(legal.pages.map(p => [p.kind, p.visit && 'status' in p.visit ? p.visit.status : undefined])).toEqual([
      ['impressum', 404],
      ['datenschutz', undefined],
    ])

    expect(pick(results, 'https')).toMatchObject({ level: 'red', hsts: false, http: 'no-redirect' })
    expect(pick(results, 'headers').missing).toHaveLength(5)
    // the script over http is blocked, but still in the markup; the third-party ones lack integrity
    const res = pick(results, 'resources')
    expect(res.level).toBe('red')
    expect(res.findings.map(f => `${f.problem} ${f.url}`)).toEqual(
      expect.arrayContaining(['insecure http://shop.example/alt.js', 'no-integrity https://www.googletagmanager.com/gtag/js?id=G-TEST', 'no-integrity https://fonts.googleapis.com/css2?family=Inter',
        // integrity="" protects nothing
        'no-integrity https://cdn.jsdelivr.net/npm/slider.js']),
    )
    // held back by the cookie banner: it does not run, so it is no finding
    expect(res.findings.some(f => f.url.includes('maps.googleapis.com'))).toBe(false)
    expect(pick(results, 'third-party').consent).toEqual(['Usercentrics'])
    expect(pick(results, 'third-party').consentMode).toEqual({ gcs: 'G111', ads: 'granted', analytics: 'granted' })
    // the banner yellow, the trackers red
    const hostLights = Object.fromEntries(third.hosts.map(h => [h.host, hostLevel(h)]))
    expect(hostLights).toMatchObject({ 'app.usercentrics.eu': 'yellow', 'www.googletagmanager.com': 'red', 'fonts.googleapis.com': 'red' })
    expect(pick(results, 'forms').forms.map(f => f.problem)).toEqual(['unencrypted', 'third-party'])
    expect(pick(results, 'disclosure').findings.map(d => `${d.name}: ${d.value}`)).toEqual([
      'server: Apache/2.4.41 (Ubuntu)',
      'x-powered-by: PHP/8.1.2',
      'generator: WordPress 6.2',
    ])
    expect(pick(results, 'indexing').noindex).toEqual([{ source: 'meta', value: 'noindex, nofollow' }])
    // the foreign script reads canvas, audio and, where Chromium has WebGL, the graphics card; the inline emoji test is none
    const fp = pick(results, 'fingerprinting')
    expect(fp.level).toBe('red')
    expect(fp.findings.map(f => f.api)).toEqual(expect.arrayContaining(['canvas', 'audio']))
    expect(new Set(fp.findings.map(f => f.script))).toEqual(new Set(['https://fp.unbekannt.example/fp.js']))
    // the page's own inline script asks for location and notifications, and registers a service worker
    const access = pick(results, 'access')
    expect(access.level).toBe('yellow')
    expect(access.findings.map(a => [a.api, a.script, a.thirdParty])).toEqual(
      expect.arrayContaining([
        ['geolocation', `${SITE}/tracked.html`, false],
        ['notifications', `${SITE}/tracked.html`, false],
        ['service-worker', `${SITE}/tracked.html`, false],
      ]),
    )
    // the image without alt, both newsletter fields without a label, the viewport that locks zooming
    expect(pick(results, 'accessibility')).toMatchObject({
      level: 'yellow',
      problems: ['images', 'fields', 'zoom'],
      images: [`${SITE}/team.jpg`],
      fields: ['input mail', 'input mail'],
    })
    // the table of fixed width sticks out of the window
    expect(pick(results, 'mobile')).toMatchObject({ level: 'yellow', problems: ['overflow'], mobile: false })
    // the pixel and its cookie come only with the first move of the mouse, which spurlos makes without clicking
    expect(third.hosts.find(h => h.host === 'connect.facebook.net')).toMatchObject({ requests: 1, afterMove: true })
    expect(third.hosts.find(h => h.host === 'fonts.googleapis.com')?.afterMove).toBeUndefined()
    expect(cookies.cookies.find(c => c.name === '_fbp')).toMatchObject({ afterMove: true, service: { name: 'Meta Pixel' } })
    // set without Secure on an https page
    expect(pick(results, 'cookies').cookies.find(c => c.name === 'session')?.missing).toEqual(['Secure'])

    const report = text(s, results, 'de')
    expect(report).toContain('Google Fonts')
    expect(report).toContain('connect.facebook.net – Meta Pixel (1 Anfrage, erst nach der ersten Bewegung)')
    expect(report).toMatch(/^beim Aufruf \d+ Anfragen, [\d,]+ kB; davon \d+ mit [\d,]+ kB an andere Domains$/m)
    expect(report).toContain('🔴 https://fp.unbekannt.example/fp.js – liest ein Canvas mit Text aus, fremd')
    expect(report).toContain('🟡 https://shop.example/tracked.html – fragt nach dem Standort, eigen')
    expect(report).toContain('🟢 https://shop.example/tracked.html – registriert einen Service Worker, eigen')
    // each finding carries its own light, so the reader sees which one makes the check red or yellow
    expect(report).toContain('🔴 Cookie _ga (shop.example) – eigen, Google Analytics')
    expect(report).toContain('🟡 Cookie session (shop.example) – eigen, unbekannt, bis Sitzungsende, ohne Secure')
    expect(report).toContain('🟡 Header x-powered-by: PHP/8.1.2')
    expect(report).toContain('🟡 localStorage: theme – unbekannt')
    // set for two years, cut by Chrome to 400 days, and sent along to other sites
    expect(report).toContain('🟡 Cookie prefs (shop.example) – eigen, unbekannt, 400 Tage (länger als 13 Monate), SameSite=None')
    expect(report).toContain('Datenschutzerklärung: kein Link auf der Seite gefunden')
    expect(report).toContain('http://shop.example/newsletter – sendet unverschlüsselt über http')
    expect(report).toContain('Cookie-Banner erkannt: Usercentrics.')
    expect(report).toContain('Die Tracker oben laden trotzdem schon')
    expect(report).toContain('Schriften lassen sich vom eigenen Server ausliefern')
    expect(report).toContain('Referrer-Policy fehlt – etwa strict-origin-when-cross-origin')
    // the summary comes first, the worst checks lead, and without color the text holds no escape codes
    const lines = report.split('\n')
    expect(lines.slice(0, 4)).toContainEqual(expect.stringMatching(/^\d+ Mängel · \d+ Hinweise?( · \d+ in Ordnung)?$/))
    const lights = lines.filter(l => /^\S/.test(l) && /^(🔴|🟡|🟢)/.test(l)).map(l => l.slice(0, 2))
    expect(lights).toEqual([...lights].sort((a, b) => ['🔴', '🟡', '🟢'].indexOf(a) - ['🔴', '🟡', '🟢'].indexOf(b)))
    expect(report).not.toContain('\x1b[')
    expect(text(s, results, 'de', { color: true })).toContain('\x1b[1m')

    const english = text(s, results, 'en')
    expect(english).toContain('Privacy policy: no link found on the page')
    expect(english).toContain('Cookie _ga (shop.example) – first-party, Google Analytics')
    expect(english).toContain('http:// serves the page without redirecting to https://.')
    expect(english).not.toMatch(/[äöüß„]/)
  })

  test('a WebSocket, a STUN server and a preconnect count as third parties, though no http request goes to them', async () => {
    const s = await scan(`${SITE}/socket.html`, { setup: offline, fetch: redirects })
    expect(s.requests).toContainEqual({ url: 'ws://127.0.0.1:9/chat', host: '127.0.0.1', type: 'websocket' })
    expect(s.requests).toContainEqual({ url: 'stun:127.0.0.3:9', host: '127.0.0.3', type: 'webrtc' })
    const results = runChecks(s)
    // dns-prefetch only asks the resolver: no host
    expect(pick(results, 'third-party')).toMatchObject({
      level: 'red',
      hosts: [
        { host: '127.0.0.1', requests: 1 },
        { host: '127.0.0.2', requests: 0, preconnect: true },
        { host: '127.0.0.3', requests: 1 },
      ],
    })
    // the page's own inline script: yellow
    expect(pick(results, 'fingerprinting')).toMatchObject({ level: 'yellow', findings: [{ api: 'webrtc', script: `${SITE}/socket.html` }] })
    expect(text(s, results, 'de')).toContain('127.0.0.2 – nur preconnect, keine Anfrage')
  })

  test('--mobile opens the page as a phone: its screen, touch, and Chrome on Android with spurlos in the user agent', async () => {
    seen.length = 0
    const s = await scan(`${SITE}/`, { setup: offline, fetch: redirects, mobile: true })
    expect(s.mobile).toBe(true)
    expect(s.width.window).toBe(PHONE.width)
    expect(s.userAgent).toMatch(/^Mozilla\/5\.0 \(Linux; Android 10; K\) .* Mobile Safari\/537\.36 spurlos\/\d+\.\d+\.\d+$/)
    expect(seen.find(r => r.url === `${SITE}/`)?.ua).toBe(s.userAgent)
    const results = runChecks(s)
    expect(pick(results, 'mobile')).toMatchObject({ level: 'green', mobile: true })
    expect(text(s, results, 'de')).toContain('als Smartphone aufgerufen (--mobile)')
    // the table of fixed width is far too wide for a phone
    const wide = await scan(`${SITE}/tracked.html`, { setup: offline, fetch: staysOnHttp, mobile: true })
    expect(pick(runChecks(wide), 'mobile')).toMatchObject({ problems: ['overflow'], width: { window: PHONE.width } })
  })

  test('an email address and values from the page address that go to other sites are found', async () => {
    const s = await scan(`${SITE}/danke.html?email=max%40mail.example&bestellung=A12345678&utm_source=newsletter`, { setup: offline, fetch: redirects })
    const leaks = pick(runChecks(s), 'leaks')
    expect(leaks.level).toBe('red')
    expect(leaks.findings.map(l => [l.host, l.what, l.param])).toEqual([
      ['www.google-analytics.com', 'email', undefined],
      ['www.google-analytics.com', 'query', 'bestellung'],
    ])
    expect(text(s, runChecks(s), 'de')).toContain('🔴 www.google-analytics.com – bekommt eine E-Mail-Adresse, Google Analytics (1 Anfrage)')
  })

  test('a screenshot only when asked for', async () => {
    expect((await scan(`${SITE}/`, { setup: offline, fetch: redirects })).screenshot).toBeUndefined()
    const s = await scan(`${SITE}/`, { setup: offline, fetch: redirects, screenshot: true })
    // a JPEG, in base64
    expect(Buffer.from(s.screenshot ?? '', 'base64').subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]))
  })

  test('says each step as it starts, in order', async () => {
    const steps: string[] = []
    await scan(`${SITE}/`, { setup: offline, fetch: redirects, onStep: step => steps.push(step) })
    expect(steps).toEqual(['browser', 'load', 'move', 'legal'])
  })

  test('the page sees a regular Chrome with spurlos added, the side requests an open bot', async () => {
    seen.length = 0
    fetched.length = 0
    const s = await scan(`${SITE}/`, { setup: offline, fetch: redirects })

    expect(s.userAgent).toMatch(/^Mozilla\/5\.0 \(.+\) AppleWebKit\/537\.36 \(KHTML, like Gecko\) Chrome\/\d+\.0\.0\.0 Safari\/537\.36 spurlos\/\d+\.\d+\.\d+$/)
    const page = seen.find(r => r.url === `${SITE}/`)
    expect(page?.ua).toBe(s.userAgent)
    expect(page?.ch).toMatch(/"Chromium"/)
    expect(page?.ch).not.toMatch(/Headless/)

    expect(seen.find(r => r.url === `${SITE}/impressum`)?.ua).toBe(BOT_AGENT)
    // http:// as the page: DuckDuckGo serves a bot the page there, a browser a redirect
    expect(fetched).toEqual([s.userAgent])
    expect(BOT_AGENT).toMatch(/^spurlos\/\d+\.\d+\.\d+ \(\+https:\/\/github\.com\/mmohrx\/spurlos\)$/)
  })

  test('--user-agent replaces every one of them', async () => {
    seen.length = 0
    fetched.length = 0
    await scan(`${SITE}/`, { setup: offline, fetch: redirects, userAgent: 'Test/1' })
    expect(new Set(seen.map(r => r.ua))).toEqual(new Set(['Test/1']))
    expect(fetched).toEqual(['Test/1'])
  })

  test('with --gpc every request of the page says Sec-GPC: 1, scripts see navigator.globalPrivacyControl, the report says so', async () => {
    const without = await scan(`${SITE}/gpc.html`, { setup: offline, fetch: redirects })
    expect(without.requests.some(r => r.host === 'www.google-analytics.com')).toBe(true)
    expect(without.gpc).toBeUndefined()
    seen.length = 0
    const s = await scan(`${SITE}/gpc.html`, { setup: offline, fetch: redirects, gpc: true })
    expect(s.gpc).toBe(true)
    expect(s.requests.some(r => r.host === 'www.google-analytics.com')).toBe(false)
    expect(seen.find(r => r.url === `${SITE}/gpc.html`)?.gpc).toBe('1')
    expect(text(s, runChecks(s), 'de')).toContain('mit Global Privacy Control aufgerufen (--gpc)')
  })

  test('an ad server that hands its ID on to a partner, as cookie syncing does, is red under leaks', async () => {
    const s = await scan(`${SITE}/sync.html`, { setup: offline, fetch: redirects })
    expect(s.cookies.map(c => `${c.name} ${c.domain}`)).toContain('uid ads.sync.example')
    const r = pick(runChecks(s), 'leaks')
    expect(r.level).toBe('red')
    expect(r.findings.map(l => [l.host, l.what, l.param, l.from])).toEqual([['px.partner.example', 'id', 'uid', 'ads.sync.example']])
    expect(text(s, runChecks(s), 'de')).toContain('px.partner.example – bekommt die ID aus dem Cookie uid von ads.sync.example')
  })

  test('the privacy policy is read as text for the names of the services the page loads; only the names are kept', async () => {
    const s = await scan(`${SITE}/policy.html`, { setup: offline, fetch: redirects })
    expect(s.policy).toEqual({ url: `${SITE}/policy-datenschutz`, named: expect.arrayContaining(['Google Fonts', 'YouTube']) })
    expect(s.policy?.named).not.toContain('Google Analytics')
    expect(s.legal.every(v => !('text' in v))).toBe(true)
    const r = pick(runChecks(s), 'policy')
    expect(r.level).toBe('yellow')
    expect(r.services).toEqual([
      { name: 'Google Analytics', named: false },
      { name: 'Google Fonts', named: true },
      { name: 'YouTube', named: true },
    ])
    expect(text(s, runChecks(s), 'de')).toContain('Google Analytics – im Text nicht gefunden')
    // the clean page's policy is a few words: not read, and with nothing to name green either way
    const clean = await scan(`${SITE}/`, { setup: offline, fetch: redirects })
    expect(clean.policy).toBeUndefined()
  })
})
