/**
 * Single source of truth for quota/balance status. Host computes it;
 * capsule, popover, dashboard and diagnostics all render this result —
 * no UI surface re-derives its own verdict.
 *
 * Semantics (plan + review):
 * - Percentages only for quota windows with a known limit and unit.
 * - Remaining >35% green, 10–35% yellow, <10% red, 0 exhausted.
 *   Boundary: exactly 35% is yellow, exactly 10% is yellow.
 * - Pure balance (no window): absolute lines per currency, adjustable.
 *   Defaults CNY <1 red / 1–5 yellow; USD <0.2 red / 0.2–1 yellow.
 * - Unknown stays unknown — never rendered as 0 or as "plenty".
 * - Stale data keeps its last verdict but is flagged stale with age.
 */

export const DEFAULT_THRESHOLDS = {
  yellowBelowPct: 35,
  redBelowPct: 10,
  balanceLines: {
    CNY: { redBelow: 1, yellowBelow: 5 },
    USD: { redBelow: 0.2, yellowBelow: 1 },
  },
}

/** Merge user thresholds over defaults, ignoring invalid values. */
export function resolveThresholds(user = {}) {
  const num = (v, fallback) => (Number.isFinite(v) && v >= 0 ? v : fallback)
  const lines = {}
  for (const [currency, def] of Object.entries(DEFAULT_THRESHOLDS.balanceLines)) {
    const u = user.balanceLines?.[currency] ?? {}
    lines[currency] = {
      redBelow: num(u.redBelow, def.redBelow),
      yellowBelow: num(u.yellowBelow, def.yellowBelow),
    }
  }
  return {
    yellowBelowPct: num(user.yellowBelowPct, DEFAULT_THRESHOLDS.yellowBelowPct),
    redBelowPct: num(user.redBelowPct, DEFAULT_THRESHOLDS.redBelowPct),
    balanceLines: lines,
  }
}

/**
 * Verdict for one quota window.
 * window: { label, remaining, limit, unit, resetsAt? } — remaining/limit
 * in the same unit. Returns { level, remainingPct? } where level is
 * 'ok' | 'low' | 'critical' | 'exhausted' | 'unknown'.
 */
export function windowVerdict(window, thresholds = DEFAULT_THRESHOLDS) {
  if (!window || !Number.isFinite(window.remaining) || !Number.isFinite(window.limit) || window.limit <= 0) {
    return { level: 'unknown' }
  }
  const remainingPct = Math.max(0, Math.min(100, (window.remaining / window.limit) * 100))
  let level
  if (window.remaining <= 0) level = 'exhausted'
  else if (remainingPct < thresholds.redBelowPct) level = 'critical'
  else if (remainingPct <= thresholds.yellowBelowPct) level = 'low'
  else level = 'ok'
  return { level, remainingPct }
}

/** Verdict for a pure balance amount in a currency. */
export function balanceVerdict(balance, thresholds = DEFAULT_THRESHOLDS) {
  if (!balance || !Number.isFinite(balance.amount)) return { level: 'unknown' }
  const lines = thresholds.balanceLines?.[balance.currency]
  if (!lines) return { level: balance.amount <= 0 ? 'exhausted' : 'unknown' }
  if (balance.amount <= 0) return { level: 'exhausted' }
  if (balance.amount < lines.redBelow) return { level: 'critical' }
  if (balance.amount < lines.yellowBelow) return { level: 'low' }
  return { level: 'ok' }
}

const RANK = { exhausted: 4, critical: 3, low: 2, ok: 1, unknown: 0 }

/**
 * Whole-site status from a normalized snapshot:
 * { windows?: [...], balance?: {amount, currency}, checkin?: {state},
 *   fetchedAt?, stale? }
 * Windows win over balance when both exist (window is the binding
 * constraint); balance is still reported for display.
 */
export function computeStatus(snapshot, thresholds = DEFAULT_THRESHOLDS) {
  const windows = (snapshot?.windows ?? []).map((w) => ({ ...w, ...windowVerdict(w, thresholds) }))
  const known = windows.filter((w) => w.level !== 'unknown')
  const balance = snapshot?.balance
    ? { ...snapshot.balance, ...balanceVerdict(snapshot.balance, thresholds) }
    : undefined

  let level = 'unknown'
  let tightest
  if (known.length) {
    tightest = [...known].sort((a, b) =>
      RANK[b.level] - RANK[a.level] || (a.remainingPct ?? 100) - (b.remainingPct ?? 100))[0]
    level = tightest.level
  } else if (balance) {
    level = balance.level
  }

  return {
    level,
    windows,
    balance,
    tightestLabel: tightest?.label,
    tightestPct: tightest?.remainingPct,
    checkin: snapshot?.checkin,
    fetchedAt: snapshot?.fetchedAt,
    stale: snapshot?.stale === true,
  }
}

/** Display word per level (zh). */
export const LEVEL_WORD = {
  ok: '额度充足',
  low: '额度偏低',
  critical: '额度告急',
  exhausted: '已用完',
  unknown: '额度未知',
}
