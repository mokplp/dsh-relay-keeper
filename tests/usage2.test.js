import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aggregateUsage } from '../lib/usage.js'

// All timestamps are built in local time so the tests hold in any TZ.
// now = 2026-12-17 12:00 local; default range (7d) starts 2026-12-11,
// byDay covers 2026-12-04 .. 2026-12-17, month starts 2026-12-01.
const NOW = new Date(2026, 11, 17, 12, 0, 0)
const local = (y, mo, d, h = 12, min = 0, sec = 0) =>
  new Date(y, mo - 1, d, h, min, sec).toISOString()
const rec = (at, usage, extra = {}) => ({ sessionId: 's1', at, usage, ...extra })

test('month: calendar-month caliber, independent of rangeStart', () => {
  const agg = aggregateUsage([
    rec(local(2026, 11, 30), { input: 1000 }), // previous month: nowhere
    rec(local(2026, 12, 1), { input: 100 }), // month only (before range & byDay)
    rec(local(2026, 12, 10), { input: 10, output: 5 }), // month + byDay, before range
    rec(local(2026, 12, 17, 9), { input: 1, output: 2 }), // everywhere
  ], { now: NOW })
  assert.equal(agg.month.calls, 3)
  assert.equal(agg.month.input, 111)
  assert.equal(agg.month.output, 7)
  assert.equal(agg.month.total, 118)
  // Range/today keep the old caliber.
  assert.equal(agg.range.calls, 1)
  assert.equal(agg.today.calls, 1)
  assert.equal(agg.byDay.find((d) => d.date === '2026-12-10').total, 15)
  assert.equal(agg.byDay[0].date, '2026-12-04') // Dec 1 is outside byDay
})

test('month: cross-year boundary (early January)', () => {
  const now = new Date(2027, 0, 5, 12, 0, 0) // 2027-01-05 local
  const agg = aggregateUsage([
    rec(local(2026, 12, 20), { input: 999 }), // before byDay (starts Dec 23)
    rec(local(2026, 12, 31), { input: 50 }), // byDay + range, previous month
    rec(local(2027, 1, 1), { input: 5 }), // this month
  ], { now })
  assert.equal(agg.month.calls, 1)
  assert.equal(agg.month.input, 5)
  assert.equal(agg.range.calls, 2) // 7d range starts Dec 30
  assert.equal(agg.byDay.length, 14)
  assert.equal(agg.byDay[0].date, '2026-12-23')
  assert.equal(agg.byDay[13].date, '2027-01-05')
  assert.equal(agg.byDay.find((d) => d.date === '2026-12-31').total, 50)
})

test('byDay: 14 zero-filled ascending days with stacked bucket fields', () => {
  const records = [
    rec(local(2026, 12, 3), { input: 999 }), // 15th day back: outside byDay
    rec(local(2026, 12, 5), {
      input: 10, output: 20, cacheRead: 30, cacheWrite: 40, reasoning: 5,
    }, { estimated: true }),
    { sessionId: 's2', at: local(2026, 12, 5, 13) }, // missing usage
    rec(local(2026, 12, 17, 9), { input: 1 }),
  ]
  const agg = aggregateUsage(records, { now: NOW, rangeDays: 1 })
  assert.equal(agg.byDay.length, 14)
  assert.deepEqual(agg.byDay.map((d) => d.date), [
    '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08',
    '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13',
    '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17',
  ])
  // Zero-filled day carries the full bucket shape.
  const zero = agg.byDay[0]
  assert.deepEqual(
    [zero.calls, zero.input, zero.output, zero.cacheRead, zero.cacheWrite,
      zero.reasoning, zero.missing, zero.estimatedCalls, zero.total],
    [0, 0, 0, 0, 0, 0, 0, 0, 0])
  assert.equal(zero.cacheHitRate, undefined)
  // Stacked fields on a populated day.
  const day5 = agg.byDay[1]
  assert.equal(day5.calls, 2)
  assert.equal(day5.input, 10)
  assert.equal(day5.output, 20)
  assert.equal(day5.cacheRead, 30)
  assert.equal(day5.cacheWrite, 40)
  assert.equal(day5.reasoning, 5)
  assert.equal(day5.missing, 1)
  assert.equal(day5.estimatedCalls, 1)
  assert.equal(day5.total, 100)
  assert.equal(day5.cacheHitRate, 0.75)
  // rangeDays does not shrink byDay: Dec 5 counts there, not in range.
  assert.equal(agg.range.calls, 1)
  assert.equal(agg.rangeDays, 1)
  // Nor does a wide range change byDay's fixed 14-day window.
  const wide = aggregateUsage(records, { now: NOW, rangeDays: 30 })
  assert.equal(wide.byDay.length, 14)
  assert.equal(wide.byDay[1].total, 100)
  assert.equal(wide.range.calls, 4)
})

