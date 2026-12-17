/**
 * Local token-usage aggregation over session events.
 *
 * Input events are normalized records extracted by the host from dsh
 * session projections/persistence:
 * { sessionId, parentSessionId?, at (ISO), model?, provider?,
 *   usage?: { input, output, cacheRead, cacheWrite, reasoning },
 *   estimated?: boolean }
 * Records without usage count as missing, never as zero-cost fact.
 * Sub-agent sessions roll up to their root parent for session ranking,
 * while totals count every record once.
 */

export function emptyBucket() {
  return {
    calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0,
    reasoning: 0, missing: 0, estimatedCalls: 0,
    cost: 0, pricedCalls: 0, costCurrency: undefined, costSource: undefined,
  }
}

function addTo(bucket, record, priceFor) {
  bucket.calls += 1
  const u = record.usage
  if (!u) { bucket.missing += 1; return }
  if (record.estimated) bucket.estimatedCalls += 1
  bucket.input += finite(u.input)
  bucket.output += finite(u.output)
  bucket.cacheRead += finite(u.cacheRead)
  bucket.cacheWrite += finite(u.cacheWrite)
  bucket.reasoning += finite(u.reasoning)
  // Cost is an estimate from the resolved price; unpriced calls add
  // nothing and stay visible via pricedCalls < calls.
  const price = priceFor?.(record.model, record.provider)
  if (price) {
    const per = (tokens, rate) => (finite(tokens) / 1e6) * (Number.isFinite(rate) ? rate : 0)
    bucket.cost += price.fixedPerCall !== undefined
      ? price.fixedPerCall
      : per(u.input, price.input) + per(u.output, price.output)
        + per(u.cacheRead, price.cacheRead) + per(u.cacheWrite, price.cacheWrite)
    bucket.pricedCalls += 1
    bucket.costCurrency ??= price.currency ?? 'USD'
    bucket.costSource = bucket.costSource && bucket.costSource !== price.source
      ? 'mixed' : price.source
  }
}

const finite = (v) => (Number.isFinite(v) && v > 0 ? v : 0)

export function bucketTotals(bucket) {
  const total = bucket.input + bucket.output + bucket.cacheRead + bucket.cacheWrite
  const cacheBase = bucket.input + bucket.cacheRead
  return {
    ...bucket,
    total,
    cacheHitRate: cacheBase > 0 ? bucket.cacheRead / cacheBase : undefined,
  }
}

