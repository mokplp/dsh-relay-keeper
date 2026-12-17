/**
 * Panel adapters: turn panel responses into the unified snapshot
 * { balance?, windows[], models?, checkin?, announcement? } and report
 * per-capability state. Parsers are pure; fetching goes through
 * safeFetch with credentials bound to the confirmed origin.
 *
 * Capability states: 'supported' | 'no-permission' | 'unsupported' |
 * 'unknown' | 'unverified'. Empty data is never rendered as 0: parsers
 * omit fields they cannot substantiate.
 */

import { safeFetch, redactError, retryAfterMs } from './ssrf.js'

export const CAPABILITIES = ['identify', 'balance', 'quotaWindows', 'models', 'prices', 'checkinStatus', 'announcement']

export function emptyCapabilities(panel) {
  const caps = {}
  for (const cap of CAPABILITIES) caps[cap] = 'unknown'
  caps.identify = panel ? 'supported' : 'unknown'
  return caps
}

const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : undefined)

/**
 * Normalize a panel's quota_display_type into a balance currency.
 * New API reports USD/CNY when amounts are money; TOKENS/CUSTOM and
 * anything unknown stay 'credits' so no currency is invented.
 */
export function normalizeCurrency(displayType) {
  const t = typeof displayType === 'string' ? displayType.trim().toUpperCase() : ''
  return t === 'USD' || t === 'CNY' ? t : 'credits'
}

/**
 * One API family token quota: GET /api/usage/token/ (Bearer sk- key).
 * Response data carries quota units; convert with quota_per_unit.
 * `currency` is the site's quota_display_type from identification.
 */
export function parseOneApiTokenUsage(json, quotaPerUnit = 500000, currency) {
  const cur = normalizeCurrency(currency)
  const data = json?.data
  if (!data || typeof data !== 'object') return null
  const granted = num(data.total_granted)
  const used = num(data.total_used)
  const available = num(data.total_available)
  if (granted === undefined && available === undefined) return null
  const unit = quotaPerUnit > 0 ? quotaPerUnit : 500000
  const windows = []
  if (!data.unlimited_quota && granted !== undefined && available !== undefined) {
    windows.push({
      label: '令牌额度',
      remaining: available / unit,
      limit: granted / unit,
      unit: cur,
      used: used !== undefined ? used / unit : undefined,
      resetsAt: num(data.expires_at) > 0 ? new Date(num(data.expires_at) * 1000).toISOString() : undefined,
    })
  }
  const userAvailable = num(data.user_quota?.total_available)
  return {
    windows,
    balance: userAvailable !== undefined
      ? { amount: userAvailable / unit, currency: cur }
      : available !== undefined ? { amount: available / unit, currency: cur } : undefined,
    unlimited: data.unlimited_quota === true,
  }
}

/** One API family account: GET /api/user/self (access token + user id). */
export function parseOneApiUserSelf(json, quotaPerUnit = 500000, currency) {
  const data = json?.data
  if (!data || typeof data !== 'object') return null
  const quota = num(data.quota)
  const usedQuota = num(data.used_quota)
  if (quota === undefined) return null
  const unit = quotaPerUnit > 0 ? quotaPerUnit : 500000
  return {
    balance: { amount: quota / unit, currency: normalizeCurrency(currency) },
    usedTotal: usedQuota !== undefined ? usedQuota / unit : undefined,
    username: typeof data.username === 'string' ? data.username : undefined,
    checkin: parseCheckinFields(data),
  }
}

function parseCheckinFields(data) {
  // New API check-in fields vary by fork; only claim what is present.
  if (typeof data.checked_in_today === 'boolean') {
    return { state: data.checked_in_today ? 'done' : 'pending' }
  }
  if (typeof data.checkin_today === 'boolean') {
    return { state: data.checkin_today ? 'done' : 'pending' }
  }
  return undefined
}

/** One API family pricing: GET /api/pricing (public on most panels). */
export function parseOneApiPricing(json) {
  const rows = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : null
  if (!rows) return null
  const models = []
  for (const row of rows) {
    const name = row?.model_name ?? row?.modelName ?? row?.id
    if (typeof name !== 'string' || !name) continue
    models.push({
      name,
      inputRatio: num(row.model_ratio),
      completionRatio: num(row.completion_ratio),
      cacheRatio: num(row.cache_ratio),
      fixedPrice: num(row.model_price),
      quotaType: num(row.quota_type),
    })
  }
  return models.length ? models : null
}

/**
 * Sub2API key usage: GET /v1/usage (Bearer sk- key). Field names are
 * parsed defensively across known shapes; anything unrecognized is
 * omitted rather than guessed. Exact shape pending real-site read-only
 * verification (capability stays 'unverified' until then).
 */
