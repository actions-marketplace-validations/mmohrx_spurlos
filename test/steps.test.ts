import { expect, test } from 'vitest'
import { serviceOfHost, type CookieFinding, type Result, type ThirdParty } from '../src/checks.ts'
import { htmlReports, text } from '../src/report.ts'
import { steps } from '../src/steps.ts'
import type { Scan } from '../src/scan.ts'

const host = (host: string, extra: Partial<ThirdParty> = {}): ThirdParty => ({ host, service: serviceOfHost(host), requests: 1, ...extra })
const third = (hosts: ThirdParty[], extra: object = {}): Result => ({ check: 'third-party', level: 'red', hosts, consent: [], selfHosted: [], ...extra })
const cookie = (name: string, tracker: string | undefined, extra: Partial<CookieFinding> = {}): CookieFinding => ({ name, domain: 'www.firma.de', expires: -1, secure: true, httpOnly: false, sameSite: 'Lax', thirdParty: false, service: tracker ? serviceOfHost(tracker) : undefined, missing: [], ...extra })
const cookies = (list: CookieFinding[]): Result => ({ check: 'cookies', level: 'red', cookies: list, storage: [] })
const https = (extra: object): Result => ({ check: 'https', level: 'yellow', https: true, hsts: true, ...extra })
const headers = (...missing: string[]): Result => ({ check: 'headers', level: 'yellow', missing, checked: 5, weak: [] })
const scan = { url: 'https://www.firma.de/', finalUrl: 'https://www.firma.de/', settled: true, requests: [] } as unknown as Scan

test('trackers and the tag manager that starts them are one step, and only what goes away with it is counted', () => {
  const results = [
    third([host('www.google-analytics.com'), host('www.googletagmanager.com'), host('fonts.googleapis.com'), host('fonts.gstatic.com'), host('app.usercentrics.eu'), host('cdn.firma-cdn.de', { own: 'option' })]),
    cookies([cookie('_ga', 'www.google-analytics.com'), cookie('_ga_X', 'www.google-analytics.com'), cookie('warenkorb', undefined, { missing: ['Secure'] })]),
  ]
  expect(steps(results)).toEqual([
    { what: 'trackers', level: 'red', names: ['Google Analytics', 'Google Tag Manager'], saved: { servers: 2, cookies: 2, storage: 0 } },
    { what: 'self-host', level: 'red', names: ['Google Fonts'], saved: { servers: 2, cookies: 0, storage: 0 } },
    // neither the cookie banner nor the site's own server
    { what: 'cookies', level: 'yellow', count: 1 },
  ])
  // an entry in browser storage alone is yellow in its check, and here too
  const stored: Result = { check: 'cookies', level: 'yellow', cookies: [], storage: [{ area: 'localStorage', key: '_ga', service: serviceOfHost('www.google-analytics.com') }] }
  expect(steps([stored])).toEqual([{ what: 'trackers', level: 'yellow', names: ['Google Analytics'], saved: { servers: 0, cookies: 0, storage: 1 } }])

  const de = text(scan, results, 'de')
  expect(de).toContain('Was du tun kannst\n  1. Erst nach der Zustimmung laden: Google Analytics und Google Tag Manager (2\n     Server und 2 Cookies weniger)\n  2. Vom eigenen Server ausliefern: Google Fonts (2 Server weniger)\n  3. 1 Cookie mit Secure oder HttpOnly schützen\n')
  expect(de.indexOf('Was du tun kannst')).toBeLessThan(de.indexOf('Fremde Server'))
})

test('unknown servers and red cookies of others are to be looked at, a captcha and an embed can wait', () => {
  const found = steps([
    third([host('www.google.com', { service: { name: 'reCAPTCHA', category: 'captcha', hosts: [] } }), host('cdn.unbekannt.example'), host('www.youtube.com')]),
    cookies([cookie('fremd', undefined, { thirdParty: true, domain: 'unbekannt.example', missing: ['Secure'] })]),
  ])
  expect(found.map(s => `${s.level} ${s.what}`)).toEqual(['red embeds', 'red review', 'red foreign-cookies', 'yellow captcha'])
})

test('red before yellow, at most five steps, and how many more there are', () => {
  const results: Result[] = [
    headers('Referrer-Policy'),
    https({ hsts: false, http: 'no-redirect', certDaysLeft: 3 }),
    { check: 'legal', level: 'red', pages: [{ kind: 'impressum' }, { kind: 'datenschutz', link: { text: 'Datenschutz', href: 'https://www.firma.de/ds' }, visit: { url: 'https://www.firma.de/ds', status: 404 } }] } as Result,
    { check: 'indexing', level: 'yellow', noindex: [{ source: 'meta', value: 'noindex' }] },
    { check: 'disclosure', level: 'yellow', findings: [{ source: 'header', name: 'server', value: 'nginx/1.2', version: true }] },
  ]
  expect(steps(results).map(s => s.what)).toEqual(['certificate', 'link', 'reach', 'redirect', 'headers', 'noindex', 'versions'])
  // a certificate with some days left is yellow, and waits behind what is red
  expect(steps([https({ http: 'no-redirect', certDaysLeft: 10 })]).map(s => `${s.level} ${s.what}`)).toEqual(['red redirect', 'yellow certificate'])
  const en = text(scan, results, 'en')
  expect(en).toContain('  5. Set security headers: Referrer-Policy and Strict-Transport-Security\n     2 more points are below, with the checks.\n')
  expect(en).not.toContain('6. ')
  expect(text(scan, results.slice(0, 4), 'de')).toContain('     Ein weiterer Punkt steht unten bei den Prüfungen.\n')
})

test('what is open or in order asks for nothing', () => {
  // http refused to answer: whether it redirects is not known
  expect(steps([https({ http: 'refused', certDaysLeft: 60 }), third([]), cookies([])])).toEqual([])
  expect(steps([{ check: 'policy', level: 'green', read: false, services: [{ name: 'Google Fonts', named: false }] }])).toEqual([])
  expect(text(scan, [headers()], 'de')).not.toContain('Was du tun kannst')
})

test('in HTML the steps are a list, names from the page escaped; a subpage has none', () => {
  const results = [third([host('<b>.example')])]
  const page = htmlReports([{ scan, results }], 'de')
  expect(page).toContain('<li class="red">Prüfen, ob die Seite das braucht: &lt;b&gt;.example (1 Server)</li></ol>')
  expect(htmlReports([{ scan, results, subpage: { of: 'https://www.firma.de/', additional: [] } }], 'de')).not.toContain('<div class="steps">')
  expect(text(scan, results, 'de', { subpage: { of: 'https://www.firma.de/', additional: [] } })).not.toContain('Was du tun kannst')
  // long lists of names are cut
  expect(text(scan, [third(['a', 'b', 'c', 'd', 'e'].map(h => host(`${h}.example`)))], 'de').replace(/\s+/g, ' ')).toContain('a.example, b.example, c.example und 2 weitere (5 Server)')
})