const pad2 = (n) => String(n).padStart(2, '0')
const dateKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`

/**
 * Aggregate records into { today, month, range, byDay, byModel,
 * byProvider, bySite, bySession }.
 * options: { now, rangeDays, siteByProvider } — range covers the last
 * rangeDays days including today (local time) and drives range/byModel/
 * byProvider/bySite/bySession; month is the current calendar month;
 * byDay is always the last 14 local days including today, zero-filled
 * and ascending, independent of rangeDays. Records timestamped more
 * than 5 minutes in the future are ignored everywhere.
 * siteByProvider maps providerId -> siteId; without a (non-empty)
 * mapping bySite is an empty array, unmapped providers fall to
 * 'unknown'. bySession rows carry lastAt/model of the root session's
 * most recent in-range record.
 */
export function aggregateUsage(records, options = {}) {
  const now = options.now ?? new Date()
  const rangeDays = options.rangeDays ?? 7
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const rangeStart = new Date(startOfToday.getTime() - (rangeDays - 1) * 86400000)
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1)
  const futureCutoff = now.getTime() + 5 * 60000

  const today = emptyBucket()
  const month = emptyBucket()
  const range = emptyBucket()
  const byModel = new Map()
  const byProvider = new Map()
  const bySite = new Map()
  const bySession = new Map()
  const sessionMeta = new Map()

  // Last 14 local days including today, zero-filled, ascending.
  const dayBuckets = []
  const dayByKey = new Map()
  for (let i = 13; i >= 0; i -= 1) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)
    const entry = { date: dateKey(day), bucket: emptyBucket() }
    dayBuckets.push(entry)
    dayByKey.set(entry.date, entry.bucket)
  }
  const byDayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13)

  // Resolve the provider -> site mapping, if one was supplied.
  // An absent or empty mapping means "no site view" (bySite: []).
  let siteOf = null
  const mapping = options.siteByProvider
  if (mapping instanceof Map && mapping.size > 0) {
    siteOf = (provider) => mapping.get(provider)
  } else if (mapping && typeof mapping === 'object' && Object.keys(mapping).length > 0) {
    siteOf = (provider) => (Object.prototype.hasOwnProperty.call(mapping, provider)
      ? mapping[provider]
      : undefined)
  }

  const priceFor = typeof options.priceFor === 'function' ? options.priceFor : undefined
  const parentOf = new Map()
  for (const r of records) {
    if (r.parentSessionId) parentOf.set(r.sessionId, r.parentSessionId)
  }
  const rootOf = (id) => {
    let cur = id
    const seen = new Set()
    while (parentOf.has(cur) && !seen.has(cur)) { seen.add(cur); cur = parentOf.get(cur) }
    return cur
  }
  const bucketFor = (map, key) => {
    if (!map.has(key)) map.set(key, emptyBucket())
    return map.get(key)
  }

  // A record may fall outside the range yet inside month/byDay (or the
  // reverse when rangeDays > 14), so each window is judged on its own
  // instead of pre-filtering by rangeStart.
  const earliest = Math.min(rangeStart.getTime(), monthStart.getTime(), byDayStart.getTime())

  for (const record of records) {
    const at = new Date(record.at)
    const atMs = at.getTime()
    if (Number.isNaN(atMs) || atMs > futureCutoff || atMs < earliest) continue

    if (at >= monthStart && at < nextMonthStart) addTo(month, record, priceFor)
    const dayBucket = dayByKey.get(dateKey(at))
    if (dayBucket) addTo(dayBucket, record, priceFor)

    if (at < rangeStart) continue
    addTo(range, record, priceFor)
    if (at >= startOfToday) addTo(today, record, priceFor)
    addTo(bucketFor(byModel, record.model ?? 'unknown'), record, priceFor)
    const providerKey = record.provider ?? 'unknown'
    addTo(bucketFor(byProvider, providerKey), record, priceFor)
    if (siteOf) addTo(bucketFor(bySite, siteOf(providerKey) ?? 'unknown'), record, priceFor)
    const root = rootOf(record.sessionId ?? 'unknown')
    addTo(bucketFor(bySession, root), record, priceFor)
    const meta = sessionMeta.get(root)
    if (!meta || atMs >= meta.atMs) {
      sessionMeta.set(root, {
        atMs,
        lastAt: at.toISOString(),
        model: record.model ?? 'unknown',
      })
    }
  }

  const sorted = (map, keyName) => [...map.entries()]
    .map(([key, bucket]) => ({ [keyName]: key, ...bucketTotals(bucket) }))
    .sort((a, b) => b.total - a.total)

  return {
    today: bucketTotals(today),
    month: bucketTotals(month),
    range: bucketTotals(range),
    rangeDays,
    byDay: dayBuckets.map(({ date, bucket }) => ({ date, ...bucketTotals(bucket) })),
    byModel: sorted(byModel, 'model'),
    byProvider: sorted(byProvider, 'provider'),
    bySite: siteOf ? sorted(bySite, 'siteId') : [],
    bySession: sorted(bySession, 'sessionId').slice(0, 20).map((row) => {
      const meta = sessionMeta.get(row.sessionId)
      return { ...row, lastAt: meta?.lastAt, model: meta?.model ?? 'unknown' }
    }),
    generatedAt: now.toISOString(),
  }
}

/**
 * Extract a normalized usage record from a raw session event, if any.
 * Real dsh shape (0.3.0-rc.2): { type:'assistant/message', seq,
 * time:<epoch ms>, data:{ turn, step, message, usage?: TokenUsage } }
 * with TokenUsage { inputTokens (uncached), outputTokens,
 * cacheReadTokens?, cacheWriteTokens? }. An assistant/message without
 * usage counts as a missing-usage call, never as zero.
 */
export function recordFromEvent(sessionId, event) {
  if (!event || typeof event !== 'object') return null
  const data = event.data ?? {}
  const usage = data.usage ?? event.usage ?? event.message?.usage
  if (!usage && event.type !== 'assistant/message') return null
  const at = event.time ?? event.at ?? event.timestamp ?? event.createdAt
  return {
    sessionId,
    parentSessionId: event.parentSessionId ?? event.parentSession,
    at: typeof at === 'number' ? new Date(at).toISOString() : at,
    model: data.model ?? event.model ?? data.message?.model ?? event.message?.model,
    provider: data.provider ?? event.provider,
    estimated: event.estimated === true || usage?.estimated === true,
    usage: usage ? {
      input: num(usage.inputTokens ?? usage.input ?? usage.promptTokens ?? usage.prompt_tokens),
      output: num(usage.outputTokens ?? usage.output ?? usage.completionTokens ?? usage.completion_tokens),
      cacheRead: num(usage.cacheReadTokens ?? usage.cacheRead ?? usage.cache_read ?? usage.cachedTokens ?? usage.prompt_cache_hit_tokens),
      cacheWrite: num(usage.cacheWriteTokens ?? usage.cacheWrite ?? usage.cache_write ?? usage.cacheCreationTokens),
      reasoning: num(usage.reasoningTokens ?? usage.reasoning),
    } : undefined,
  }
}

const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : undefined)