export function parseSub2Usage(json) {
  const data = json?.data && typeof json.data === 'object' ? json.data : json
  if (!data || typeof data !== 'object') return null
  const windows = []
  const pushWindow = (label, node) => {
    if (!node || typeof node !== 'object') return
    const limit = num(node.limit ?? node.total ?? node.quota ?? node.max)
    const used = num(node.used ?? node.usage ?? node.consumed)
    let remaining = num(node.remaining ?? node.left ?? node.available)
    if (remaining === undefined && limit !== undefined && used !== undefined) remaining = limit - used
    if (limit === undefined || remaining === undefined) return
    windows.push({
      label,
      remaining,
      limit,
      unit: typeof node.unit === 'string' ? node.unit : 'USD',
      used,
      resetsAt: typeof node.resets_at === 'string' ? node.resets_at
        : typeof node.reset_at === 'string' ? node.reset_at : undefined,
    })
  }
  const quota = data.quota ?? data.quotas ?? data.windows ?? {}
  if (quota && typeof quota === 'object' && !Array.isArray(quota) && (quota.limit !== undefined || quota.remaining !== undefined)) {
    pushWindow('Key 额度', quota)
  } else if (quota && typeof quota === 'object' && !Array.isArray(quota)) {
    pushWindow('5 小时额度', quota.five_hour ?? quota['5h'] ?? quota.hourly)
    pushWindow('每日额度', quota.daily ?? quota.day)
    pushWindow('每周额度', quota.weekly ?? quota.week ?? quota['7d'])
    pushWindow('每月额度', quota.monthly ?? quota.month)
  }
  if (Array.isArray(quota)) {
    for (const node of quota) pushWindow(String(node?.label ?? node?.name ?? '额度窗口'), node)
  }
  const subscription = data.subscription ?? {}
  const subWindow = (label, usage, limit) => {
    if (Number.isFinite(Number(usage)) && Number.isFinite(Number(limit)) && Number(limit) > 0) {
      windows.push({ label, remaining: Number(limit) - Number(usage), limit: Number(limit), unit: 'USD', used: Number(usage) })
    }
  }
  pushWindow('订阅日额度', subscription.daily)
  pushWindow('订阅周额度', subscription.weekly)
  pushWindow('订阅月额度', subscription.monthly)
  subWindow('订阅日额度', subscription.daily_usage, subscription.daily_limit)
  subWindow('订阅周额度', subscription.weekly_usage, subscription.weekly_limit)
  subWindow('订阅月额度', subscription.monthly_usage, subscription.monthly_limit)

  const wallet = num(data.balance ?? data.wallet_balance ?? data.wallet?.balance ?? data.user?.balance)
  const today = data.today ?? data.usage_today ?? data.usage?.today ?? {}
  const total = data.total ?? data.usage_total ?? data.usage?.total ?? {}
  const snapshot = {
    windows,
    balance: wallet !== undefined ? { amount: wallet, currency: 'USD' } : undefined,
    todayUsage: usageTotals(today),
    totalUsage: usageTotals(total),
    subscriptionExpiresAt: typeof subscription.expires_at === 'string' ? subscription.expires_at : undefined,
  }
  if (!windows.length && !snapshot.balance && !snapshot.todayUsage) return null
  return snapshot
}

function usageTotals(node) {
  if (!node || typeof node !== 'object') return undefined
  const out = {
    requests: num(node.requests ?? node.request_count ?? node.count),
    tokens: num(node.tokens ?? node.total_tokens),
    cost: num(node.cost ?? node.actual_cost ?? node.amount),
  }
  return Object.values(out).some((v) => v !== undefined) ? out : undefined
}

/** OneHub branch public models: GET /api/available_model. */
export function parseAvailableModels(json) {
  const data = json?.data ?? json
  if (Array.isArray(data)) {
    const models = data
      .map((row) => (typeof row === 'string' ? { name: row } : { name: row?.id ?? row?.name }))
      .filter((m) => typeof m.name === 'string' && m.name)
    return models.length ? models : null
  }
  if (data && typeof data === 'object') {
    // OneHub/DoneHub: map of model name -> price detail (unit unverified).
    const models = Object.entries(data).map(([name, detail]) => ({
      name,
      inputPrice: num(detail?.input),
      outputPrice: num(detail?.output),
      priceUnitUnverified: true,
    }))
    return models.length ? models : null
  }
  return null
}

/**
 * Fetch one capability endpoint for a site. Returns
 * { ok, httpStatus, json, error?, retryAfterMs? } — never throws for
 * upstream failures; SSRF policy refusals still throw.
 */
export async function fetchCapability(site, path, options = {}) {
  const headers = { ...(options.headers ?? {}) }
  if (options.apiKey) headers.authorization = `Bearer ${options.apiKey}`
  try {
    const res = await safeFetch(site.origin + path, {
      allowLocal: site.allowLocal === true,
      localOrigin: site.origin,
      credentialOrigin: options.apiKey ? site.origin : undefined,
      headers,
      timeoutMs: options.timeoutMs,
    })
    let json
    try { json = JSON.parse(res.text) } catch { /* not json */ }
    return {
      ok: res.status >= 200 && res.status < 300,
      httpStatus: res.status,
      json,
      retryAfterMs: retryAfterMs(res.headers['retry-after']),
      error: res.status >= 400 ? `HTTP ${res.status}` : undefined,
    }
  } catch (err) {
    if (err?.name === 'SsrfError' && /^(ip-|loopback|plain-http|metadata|credential)/.test(err.code)) throw err
    return { ok: false, httpStatus: 0, error: redactError(err) }
  }
}

