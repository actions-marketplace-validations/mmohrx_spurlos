import { describe, expect, test } from 'vitest'
import { runChecks } from '../src/checks.ts'
import { subpages, visitAll, type PagesNote, type Turn } from '../src/pages.ts'
import { htmlReports, jsonReports, text, type Report } from '../src/report.ts'
import { scan, type Scan } from '../src/scan.ts'
import { offline, redirects, SITE } from './site.ts'

const at = 'https://www.firma.de/'
const links = (...hrefs: string[]) => hrefs.map(h => ({ text: '', href: new URL(h, at).href }))

describe('subpages', () => {
  test('contact first, then one of each section, then the rest, other languages last', () => {
    expect(subpages(links('/en/', '/shop/a', '/shop/b', '/blog/x', '/de/kontakt'), at)).toEqual([`${at}de/kontakt`, `${at}shop/a`, `${at}blog/x`, `${at}shop/b`, `${at}en/`])
  })

  test('only pages of the same server, each once, and none that is a file, a query, a legal page or does something', () => {
    const out = ['/', '/#top', 'http://www.firma.de/a', 'https://shop.firma.de/', 'mailto:a@firma.de', '/preise.pdf', '/bild.JPG', '/suche?q=1', '/impressum', '/privacy', '/logout', '/cart', '/konto/l%C3%B6schen']
    expect(subpages(links(...out, '/team', '/team/', '/team#anna', '/jobs.html', '/v1.2'), at)).toEqual([`${at}team`, `${at}jobs.html`, `${at}v1.2`])
    expect(subpages([{ text: 'Abmelden', href: `${at}x` }, { text: 'Datenschutz', href: `${at}y` }], at)).toEqual([])
  })
})

describe('subpages, by what a link says', () => {
  const kept = (l: { text: string; href: string }[], from = at, lang?: string) => subpages(l, from, lang).map(u => u.slice(at.length - 1))

  test('whole words only: /design-outlet does not sign out; what logs out, unsubscribes or fills the cart is left out', () => {
    const pages = ['/basketball', '/design-outlet', '/blog-offer', '/katalog-offline', '/blog-out-of-office', '/deleted-scenes']
    expect(kept(links(...pages))).toEqual(pages)
    expect(kept(links('/ausloggen', '/newsletter/abbestellen', '/konto/deactivate', '/log-out', '/de/kasse/', '/add-to-cart/7'))).toEqual([])
    const named = (text: string) => kept([{ text, href: `${at}x` }])
    expect(named('Schuh 49 € In den Warenkorb')).toEqual(['/x'])
    for (const text of ['In den Warenkorb', 'Newsletter abbestellen', ' Log out ']) expect(named(text)).toEqual([])
  })

  test('pages of any kind count, files do not', () => {
    expect(kept(links('/a.shtml', '/b.xhtml', '/c.do', '/d.7z', '/e.torrent', '/f.PDF'))).toEqual(['/a.shtml', '/b.xhtml', '/c.do'])
  })

  test('under a language, the next step is the section; other languages last, by the address or else by the page’s language', () => {
    const l = links('/de/shop/a', '/de/shop/b', '/en/products', '/de/blog', '/fr')
    expect(kept(l, `${at}de/`)).toEqual(['/de/shop/a', '/de/blog', '/de/shop/b', '/en/products', '/fr'])
    expect(kept(l, at, 'de-DE')).toEqual(['/de/shop/a', '/de/blog', '/de/shop/b', '/en/products', '/fr'])
  })

  test('contact lenses are no contact page, and contact pages take two places at most', () => {
    expect(kept(links('/kontaktlinsen/a', '/contact-lenses', '/kontakt'))).toEqual(['/kontakt', '/kontaktlinsen/a', '/contact-lenses'])
    expect(kept(links('/shop', '/standorte/a', '/standorte/b', '/standorte/c', '/blog'))).toEqual(['/standorte/a', '/standorte/b', '/shop', '/blog', '/standorte/c'])
  })

  test('a legal page linked first by another text, and the start page as /index.html, are none', () => {
    expect(kept([{ text: 'mehr erfahren', href: `${at}dsgvo` }, { text: 'Datenschutz', href: `${at}dsgvo` }, { text: 'Start', href: `${at}index.html` }])).toEqual([])
  })
})

