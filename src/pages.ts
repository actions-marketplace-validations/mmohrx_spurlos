import { compare, isLegalLink, type Finding } from './checks.ts'
import type { Report } from './report.ts'
import type { Link } from './scan.ts'

/** the most pages --pages checks per address: enough to see what differs, too few to be a load */
export const MAX_PAGES = 10

// a link that does something when opened, instead of showing a page: spurlos only looks. Whole words: no /design-outlet
const ACTS = /(?<!\p{L})(?:log[-_ ]?(?:out|off)|sign[-_ ]?(?:out|off)|ausloggen|abmelden|abmeldung|abbestellen|austragen|unsubscribe|opt[-_ ]?out|deactivate|deaktivieren|delete|remove|löschen|loeschen|add[-_ ]to[-_ ](?:cart|basket)|in[-_ ]den[-_ ]warenkorb)(?!\p{L})/iu
// the cart and the checkout, as a step of the path: empty for a new visitor
const CART = /\/(?:warenkorb|cart|basket|checkout|kasse)(?:[/.]|$)/i
// a file, not a page: the browser would download it, or show it bare
const FILE = /\.(?:pdf|docx?|xlsx?|pptx?|od[tsp]|rtf|txt|csv|xml|json|ics|vcf|zip|rar|7z|t?gz|bz2|xz|tar|dmg|exe|msi|apk|pkg|deb|iso|torrent|jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|heic|mp[34]|m4[av]|mov|avi|webm|og[gv]|wav|flac|epub|mobi|css|js|mjs|map|woff2?|ttf|otf|eot|rss|atom)$/i
// where maps, captchas and forms tend to sit; not contact lenses, nor paying contactless
const CONTACT = /kontakt(?!lins|los)|contact(?![-_ ]?lens|less)|anfahrt|standort/i
const MAX_CONTACTS = 2
// a language at the start of a path: /en/, /de-at/
const LOCALE = /^[a-z]{2}(?:[-_][a-z]{2})?$/i

/** an address as the page it stands for: without fragment, and /, /index.html or no slash at the end the same */
const pageOf = (url: string) => {
  const u = new URL(url)
  return u.origin + u.pathname.replace(/\/index\.(?:html?|php)$/i, '/').replace(/\/+$/, '')
}

