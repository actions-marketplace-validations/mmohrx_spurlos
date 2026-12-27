import { describe, expect, test } from 'vitest'
import type { Result } from '../src/checks.ts'
import { gpcDiff } from '../src/gpc.ts'
import { MESSAGES } from '../src/lang/index.ts'
import { htmlReports, jsonReports, text } from '../src/report.ts'
import { scan } from '../src/scan.ts'
import { offline, redirects, SITE } from './site.ts'
import { runChecks } from '../src/checks.ts'

const cookies = (...names: string[]): Result[] => [
  { check: 'cookies', level: 'red', storage: [], cookies: names.map(name => ({ name, domain: 'firma.de', thirdParty: false, days: 30, category: 'tracking', missing: [] })) } as unknown as Result,
  // nothing to do with tracking, whatever happens to it
  { check: 'headers', level: 'yellow', missing: [names.join()], checked: 1, weak: [] },
]
const names = (list: { key: string }[]) => list.map(f => f.key.split(' ')[1])

describe('gpcDiff', () => {
  test('counts only what both visits of a pair agree on', () => {
    const d = gpcDiff([cookies('fbp', 'ga', 'ad1', 'flaky'), cookies('fbp', 'ga', 'ad2', 'flaky')], [cookies('ga', 'opt', 'ad3'), cookies('ga', 'opt', 'ad4', 'flaky')])
    expect(names(d.gone)).toEqual(['fbp'])
    expect(names(d.stays)).toEqual(['ga', 'flaky'])
    expect(names(d.fresh)).toEqual(['opt'])
  })

  test('what could not be checked is no finding that goes away', () => {
    const open = [{ check: 'third-party', level: 'yellow', hosts: [], consent: [], selfHosted: [], unresolved: ['a.firma.de'], tcf: { purposes: [], unanswered: true } }] as Result[]
    expect(gpcDiff([open, open], [cookies(), cookies()])).toMatchObject({ gone: [], stays: [], fresh: [] })
  })
})

test('a site that honours GPC is told in every format, with what goes away', async () => {
  const [a, b, c, d] = await Promise.all([false, false, true, true].map(gpc => scan(`${SITE}/gpc.html`, { setup: offline, fetch: redirects, gpc })))
  const results = runChecks(a!)
  const gpc = gpcDiff([results, runChecks(b!)], [runChecks(c!), runChecks(d!)])
  expect(gpc.gone.map(f => f.key)).toEqual(['third-party google-analytics.com'])
  const report = { scan: a!, results, gpc }
  expect(text(a!, results, 'de', { gpc })).toContain('Mit Global Privacy Control: 1 Befund zum Tracking weniger, 0 bleiben, 0 neu.\nfällt mit GPC weg: www.google-analytics.com')
  expect(htmlReports([report], 'en')).toContain('goes away with GPC: www.google-analytics.com')
  expect(JSON.parse(jsonReports([report], 'en')).gpc).toEqual({ gone: gpc.gone, stays: [], new: [] })
}, 60_000)

test('no difference is said as such, with and without findings', () => {
  expect(MESSAGES.de.gpcDiff(0, 3, 0)).toContain('kein Unterschied, alle 3 Befunde')
  expect(MESSAGES.en.gpcDiff(0, 1, 0)).toContain('no difference, the one finding on tracking stays')
  expect(MESSAGES.en.gpcDiff(0, 0, 0)).toContain('there are no findings')
})
