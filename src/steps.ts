import {
  accessLevel, bannerLevel, certLevel, consentModeGranted, cookieLevel, disclosureLevel, EMBEDDED, formLevel, hostLevel, httpLevel, isTracker, legalLevel, resourceLevel, SEVERITY, tcfGranted, worst,
  type LegalKind, type Level, type Result, type ThirdParty,
} from './checks.ts'

/** the categories of services.json whose embeds can wait for a click: a frame's, and a chat's widget */
export const EMBEDS = [...EMBEDDED, 'chat']

/** what goes away with a step: servers of other sites, and cookies and storage entries of trackers, as counted in this visit */
export type Saved = { servers: number; cookies: number; storage: number }

/**
 * One thing to do about the findings, for "What you can do" at the top of the report. It says what changes
 * technically, never what the law asks for; the words are in lang/.
 */
export type Step = { level: Level } & (
  | { what: 'https' | 'certificate' | 'redirect' | 'consent-signal' | 'email' | 'banner' | 'noindex' | 'access' | 'mobile' }
  | { what: 'forms' | 'insecure' | 'cookies' | 'versions' | 'accessibility'; count: number }
  | { what: 'link' | 'reach'; pages: LegalKind[] }
  | { what: 'trackers' | 'self-host' | 'embeds' | 'captcha' | 'review'; names: string[]; saved: Saved }
  | { what: 'headers' | 'policy' | 'foreign-cookies'; names: string[] }
)

const unique = (names: string[]) => [...new Set(names)]

/** What to do about the findings, red ones first, and among those of one light what matters most to a visitor. */
export function steps(results: Result[]): Step[] {
  const get = <C extends Result['check']>(check: C) => results.find((r): r is Extract<Result, { check: C }> => r.check === check)
  const all: Step[] = []
  const add = (step: Step | false | undefined) => void (step && step.level !== 'green' && all.push(step))

  const https = get('https')
  const cookies = get('cookies')
  const third = get('third-party')
  // the site's own servers and the platform it runs on stay
  const foreign = third?.hosts.filter(h => !h.own) ?? []
  const byCategory = (what: 'self-host' | 'embeds' | 'captcha', categories: string[]) => servers(what, foreign.filter(h => categories.includes(h.service?.category ?? '')))
  const servers = (what: 'self-host' | 'embeds' | 'captcha' | 'review', hosts: ThirdParty[]) =>
    add(hosts.length > 0 && { what, level: worst(hosts.map(hostLevel)), names: unique(hosts.map(h => h.service?.name ?? h.host)), saved: { servers: hosts.length, cookies: 0, storage: 0 } })

  add(https && !https.https && { what: 'https', level: 'red' })
  add(https?.certDaysLeft !== undefined && { what: 'certificate', level: certLevel(https.certDaysLeft) })
  const open = get('forms')?.forms.filter(f => formLevel(f) === 'red') ?? []
  add(open.length > 0 && { what: 'forms', level: 'red', count: open.length })

  // a page may tell the ad servers that everyone agreed: then waiting for consent changes nothing
  add((consentModeGranted(third?.consentMode) || tcfGranted(third?.tcf)) && { what: 'consent-signal', level: 'red' })

  // a tag manager starts the trackers, so both wait together
  const waits = foreign.filter(h => isTracker(h.service) || h.service?.category === 'tag-manager')
  const set = cookies?.cookies.filter(c => !c.own && isTracker(c.service)) ?? []
  const stored = cookies?.storage.filter(s => isTracker(s.service)) ?? []
  const trackers = unique([...waits, ...set, ...stored].map(f => f.service?.name ?? ''))
  add(trackers.length > 0 && { what: 'trackers', level: waits.length || set.length ? 'red' : 'yellow', names: trackers, saved: { servers: waits.length, cookies: set.length, storage: stored.length } })

  add(get('leaks')?.findings.some(l => l.what === 'email') && { what: 'email', level: 'red' })
  const legal = get('legal')?.pages.filter(p => legalLevel(p) === 'red') ?? []
  const [unlinked, broken] = [legal.filter(p => !p.link), legal.filter(p => p.link)].map(l => l.map(p => p.kind)) as [LegalKind[], LegalKind[]]
  add(unlinked.length > 0 && { what: 'link', level: 'red', pages: unlinked })
  add(broken.length > 0 && { what: 'reach', level: 'red', pages: broken })

  byCategory('self-host', ['fonts', 'cdn'])
  byCategory('embeds', EMBEDS)
  // where http refuses to answer, whether it redirects is open: nothing to do about that
  add(https?.https && https.http && https.http !== 'refused' && { what: 'redirect', level: httpLevel(https.http) })
  const insecure = get('resources')?.findings.filter(f => f.problem === 'insecure') ?? []
  add(insecure.length > 0 && { what: 'insecure', level: worst(insecure.map(resourceLevel)), count: insecure.length })
  // whatever is left: servers spurlos does not know, and services that may be needed. The cookie banner is.
  const handled = new Set(['fonts', 'cdn', ...EMBEDS, 'captcha', 'consent'])
  servers('review', foreign.filter(h => !waits.includes(h) && !handled.has(h.service?.category ?? '')))
  const others = cookies?.cookies.filter(c => cookieLevel(c) === 'red' && !set.includes(c)).map(c => c.name) ?? []
  add(others.length > 0 && { what: 'foreign-cookies', level: 'red', names: unique(others) })

  byCategory('captcha', ['captcha'])
  add(third?.banner && { what: 'banner', level: bannerLevel(third.banner) })
  const policy = get('policy')
  const unnamed = policy?.read ? policy.services.filter(s => !s.named).map(s => s.name) : []
  add(unnamed.length > 0 && { what: 'policy', level: 'yellow', names: unnamed })
  add(get('access')?.findings.some(a => a.api !== 'service-worker' && accessLevel(a) !== 'green') && { what: 'access', level: 'yellow' })
  const unsafe = cookies?.cookies.filter(c => c.missing.length && cookieLevel(c) !== 'red').length ?? 0
  add(unsafe > 0 && { what: 'cookies', level: 'yellow', count: unsafe })
  const headers = [...(get('headers')?.missing ?? []), ...(https?.https && !https.hsts ? ['Strict-Transport-Security'] : [])]
  add(headers.length > 0 && { what: 'headers', level: 'yellow', names: headers })
  add((get('indexing')?.noindex.length ?? 0) > 0 && { what: 'noindex', level: 'yellow' })
  add((get('mobile')?.problems.length ?? 0) > 0 && { what: 'mobile', level: 'yellow' })
  const basics = get('accessibility')?.problems.length ?? 0
  add(basics > 0 && { what: 'accessibility', level: 'yellow', count: basics })
  const versions = get('disclosure')?.findings.filter(d => d.version && disclosureLevel(d) !== 'green').length ?? 0
  add(versions > 0 && { what: 'versions', level: 'yellow', count: versions })

  return SEVERITY.flatMap(level => all.filter(s => s.level === level))
}
