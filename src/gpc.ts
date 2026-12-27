import { findings, key, type Finding, type Result } from './checks.ts'

/**
 * What Global Privacy Control changes on a page. gone: found on both visits without it, on neither with it · stays: found
 * on the first visit, and with GPC too · fresh: found on both visits with GPC, on neither without. results: those of the
 * first visit with GPC, to name what is fresh.
 */
export type GpcDiff = { gone: Finding[]; stays: Finding[]; fresh: Finding[]; results: Result[] }

/** the checks that tell of tracking: whether a header is missing has nothing to do with GPC */
const CHECKS: readonly Result['check'][] = ['third-party', 'cookies', 'leaks', 'fingerprinting']

/**
 * Compares two visits without GPC to two with it. Ads, tests and random names change from one visit to the next anyway,
 * so what only one visit of a pair shows proves nothing, and counts as neither gone nor new.
 */
export function gpcDiff(without: [Result[], Result[]], withGpc: [Result[], Result[]]): GpcDiff {
  // what could not be checked is no finding that a signal could take away
  const flagged = (results: Result[]) => results.filter(r => CHECKS.includes(r.check)).flatMap(findings).filter(f => f.level !== 'green' && f.key !== key.unresolved && f.key !== key.tcfOpen)
  const [first, again, gpc, gpcAgain] = [...without, ...withGpc].map(flagged) as [Finding[], Finding[], Finding[], Finding[]]
  const has = (list: Finding[]) => {
    const keys = new Set(list.map(f => f.key))
    return (f: Finding) => keys.has(f.key)
  }
  const [inFirst, inAgain, inGpc, inGpcAgain] = [has(first), has(again), has(gpc), has(gpcAgain)]
  return {
    gone: first.filter(f => inAgain(f) && !inGpc(f) && !inGpcAgain(f)),
    stays: first.filter(f => inGpc(f) || inGpcAgain(f)),
    fresh: gpc.filter(f => inGpcAgain(f) && !inFirst(f) && !inAgain(f)),
    results: withGpc[0],
  }
}
