import { describe, expect, test } from 'vitest'
import { runChecks } from '../src/checks.ts'
import { subpages, visitAll } from '../src/pages.ts'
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

describe('visitAll', () => {
  /** pages by address: the links on it, or where it redirects to */
  const visits = (site: Record<string, string[] | string>) => {
    const asked: string[] = []
    const visit = async (url: string, n: number, total: number): Promise<Report | undefined> => {
      asked.push(`${n}/${total} ${url}`)
      const page = site[url]
      if (page === undefined) return undefined
      return { scan: { url, finalUrl: typeof page === 'string' ? page : url, links: typeof page === 'string' ? [] : links(...page) } as Scan, results: [] }
    }
    return { asked, visit }
  }

  test('checks no more pages than asked for, and without --pages only the address', async () => {
    const site = { [at]: ['/a', '/b', '/c'], [`${at}a`]: ['/deeper'], [`${at}b`]: [], [`${at}c`]: [] }
    const three = visits(site)
    expect((await visitAll([at], 3, three.visit)).map(r => r.subpage?.of)).toEqual([undefined, at, at])
    expect(three.asked).toEqual([`1/1 ${at}`, `2/3 ${at}a`, `3/3 ${at}b`])
    const one = visits(site)
    await visitAll([at], 1, one.visit)
    expect(one.asked).toEqual([`1/1 ${at}`])
  })

  test('an address given is not checked twice; one that redirects to a checked page or away is no subpage; a failed one is left out', async () => {
    const v = visits({ [at]: ['/a', '/back', '/away', '/broken'], [`${at}a`]: [], [`${at}back`]: at, [`${at}away`]: 'https://andere.de/' })
    const reports = await visitAll([at, `${at}a`], 9, v.visit)
    expect(reports.map(r => r.scan.url)).toEqual([at, `${at}a`])
    expect(v.asked.filter(a => a.endsWith(`${at}a`))).toHaveLength(1)
  })

  test('with a login, no link of another server is followed', async () => {
    const v = visits({ 'https://firma.de/': at, [at]: ['/a'] })
    await visitAll(['https://firma.de/'], 5, async (u, n, t) => {
      const r = await v.visit(u, n, t)
      return r && { ...r, scan: { ...r.scan, links: links('/a') } }
    }, 'https://firma.de')
    expect(v.asked).toEqual(['1/1 https://firma.de/'])
  })
})

test('a map only the contact page embeds is named there as additional, in every format', { timeout: 60_000 }, async () => {
  const visit = async (url: string): Promise<Report> => {
    const s = await scan(url, { setup: offline, fetch: redirects })
    return { scan: s, results: runChecks(s) }
  }
  const reports = await visitAll([`${SITE}/start.html`], 2, visit)
  expect(reports.map(r => r.scan.url)).toEqual([`${SITE}/start.html`, `${SITE}/anfahrt`])
  const sub = reports[1]!
  expect(sub.subpage?.additional).toContainEqual({ key: 'third-party google.com', level: 'red' })

  const de = text(sub.scan, sub.results, 'de', { subpage: sub.subpage! })
  expect(de).toMatch(/^Unterseite von https:\/\/shop\.example\/start\.html: \d+ Befunde? mehr oder schwerer als dort$/m)
  expect(de).toMatch(/^zusätzlich: www\.google\.com$/m)
  expect(htmlReports(reports, 'en')).toContain('<p class="meta">additional: www.google.com</p>')
  expect(JSON.parse(jsonReports(reports, 'en'))[1].subpage.of).toBe(`${SITE}/start.html`)
  const same = text(sub.scan, sub.results, 'en', { subpage: { of: SITE, additional: [] } })
  expect(same).toContain(`Subpage of ${SITE}: no findings beyond those there`)
})
