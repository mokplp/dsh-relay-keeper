/**
 * Panel detection: family first, then specific panel, from public
 * endpoint field shapes + page fingerprints. Pure scoring over probe
 * results so fixtures can drive it offline; probing itself lives in
 * probeSite() and goes through the SSRF-safe fetcher.
 *
 * Honesty rule: when evidence only supports a family, the result is
 * family-compatible with panel=null — never a guessed brand.
 */

import { safeFetch, normalizeSiteUrl, redactError } from './ssrf.js'

export const PANELS = {
  'new-api': { label: 'New API', family: 'one-api' },
  'one-api': { label: 'One API', family: 'one-api' },
  veloera: { label: 'Veloera', family: 'one-api' },
  'super-api': { label: 'Super-API', family: 'one-api' },
  voapi: { label: 'VoAPI', family: 'one-api' },
  'one-hub': { label: 'OneHub', family: 'one-hub' },
  'done-hub': { label: 'DoneHub', family: 'one-hub' },
  sub2api: { label: 'Sub2API', family: 'sub2api' },
  anyrouter: { label: 'AnyRouter', family: 'anyrouter' },
  custom: { label: '自研/未知', family: 'custom' },
}

const has = (obj, key) => obj != null && Object.prototype.hasOwnProperty.call(obj, key)

/**
 * Score probe evidence into a detection result.
 * probe: {
 *   hostname,
 *   status?: { httpStatus, json?, headers? },        // GET /api/status
 *   sub2Settings?: { httpStatus, json? },            // GET /api/v1/settings/public
 *   home?: { httpStatus, text?, headers? },          // GET /
 * }
 * Returns { panel, family, confidence: 'high'|'medium'|'low',
 *           evidence: [{ok, text}], siteName?, version?, apiBaseUrl?,
 *           quotaPerUnit?, currency? }
 */
export function classifyProbe(probe) {
  const evidence = []
  const hostname = (probe.hostname ?? '').toLowerCase()

  // AnyRouter is one specific site, not generic panel software.
  if (hostname === 'anyrouter.top' || hostname.endsWith('.anyrouter.top')) {
    evidence.push({ ok: true, text: '域名 anyrouter.top：AnyRouter 专属站点' })
    return result('anyrouter', 'high', evidence, probe)
  }

  const sub2 = probe.sub2Settings?.json
  const sub2Data = sub2 && sub2.code === 0 && sub2.data && typeof sub2.data === 'object' ? sub2.data : null
  const sub2Hits = sub2Data
    ? ['site_name', 'api_base_url', 'version', 'subscription_enabled'].filter((k) => has(sub2Data, k))
      .concat(Object.keys(sub2Data).filter((k) => k.startsWith('channel_monitor')))
    : []

  const status = probe.status?.json
  const statusData = status && status.success === true && status.data && typeof status.data === 'object'
    ? status.data : null

  if (sub2Data && sub2Hits.length >= 2 && !statusData) {
    evidence.push({
      ok: true,
      text: `GET /api/v1/settings/public 命中：code 0，字段 ${sub2Hits.slice(0, 5).join('、')}`,
    })
    evidence.push({ ok: false, text: 'GET /api/status 未返回 One API 家族结构，排除该家族' })
    return result('sub2api', 'high', evidence, probe, {
      siteName: str(sub2Data.site_name),
      version: str(sub2Data.version),
      apiBaseUrl: str(sub2Data.api_base_url),
    })
  }

  if (statusData) {
    evidence.push({ ok: true, text: 'GET /api/status 返回 success:true 的 One API 家族结构' })
    if (sub2Data) {
      evidence.push({ ok: false, text: '/api/v1/settings/public 也有响应，证据冲突，按家族兼容处理' })
      return result(null, 'low', evidence, probe, { family: 'one-api', ...statusMeta(statusData) })
    }
    return classifyOneApiFamily(statusData, probe, evidence)
  }

  const homeText = probe.home?.text ?? ''
  if (/done-?hub/i.test(homeText) || /one-?hub/i.test(homeText)) {
    const done = /done-?hub/i.test(homeText)
    evidence.push({ ok: true, text: `页面含 ${done ? 'DoneHub' : 'OneHub'} 标识（匿名层与 One API 难分，置信度中）` })
    return result(done ? 'done-hub' : 'one-hub', 'medium', evidence, probe)
  }

  evidence.push({ ok: false, text: 'GET /api/status 无 One API 家族结构' })
  evidence.push({ ok: false, text: 'GET /api/v1/settings/public 无 Sub2API 结构' })
  const footer = footerHint(probe.home?.text)
  if (footer) evidence.push({ ok: true, text: `页面指纹：${footer}` })
  return result('custom', 'low', evidence, probe)
}