/** a path as a reader sees it: %C3%B6 as ö */
const readable = (path: string) => {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

/** by its path, or by its text if that is short: a whole product card may end in „In den Warenkorb“ and lead to the product */
const acts = (path: string, text: string) => CART.test(path) || ACTS.test(path) || (text.trim().split(/\s+/).length <= 3 && ACTS.test(text))

/**
 * The pages a page links to on its own server (scheme, host, port), the ones most likely to differ first: up to two for
 * contact, then the first of each section (/shop/…, /blog/…), then the rest as they come, and last those in other
 * languages, which mostly load the same. Left out are the legal pages, which every scan opens anyway, files, addresses
 * with a query, and links that log out, buy or delete. lang: the page's language, where its address names none.
 */
export function subpages(links: Link[], pageUrl: string, lang?: string): string[] {
  const start = new URL(pageUrl)
  const same: { l: Link; u: URL }[] = []
  for (const l of links) {
    try {
      const u = new URL(l.href)
      if (u.origin === start.origin) same.push({ l, u })
    } catch {
      // not an address
    }
  }
  // a legal page may be linked twice, once by a text that does not say so
  const seen = new Set([pageOf(pageUrl), ...same.filter(({ l }) => isLegalLink(l)).map(({ u }) => pageOf(u.href))])
  const first = start.pathname.split('/')[1] ?? ''
  const own = (LOCALE.test(first) ? first : lang?.trim().split(/[-_]/)[0])?.toLowerCase()
  const found: { url: string; rank: number }[] = []
  const sections = new Set<string>()
  let contacts = 0
  for (const { l, u } of same) {
    const path = readable(u.pathname)
    if (u.search || FILE.test(path) || acts(path, l.text)) continue
    u.hash = ''
    const page = pageOf(u.href)
    if (seen.has(page)) continue
    seen.add(page)
    const [head = '', second = ''] = path.split('/').slice(1)
    const locale = LOCALE.test(head) ? head.toLowerCase() : undefined
    // without a language to compare with, only the bare start page of one (/en/) is known to be a translation
    const translated = locale !== undefined && (own ? locale !== own && locale.split(/[-_]/)[0] !== own : !second)
    const section = locale ? second : head
    const contact = !translated && contacts < MAX_CONTACTS && CONTACT.test(`${path} ${l.text}`)
    if (contact) contacts++
    found.push({ url: u.href, rank: contact ? 0 : translated ? 3 : sections.has(section) ? 2 : 1 })
    if (!translated) sections.add(section)
  }
  // sort is stable: of equal rank, the first on the page stays first
  return found.sort((a, b) => a.rank - b.rank).map(f => f.url)
}

/** what a page found by --pages has that the page it was found on has not, or has milder */
export type Subpage = { of: string; additional: Finding[] }

/**
 * what the user should know of the pages --pages picks. Of one left out: away, it redirects to another server · known, it
 * leads to a page checked already · status, it is an error page. Of the page given: few, it links to fewer than asked
 * for · login, it redirects to where the login does not go
 */
export type PagesNote =
  | { kind: 'away' | 'known' | 'login'; url: string; to: string }
  | { kind: 'status'; url: string; status: number }
  | { kind: 'few'; url: string; found: number; wanted: number }

/** n of total: for the progress line · picked: found by --pages, not given by the user */
export type Turn = { n: number; total: number; picked: boolean }

/**
 * Checks each address and, with pages over 1, that many pages in all from its links. visit checks one page, and gives
 * nothing if it could not. A subpage that ends on a page already checked or on another server, or that is an error page,
 * is left out, and tell says so.
 * origin: with a login, the only server it is for; links elsewhere are not followed.
 */
export async function visitAll(
  urls: string[],
  pages: number,
  visit: (url: string, turn: Turn) => Promise<Report | undefined>,
  tell: (note: PagesNote) => void,
  origin?: string,
): Promise<Report[]> {
  const reports: Report[] = []
  // the addresses given come once each anyway, so no link leads to one of them again
  const seen = new Set(urls.map(pageOf))
  let n = 0
  let total = urls.length
  for (const url of urls) {
    const start = await visit(url, { n: ++n, total, picked: false })
    if (!start) continue
    reports.push(start)
    const { finalUrl, links, accessibility } = start.scan
    seen.add(pageOf(finalUrl))
    if (pages <= 1) continue
    if (origin && new URL(finalUrl).origin !== origin) {
      tell({ kind: 'login', url, to: finalUrl })
      continue
    }
    const next = subpages(links, finalUrl, accessibility?.lang).filter(u => !seen.has(pageOf(u))).slice(0, pages - 1)
    if (next.length < pages - 1) tell({ kind: 'few', url: finalUrl, found: next.length, wanted: pages - 1 })
    total += next.length
    for (const u of next) {
      const turn = { n: ++n, total, picked: true }
      // a page before it may have ended here by a redirect
      if (seen.has(pageOf(u))) {
        tell({ kind: 'known', url: u, to: u })
        continue
      }
      seen.add(pageOf(u))
      const report = await visit(u, turn)
      if (!report) continue
      const { finalUrl: end, status } = report.scan
      if (new URL(end).origin !== new URL(finalUrl).origin) tell({ kind: 'away', url: u, to: end })
      else if (pageOf(end) !== pageOf(u) && seen.has(pageOf(end))) tell({ kind: 'known', url: u, to: end })
      else if (status) tell({ kind: 'status', url: u, status })
      else {
        seen.add(pageOf(end))
        reports.push({ ...report, subpage: { of: finalUrl, additional: compare(report.results, start.results).fresh } })
      }
    }
  }
  return reports
}
