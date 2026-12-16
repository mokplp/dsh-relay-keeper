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
  }
}

function addTo(bucket, record) {
  bucket.calls += 1
  const u = record.usage
  if (!u) { bucket.missing += 1; return }
  if (record.estimated) bucket.estimatedCalls += 1
  bucket.input += finite(u.input)
  bucket.output += finite(u.output)
  bucket.cacheRead += finite(u.cacheRead)
  bucket.cacheWrite += finite(u.cacheWrite)
  bucket.reasoning += finite(u.reasoning)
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

/**
 * Aggregate records into { today, range, byModel, bySession }.
 * options: { now, rangeDays } — range covers the last rangeDays days
 * including today (local time).
 */
export function aggregateUsage(records, options = {}) {
  const now = options.now ?? new Date()
  const rangeDays = options.rangeDays ?? 7
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const rangeStart = new Date(startOfToday.getTime() - (rangeDays - 1) * 86400000)

  const today = emptyBucket()
  const range = emptyBucket()
  const byModel = new Map()
  const bySession = new Map()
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

  for (const record of records) {
    const at = new Date(record.at)
    if (Number.isNaN(at.getTime()) || at < rangeStart) continue
    addTo(range, record)
    if (at >= startOfToday) addTo(today, record)
    const modelKey = record.model ?? 'unknown'
    if (!byModel.has(modelKey)) byModel.set(modelKey, emptyBucket())
    addTo(byModel.get(modelKey), record)
    const root = rootOf(record.sessionId ?? 'unknown')
    if (!bySession.has(root)) bySession.set(root, emptyBucket())
    addTo(bySession.get(root), record)
  }

  const sorted = (map, keyName) => [...map.entries()]
    .map(([key, bucket]) => ({ [keyName]: key, ...bucketTotals(bucket) }))
    .sort((a, b) => b.total - a.total)

  return {
    today: bucketTotals(today),
    range: bucketTotals(range),
    rangeDays,
    byModel: sorted(byModel, 'model'),
    bySession: sorted(bySession, 'sessionId').slice(0, 20),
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