test('byProvider / bySite: range caliber, mapping, unknown fallback', () => {
  const records = [
    rec(local(2026, 12, 1), { input: 9999 }, { provider: 'p-old' }), // before range
    rec(local(2026, 12, 16), { input: 100 }, { provider: 'p-a' }),
    rec(local(2026, 12, 17, 9), { input: 50, output: 50 }, { provider: 'p-a' }),
    rec(local(2026, 12, 17, 10), { input: 30 }, { provider: 'p-b' }),
    rec(local(2026, 12, 17, 11), { input: 10 }), // no provider
  ]
  const agg = aggregateUsage(records, { now: NOW })
  assert.deepEqual(agg.byProvider.map((r) => [r.provider, r.total, r.calls]), [
    ['p-a', 200, 2],
    ['p-b', 30, 1],
    ['unknown', 10, 1],
  ])
  // No mapping -> no site view.
  assert.deepEqual(agg.bySite, [])
  assert.deepEqual(aggregateUsage(records, { now: NOW, siteByProvider: {} }).bySite, [])

  // Two providers merging into one site; unmapped provider -> unknown.
  const merged = aggregateUsage(records, {
    now: NOW, siteByProvider: { 'p-a': 'site-1', 'p-b': 'site-1' },
  })
  assert.deepEqual(merged.bySite.map((r) => [r.siteId, r.total, r.calls]), [
    ['site-1', 230, 3],
    ['unknown', 10, 1],
  ])

  // Partial mapping: unmapped provider and missing provider share unknown.
  const partial = aggregateUsage(records, {
    now: NOW, siteByProvider: { 'p-a': 'site-2' },
  })
  assert.deepEqual(partial.bySite.map((r) => [r.siteId, r.total, r.calls]), [
    ['site-2', 200, 2],
    ['unknown', 40, 2],
  ])

  // A provider colliding with Object.prototype must not resolve through it.
  const tricky = aggregateUsage(
    [rec(local(2026, 12, 17, 9), { input: 3 }, { provider: 'constructor' })],
    { now: NOW, siteByProvider: { 'p-a': 'site-1' } })
  assert.equal(tricky.byProvider[0].provider, 'constructor')
  assert.equal(tricky.bySite[0].siteId, 'unknown')
})

test('bySession: lastAt/model from the root session\u2019s latest in-range record', () => {
  const agg = aggregateUsage([
    rec(local(2026, 12, 17, 10), { input: 10 }, { model: 'm-old' }),
    // Child session rolls up to s1 and holds the latest record.
    {
      sessionId: 's2', parentSessionId: 's1', at: local(2026, 12, 17, 11, 30),
      model: 'm-new', usage: { input: 20 },
    },
    // Earlier record arriving later in the array must not win.
    rec(local(2026, 12, 16), { input: 5 }, { model: 'm-older' }),
    // Future record for s1 is ignored, including for lastAt/model.
    rec(local(2026, 12, 17, 13), { input: 999 }, { model: 'm-future' }),
    // Latest record without a model reports unknown.
    { sessionId: 's3', at: local(2026, 12, 17, 9), usage: { input: 1 } },
    // Session with only out-of-range records stays out of bySession.
    { sessionId: 's4', at: local(2026, 12, 1), model: 'm-x', usage: { input: 7 } },
    // Same-timestamp tie: the later record in input order wins.
    { sessionId: 's5', at: local(2026, 12, 17, 8), model: 'm-first', usage: { input: 1 } },
    { sessionId: 's5', at: local(2026, 12, 17, 8), model: 'm-second', usage: { input: 1 } },
  ], { now: NOW })
  const s1 = agg.bySession.find((r) => r.sessionId === 's1')
  assert.equal(s1.calls, 3)
  assert.equal(s1.total, 35)
  assert.equal(s1.lastAt, local(2026, 12, 17, 11, 30))
  assert.equal(s1.model, 'm-new')
  const s3 = agg.bySession.find((r) => r.sessionId === 's3')
  assert.equal(s3.lastAt, local(2026, 12, 17, 9))
  assert.equal(s3.model, 'unknown')
  assert.equal(agg.bySession.find((r) => r.sessionId === 's5').model, 'm-second')
  assert.equal(agg.bySession.some((r) => r.sessionId === 's4'), false)
})

test('future records (> now + 5min) are ignored everywhere', () => {
  const agg = aggregateUsage([
    rec(local(2026, 12, 17, 11, 59), { input: 1 }),
    rec(local(2026, 12, 17, 12, 4), { input: 2 }), // within tolerance
    rec(local(2026, 12, 17, 12, 5), { input: 4 }), // exactly +5min: counted
    rec(local(2026, 12, 17, 12, 5, 1), { input: 1000 }), // beyond: ignored
    rec(local(2026, 12, 18), { input: 2000 }),
    rec(local(2026, 12, 25), { input: 4000 }),
  ], { now: NOW, siteByProvider: { unknown: 'site-1' } })
  for (const bucket of [agg.today, agg.month, agg.range]) {
    assert.equal(bucket.calls, 3)
    assert.equal(bucket.input, 7)
  }
  const today = agg.byDay[13]
  assert.equal(today.date, '2026-12-17')
  assert.equal(today.calls, 3)
  assert.equal(today.input, 7)
  assert.equal(agg.byProvider[0].calls, 3)
  assert.equal(agg.bySite[0].calls, 3)
  assert.equal(agg.bySession[0].calls, 3)
  assert.equal(agg.bySession[0].lastAt, local(2026, 12, 17, 12, 5))
})