export const KEY_USAGE_UNSUPPORTED_HINT = '该站不支持 Key 查额度，请用账号登录'

/**
 * Some customized Sub2API forks disable GET /v1/usage entirely and
 * answer 404 with an explicit unsupported_endpoint error code (seen
 * live on jarvisai.to, which only allows inference clients). That is
 * a definitive "unsupported", not an unknown failure — but only the
 * explicit code counts; a bare 404 stays 'unknown'.
 */
export function isUnsupportedEndpoint(res) {
  if (res?.httpStatus !== 404) return false
  const code = res.json?.error?.code ?? res.json?.code ?? res.json?.data?.code
  return code === 'unsupported_endpoint' || code === 'endpoint_not_supported'
}

/**
 * Refresh one site's snapshot according to its family. `secret` is the
 * resolved API key (host-side only, never persisted or returned).
 * Returns { snapshot, capabilities, errors }.
 */
export async function refreshSite(site, secret, options = {}) {
  const capabilities = { ...emptyCapabilities(site.panel), ...(site.capabilities ?? {}) }
  const errors = []
  const snapshot = { windows: [], fetchedAt: new Date().toISOString() }

  const note = (cap, state) => { capabilities[cap] = state }

  if (site.family === 'sub2api') {
    if (!secret) {
      note('balance', 'no-permission'); note('quotaWindows', 'no-permission')
    } else {
      const res = await fetchCapability(site, '/v1/usage', { apiKey: secret, ...options })
      const parsed = res.ok ? parseSub2Usage(res.json) : null
      if (parsed) {
        Object.assign(snapshot, parsed)
        note('balance', parsed.balance ? 'supported' : 'unknown')
        note('quotaWindows', parsed.windows.length ? 'supported' : 'unknown')
      } else if (isUnsupportedEndpoint(res)) {
        note('balance', 'unsupported'); note('quotaWindows', 'unsupported')
        errors.push({ capability: 'balance', error: KEY_USAGE_UNSUPPORTED_HINT, retryAfterMs: res.retryAfterMs })
      } else {
        note('balance', res.httpStatus === 401 || res.httpStatus === 403 ? 'no-permission' : 'unknown')
        errors.push({ capability: 'balance', error: res.error ?? '响应无法解析', retryAfterMs: res.retryAfterMs })
      }
    }
  } else if (site.family === 'one-api' || site.family === 'anyrouter') {
    const pricing = await fetchCapability(site, '/api/pricing', options)
    const models = pricing.ok ? parseOneApiPricing(pricing.json) : null
    if (models) {
      snapshot.models = models
      note('models', 'supported'); note('prices', 'supported')
    } else if (pricing.httpStatus === 404) {
      note('models', 'unsupported'); note('prices', 'unsupported')
    }
    if (!secret) {
      note('balance', 'no-permission'); note('quotaWindows', 'no-permission')
    } else {
      const res = await fetchCapability(site, '/api/usage/token/', { apiKey: secret, ...options })
      const parsed = res.ok ? parseOneApiTokenUsage(res.json, site.quotaPerUnit, site.currency) : null
      if (parsed) {
        snapshot.windows = parsed.windows
        snapshot.balance = parsed.balance
        snapshot.unlimited = parsed.unlimited
        note('balance', parsed.balance ? 'supported' : 'unknown')
        note('quotaWindows', parsed.windows.length ? 'supported' : 'unknown')
      } else {
        note('balance', res.httpStatus === 401 || res.httpStatus === 403 ? 'no-permission' : 'unknown')
        errors.push({ capability: 'balance', error: res.error ?? '响应无法解析', retryAfterMs: res.retryAfterMs })
      }
    }
    if (site.checkinEnabled) note('checkinStatus', 'unknown')
  } else if (site.family === 'one-hub') {
    const res = await fetchCapability(site, '/api/available_model', { apiKey: secret, ...options })
    const models = res.ok ? parseAvailableModels(res.json) : null
    if (models) { snapshot.models = models; note('models', 'supported') }
    note('balance', secret ? 'unverified' : 'no-permission')
    note('quotaWindows', 'unverified')
    note('prices', 'unverified')
  } else {
    note('balance', 'unsupported'); note('quotaWindows', 'unsupported')
  }

  if (site.announcement) {
    snapshot.announcement = site.announcement
    note('announcement', 'supported')
  }
  snapshot.capabilities = capabilities
  return { snapshot, capabilities, errors }
}
