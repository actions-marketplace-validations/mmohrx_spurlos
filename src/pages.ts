import { compare, isLegalLink, type Finding } from './checks.ts'
import type { Report } from './report.ts'
import type { Link } from './scan.ts'

/** the most pages --pages checks per address: enough to see what differs, too few to be a load */
export const MAX_PAGES = 10

// a link that does something when opened, instead of showing a page: spurlos only looks
const ACTS = /log-?(?:out|off)|sign-?(?:out|off)|abmeld|austragen|unsubscribe|opt-?out|warenkorb|\bcart\b|basket|checkout|delete|remove|löschen/i
// a file, not a page: the browser would download it, or show it bare
const FILE = /\.(?!html?$|php$|aspx?$|jsp$)[a-z][a-z0-9]{1,4}$/i
// where maps, captchas and forms tend to sit
const CONTACT = /kontakt|contact|anfahrt|standort/i

// the start page in another language: /en/, /de-at
const TRANSLATED = /^\/[a-z]{2}(?:[-_][a-z]{2})?\/?$/i

/** an address as the page it stands for: without fragment, and with or without a slash at the end the same */
const pageOf = (url: string) => {
  const u = new URL(url)
  return u.origin + u.pathname.replace(/\/+$/, '')
}

/** a link's path and text as a reader sees them: %C3%B6 as ö */
const wordsOf = (l: Link) => {
  const path = new URL(l.href).pathname
  try {
    return `${decodeURIComponent(path)} ${l.text}`
  } catch {
    return `${path} ${l.text}`
  }
}

/**
 * The pages a page links to on its own server (scheme, host, port), the ones most likely to differ first: contact,
 * then the first of each section (/shop/…, /blog/…), then the rest as they come, and
 * last the start page in other languages, which mostly loads the same. Left out are the legal pages, which
 * every scan opens anyway, files, addresses with a query, and links that log out, buy or delete.
 */
export function subpages(links: Link[], pageUrl: string): string[] {
  const { origin } = new URL(pageUrl)
  const seen = new Set([pageOf(pageUrl)])
  const found: { url: string; rank: number }[] = []
  const sections = new Set<string>()
  for (const l of links) {
    let u: URL
    try {
      u = new URL(l.href)
    } catch {
      continue
    }
    if (u.origin !== origin || u.search || FILE.test(u.pathname) || ACTS.test(wordsOf(l)) || isLegalLink(l)) continue
    u.hash = ''
    const page = pageOf(u.href)
    if (seen.has(page)) continue
    seen.add(page)
    const section = u.pathname.split('/')[1] ?? ''
    found.push({ url: u.href, rank: CONTACT.test(wordsOf(l)) ? 0 : TRANSLATED.test(u.pathname) ? 3 : sections.has(section) ? 2 : 1 })
    sections.add(section)
  }
  // sort is stable: of equal rank, the first on the page stays first
  return found.sort((a, b) => a.rank - b.rank).map(f => f.url)
}

/** what a page found by --pages has that the page it was found on has not, or has milder */
export type Subpage = { of: string; additional: Finding[] }

/**
 * Checks each address and, with pages over 1, that many pages in all from its links. visit checks one page, and gives
 * nothing if it could not. A subpage that ends on a page already checked, or on another server, is left out: it is none.
 * origin: with a login, the only server it is for; links elsewhere are not followed.
 */
export async function visitAll(
  urls: string[],
  pages: number,
  visit: (url: string, n: number, total: number) => Promise<Report | undefined>,
  origin?: string,
): Promise<Report[]> {
  const reports: Report[] = []
  // the addresses given come once each anyway, so no link leads to one of them again
  const seen = new Set(urls.map(pageOf))
  let n = 0
  let total = urls.length
  for (const url of urls) {
    const start = await visit(url, ++n, total)
    if (!start) continue
    reports.push(start)
    const { finalUrl, links } = start.scan
    seen.add(pageOf(finalUrl))
    if (pages <= 1 || (origin && new URL(finalUrl).origin !== origin)) continue
    const next = subpages(links, finalUrl).filter(u => !seen.has(pageOf(u))).slice(0, pages - 1)
    total += next.length
    for (const u of next) {
      // a page before it may have ended here by a redirect
      if (seen.has(pageOf(u))) {
        total--
        continue
      }
      seen.add(pageOf(u))
      const report = await visit(u, ++n, total)
      if (!report) continue
      const end = report.scan.finalUrl
      if (new URL(end).origin !== new URL(finalUrl).origin || (pageOf(end) !== pageOf(u) && seen.has(pageOf(end)))) continue
      seen.add(pageOf(end))
      reports.push({ ...report, subpage: { of: finalUrl, additional: compare(report.results, start.results).fresh } })
    }
  }
  return reports
}