test('old caliber regression: today/range/byModel/bySession unchanged', () => {
  const agg = aggregateUsage([
    { sessionId: 's1', at: local(2026, 12, 17, 9), model: 'gpt-x', usage: { input: 100, output: 50, cacheRead: 900 } },
    { sessionId: 's2', parentSessionId: 's1', at: local(2026, 12, 17, 10), model: 'gpt-x', usage: { input: 10, output: 5 } },
    { sessionId: 's3', at: local(2026, 12, 17, 11), model: 'gpt-y' }, // missing
    { sessionId: 's4', at: local(2026, 11, 17), model: 'gpt-x', usage: { input: 999 } }, // 30d ago
    { sessionId: 's5', at: local(2026, 12, 15), model: 'gpt-x', usage: { input: 1 } }, // range edge
    { sessionId: 's6', at: local(2026, 12, 14), model: 'gpt-x', usage: { input: 777 } }, // out of 3d range
    { sessionId: 's7', at: 'not-a-date', model: 'gpt-x', usage: { input: 555 } }, // invalid
  ], { now: NOW, rangeDays: 3 })
  assert.equal(agg.rangeDays, 3)
  assert.equal(agg.generatedAt, NOW.toISOString())
  assert.equal(agg.today.calls, 3)
  assert.equal(agg.today.missing, 1)
  assert.equal(agg.today.cacheRead, 900)
  assert.equal(agg.today.total, 1065)
  assert.equal(agg.today.cacheHitRate, 900 / 1010)
  assert.equal(agg.range.calls, 4)
  assert.equal(agg.range.input, 111)
  assert.equal(agg.range.total, 1066)
  assert.equal(agg.byModel[0].model, 'gpt-x')
  assert.equal(agg.byModel[0].calls, 3)
  assert.equal(agg.byModel[0].total, 1066)
  assert.equal(agg.byModel[1].model, 'gpt-y')
  assert.equal(agg.byModel[1].missing, 1)
  assert.equal(agg.bySession[0].sessionId, 's1')
  assert.equal(agg.bySession[0].calls, 2)
  assert.deepEqual(agg.bySession.map((r) => r.sessionId).sort(), ['s1', 's3', 's5'])

  // Defaults stay: rangeDays 7.
  assert.equal(aggregateUsage([], { now: NOW }).rangeDays, 7)
})

test('old caliber regression: parent chain resolves through old records; top-20 slice', () => {
  const chain = aggregateUsage([
    { sessionId: 'root', at: local(2026, 11, 1), model: 'm', usage: { input: 1 } },
    { sessionId: 'child', parentSessionId: 'root', at: local(2026, 11, 2), model: 'm', usage: { input: 1 } },
    { sessionId: 'grand', parentSessionId: 'child', at: local(2026, 12, 17, 9), model: 'm', usage: { input: 42 } },
  ], { now: NOW })
  assert.equal(chain.bySession.length, 1)
  assert.equal(chain.bySession[0].sessionId, 'root')
  assert.equal(chain.bySession[0].calls, 1)
  assert.equal(chain.bySession[0].total, 42)

  const many = Array.from({ length: 25 }, (_, i) => ({
    sessionId: `sess-${i}`, at: local(2026, 12, 17, 9), model: 'm', usage: { input: i + 1 },
  }))
  const agg = aggregateUsage(many, { now: NOW })
  assert.equal(agg.bySession.length, 20)
  assert.equal(agg.bySession[0].sessionId, 'sess-24')
  assert.equal(agg.bySession[19].total, 6)
})

test('empty input: zero buckets, 14 zero days, empty rankings', () => {
  const agg = aggregateUsage([], { now: NOW, siteByProvider: { 'p-a': 'site-1' } })
  for (const bucket of [agg.today, agg.month, agg.range]) {
    assert.equal(bucket.calls, 0)
    assert.equal(bucket.total, 0)
    assert.equal(bucket.cacheHitRate, undefined)
  }
  assert.equal(agg.byDay.length, 14)
  assert.ok(agg.byDay.every((d) => d.calls === 0 && d.total === 0))
  assert.deepEqual(agg.byModel, [])
  assert.deepEqual(agg.byProvider, [])
  assert.deepEqual(agg.bySite, [])
  assert.deepEqual(agg.bySession, [])
})