function classifyOneApiFamily(data, probe, evidence) {
  const meta = statusMeta(data)
  const homeText = probe.home?.text ?? ''

  // Strong New API markers (fields One API original does not ship).
  if (probe.status?.headers?.['x-new-api-version']) {
    evidence.push({ ok: true, text: `响应头 X-New-Api-Version: ${probe.status.headers['x-new-api-version']}（New API 独有）` })
    return result('new-api', 'high', evidence, probe, meta)
  }
  const newApiMarkers = [
    'HeaderNavModules', 'SidebarModulesAdmin', 'quota_display_type',
    'linuxdo_oauth', 'passkey_enabled', 'checkin_enabled', 'turnstile_check',
    'stripe_unit_price', 'quota_remind_threshold', 'usd_exchange_rate', 'announcements',
  ].filter((k) => has(data, k))
  if (newApiMarkers.length >= 2 || data.passkey_display_name === 'New API') {
    evidence.push({ ok: true, text: `New API 特征字段：${newApiMarkers.slice(0, 5).join('、')}` })
    if (/veloera/i.test(homeText) || /veloera/i.test(String(data.system_name ?? ''))) {
      evidence.push({ ok: true, text: '页面/站名含 Veloera 标识（New API 下游）' })
      return result('veloera', 'medium', evidence, probe, meta)
    }
    if (/super-?api/i.test(homeText)) {
      evidence.push({ ok: true, text: '页面含 Super-API 标识（基于 New API，闭源，未实测）' })
      return result('super-api', 'low', evidence, probe, meta)
    }
    if (/voapi/i.test(homeText)) {
      evidence.push({ ok: true, text: '页面含 VoAPI 标识（闭源，未实测）' })
      return result('voapi', 'low', evidence, probe, meta)
    }
    return result('new-api', 'high', evidence, probe, meta)
  }

  // OneHub/DoneHub sometimes answer /api/status with a thinner envelope.
  if (/one-?hub/i.test(homeText) || /done-?hub/i.test(homeText)) {
    const done = /done-?hub/i.test(homeText)
    evidence.push({ ok: true, text: `页面含 ${done ? 'DoneHub' : 'OneHub'} 标识` })
    return result(done ? 'done-hub' : 'one-hub', 'medium', evidence, probe, meta)
  }

  if (has(data, 'system_name') && has(data, 'quota_per_unit') && newApiMarkers.length === 0) {
    evidence.push({ ok: true, text: '只有 system_name/quota_per_unit 等基础字段，无 New API 特征字段，倾向 One API 原版' })
    return result('one-api', 'medium', evidence, probe, meta)
  }

  evidence.push({ ok: false, text: '特征字段不足以区分具体面板，按 One API 家族兼容处理' })
  return result(null, 'low', evidence, probe, { family: 'one-api', ...meta })
}

function statusMeta(data) {
  return {
    siteName: str(data.system_name),
    version: str(data.version),
    quotaPerUnit: Number.isFinite(data.quota_per_unit) ? data.quota_per_unit : undefined,
    currency: str(data.quota_display_type),
    checkinEnabled: data.checkin_enabled === true ? true : undefined,
    announcement: str(data.announcement) || str(data.notice),
  }
}

function footerHint(html) {
  if (!html) return undefined
  if (/new api/i.test(html)) return '页脚/页面含 New API 字样'
  if (/one api/i.test(html)) return '页脚/页面含 One API 字样'
  if (/sub2api/i.test(html)) return '页面含 Sub2API 字样'
  return undefined
}

function str(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}

function result(panel, confidence, evidence, probe, extra = {}) {
  const family = extra.family ?? (panel ? PANELS[panel].family : 'custom')
  return {
    panel,
    family,
    panelLabel: panel ? PANELS[panel].label : '家族兼容（具体面板未确认）',
    confidence,
    evidence,
    siteName: extra.siteName,
    version: extra.version,
    apiBaseUrl: extra.apiBaseUrl,
    quotaPerUnit: extra.quotaPerUnit,
    currency: extra.currency,
    checkinEnabled: extra.checkinEnabled,
    announcement: extra.announcement,
    hostname: probe.hostname,
  }
}

/**
 * Probe a site anonymously (no credentials, no inference requests).
 * Returns the classifyProbe result plus per-endpoint outcomes for the
 * diagnostics page. Throws SsrfError for policy refusals.
 */
export async function probeSite(input, options = {}) {
  const site = normalizeSiteUrl(input)
  const fetchOptions = { allowLocal: options.allowLocal, localOrigin: site.origin, timeoutMs: options.timeoutMs }
  const get = async (path) => {
    try {
      const res = await safeFetch(site.origin + path, fetchOptions)
      let json
      try { json = JSON.parse(res.text) } catch { /* not json */ }
      return { httpStatus: res.status, json, text: res.text, headers: res.headers, redirects: res.redirects }
    } catch (err) {
      if (err?.name === 'SsrfError' && /^(ip-|loopback|plain-http|metadata|url-|bad-)/.test(err.code)) throw err
      return { httpStatus: 0, error: redactError(err) }
    }
  }
  const [status, sub2Settings, home] = await Promise.all([
    get('/api/status'),
    get('/api/v1/settings/public'),
    get('/'),
  ])
  const classified = classifyProbe({ hostname: site.hostname, status, sub2Settings, home })
  return {
    ...classified,
    origin: site.origin,
    inputPath: site.inputPath,
    endpoints: {
      status: { httpStatus: status.httpStatus, error: status.error },
      sub2Settings: { httpStatus: sub2Settings.httpStatus, error: sub2Settings.error },
      home: { httpStatus: home.httpStatus, error: home.error },
    },
    probedAt: new Date().toISOString(),
  }
}