describe('visitAll', () => {
  type Page = string[] | string | number
  /** pages by address: the links on it, where it redirects to, or its error status */
  const visits = (site: Record<string, Page>) => {
    const asked: string[] = []
    const told: PagesNote[] = []
    const visit = async (url: string, { n, total, picked }: Turn): Promise<Report | undefined> => {
      asked.push(`${n}/${total} ${url}${picked ? ' picked' : ''}`)
      const page = site[url]
      if (page === undefined) return undefined
      const scan = { url, finalUrl: typeof page === 'string' ? page : url, links: links(...(Array.isArray(page) ? page : ['/a'])), ...(typeof page === 'number' ? { status: page } : {}) } as Scan
      return { scan, results: [] }
    }
    return { asked, told, visit, tell: (n: PagesNote) => void told.push(n) }
  }

  test('checks no more pages than asked for, and without --pages only the address', async () => {
    const site = { [at]: ['/a', '/b', '/c'], [`${at}a`]: ['/deeper'], [`${at}b`]: [], [`${at}c`]: [] }
    const three = visits(site)
    expect((await visitAll([at], 3, three.visit, three.tell)).map(r => r.subpage?.of)).toEqual([undefined, at, at])
    expect(three.asked).toEqual([`1/1 ${at}`, `2/3 ${at}a picked`, `3/3 ${at}b picked`])
    expect(three.told).toEqual([])
    const one = visits(site)
    await visitAll([at], 1, one.visit, one.tell)
    expect(one.asked).toEqual([`1/1 ${at}`])
    expect(one.told).toEqual([])
  })

  test('a page that redirects to a checked one or away, or is an error page, is opened but no subpage, and said so', async () => {
    const v = visits({ [at]: ['/a', '/back', '/away', '/broken', '/gone', '/ok'], [`${at}a`]: [], [`${at}back`]: at, [`${at}away`]: 'https://andere.de/', [`${at}broken`]: 500, [`${at}ok`]: [] })
    const reports = await visitAll([at, `${at}a`], 6, v.visit, v.tell)
    expect(reports.map(r => r.scan.url)).toEqual([at, `${at}ok`, `${at}a`])
    expect(v.asked.slice(0, 6)).toEqual([`1/2 ${at}`, `2/7 ${at}back picked`, `3/7 ${at}away picked`, `4/7 ${at}broken picked`, `5/7 ${at}gone picked`, `6/7 ${at}ok picked`])
    // the address given comes once, and not as a subpage
    expect(v.asked.filter(a => a.includes(`${at}a`) && !a.includes('away'))).toEqual([`7/7 ${at}a`])
    expect(v.told).toEqual([
      { kind: 'known', url: `${at}back`, to: at },
      { kind: 'away', url: `${at}away`, to: 'https://andere.de/' },
      { kind: 'status', url: `${at}broken`, status: 500 },
      { kind: 'few', url: `${at}a`, found: 0, wanted: 5 },
    ])
  })

  test('with a login, links are followed on its server only', async () => {
    const site = { 'https://firma.de/': at, [at]: ['/a'], [`${at}a`]: [] }
    const away = visits(site)
    await visitAll(['https://firma.de/'], 2, away.visit, away.tell, 'https://firma.de')
    expect(away.asked).toEqual(['1/1 https://firma.de/'])
    expect(away.told).toEqual([{ kind: 'login', url: 'https://firma.de/', to: at }])
    const same = visits(site)
    await visitAll([at], 2, same.visit, same.tell, 'https://www.firma.de')
    expect(same.asked).toEqual([`1/1 ${at}`, `2/2 ${at}a picked`])
  })
})

test('a map only the contact page embeds is named there as additional, in every format', { timeout: 60_000 }, async () => {
  const visit = async (url: string): Promise<Report> => {
    const s = await scan(url, { setup: offline, fetch: redirects })
    return { scan: s, results: runChecks(s) }
  }
  const reports = await visitAll([`${SITE}/start.html`], 2, visit, () => {})
  expect(reports.map(r => r.scan.url)).toEqual([`${SITE}/start.html`, `${SITE}/anfahrt`])
  const sub = reports[1]!
  expect(sub.subpage?.additional).toContainEqual({ key: 'third-party google.com', level: 'red' })

  // a list, as --pages may find no other page
  expect(Array.isArray(JSON.parse(jsonReports(reports.slice(0, 1), 'en', true)))).toBe(true)

  const de = text(sub.scan, sub.results, 'de', { subpage: sub.subpage! })
  expect(de).toMatch(/^Unterseite von https:\/\/shop\.example\/start\.html: \d+ Befunde? mehr oder schwerer als dort$/m)
  expect(de).toMatch(/^zusätzlich: www\.google\.com$/m)
  expect(htmlReports(reports, 'en')).toContain('<p class="meta">additional: www.google.com</p>')
  expect(JSON.parse(jsonReports(reports, 'en'))[1].subpage.of).toBe(`${SITE}/start.html`)
  const same = text(sub.scan, sub.results, 'en', { subpage: { of: SITE, additional: [] } })
  expect(same).toContain(`Subpage of ${SITE}: no findings beyond those there`)
})
