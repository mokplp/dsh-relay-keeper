/**
 * Account channel: read total balance / check-in / announcements with
 * an account credential (system access token, session cookie, JWT or
 * Sub2API refresh token), and exchange a password for a storable
 * session credential. Passwords are used for the single login request
 * and never persisted or echoed in errors.
 *
 * New API family endpoints are shared across forks; the user-id header
 * is fanned out under every known fork spelling. Sub2API uses its
 * /api/v1 auth surface with refresh-token rotation. All fetching goes
 * through safeFetch with credentials bound to the site origin.
 */

import { safeFetch, redactError, retryAfterMs } from './ssrf.js'
import { parseOneApiUserSelf, normalizeCurrency } from './adapters.js'

const USER_ID_HEADERS = [
  'New-API-User', 'Veloera-User', 'voapi-user',
  'User-id', 'Rix-Api-User', 'neo-api-user',
]

const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : undefined)
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

function codedError(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

function serverMessage(json) {
  const raw = json?.message ?? json?.msg ?? json?.error?.message
    ?? (typeof json?.error === 'string' ? json.error : undefined)
    ?? json?.data?.message
  return str(typeof raw === 'string' ? raw : undefined)
}

const AUTH_MESSAGE = /unauthor|not logged|login required|invalid token|permission|forbidden|未登录|无权|令牌.*(无效|过期)|会话.*过期/i
const TURNSTILE_MESSAGE = /turnstile|captcha|人机验证|验证码校验/i
const TWO_FACTOR_MESSAGE = /two[- ]?factor|2fa|totp|verification code|两步验证|二次验证|动态验证码/i
const ENCRYPTED_MESSAGE = /encrypt.*password|password.*encrypt|加密密码|密码加密/i

// ---------- pure parsers ----------

/**
 * New API check-in: GET /api/user/checkin?month=YYYY-MM.
 * A disabled check-in answers success:false, which parses to
 * { enabled:false } rather than an error. totalQuota stays in raw
 * quota units; the snapshot converts it with the site quotaPerUnit.
 */
export function parseNewApiCheckin(json) {
  if (!json || typeof json !== 'object') return null
  if (json.success === false) {
    return AUTH_MESSAGE.test(serverMessage(json) ?? '') ? null : { enabled: false }
  }
  const data = json.data
  if (!data || typeof data !== 'object') return null
  if (data.enabled === false) return { enabled: false }
  const stats = data.stats && typeof data.stats === 'object' ? data.stats : {}
  const checkedInToday = typeof stats.checked_in_today === 'boolean'
    ? stats.checked_in_today
    : typeof data.checked_in_today === 'boolean' ? data.checked_in_today : undefined
  return {
    enabled: true,
    checkedInToday,
    state: checkedInToday === undefined ? undefined : checkedInToday ? 'done' : 'pending',
    checkinCount: num(stats.checkin_count),
    totalQuota: num(stats.total_quota),
  }
}

function normalizeAnnouncement(item) {
  if (typeof item === 'string') {
    const content = str(item)
    return content ? { content } : null
  }
  if (!item || typeof item !== 'object') return null
  const title = str(item.title)
  const content = str(item.content ?? item.message ?? item.text ?? item.body) ?? title
  if (!content) return null
  const createdAt = str(item.created_at ?? item.createdAt ?? item.publish_time
    ?? item.published_at ?? item.date)
  return {
    ...(title && title !== content ? { title } : {}),
    content,
    ...(createdAt ? { createdAt } : {}),
  }
}

function announcementList(rows) {
  const out = []
  const seen = new Set()
  for (const row of rows ?? []) {
    const item = normalizeAnnouncement(row)
    if (!item) continue
    const key = `${item.title ?? ''}|${item.content}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

/** New API notice: GET /api/notice, data is a plain string. */
export function parseNotice(json) {
  if (!json || typeof json !== 'object' || json.success === false) return null
  if (typeof json.data === 'string') return announcementList([json.data])
  if (json.data && typeof json.data === 'object') return announcementList([json.data])
  return null
}

/** New API status announcements: GET /api/status -> data.announcements[]. */
export function parseStatusAnnouncements(json) {
  const rows = json?.data?.announcements
  if (!Array.isArray(rows)) return null
  return announcementList(rows)
}

/** Sub2API profile: GET /api/v1/auth/me -> data{balance,username,id}. */
export function parseSub2Me(json) {
  if (!json || typeof json !== 'object') return null
  if (json.code !== undefined && json.code !== 0) return null
  const data = json.data && typeof json.data === 'object' ? json.data : null
  if (!data) return null
  const balance = num(data.balance)
  if (balance === undefined) return null
  return {
    balance: { amount: balance, currency: 'USD' },
    username: str(data.username) ?? str(data.email),
    userId: data.id ?? undefined,
  }
}

/** Sub2API announcements: GET /api/v1/announcements -> data[]. */
export function parseSub2Announcements(json) {
  if (!json || typeof json !== 'object') return null
  if (json.code !== undefined && json.code !== 0) return null
  const rows = Array.isArray(json.data) ? json.data
    : Array.isArray(json.data?.announcements) ? json.data.announcements
      : Array.isArray(json.data?.items) ? json.data.items : null
  if (!rows) return null
  return announcementList(rows)
}

// ---------- fetching helpers ----------

function isSub2Site(site, account) {
  return site.family === 'sub2api' || site.panel === 'sub2api'
    || account?.kind === 'refresh'
}

function accountHeaders(account, { fanout = false } = {}) {
  const headers = {}
  if (account?.kind === 'cookie' && str(account.cookie)) {
    const cookie = account.cookie.trim()
    headers.cookie = cookie.includes('=') ? cookie : `session=${cookie}`
  } else if (str(account?.token)) {
    headers.authorization = `Bearer ${account.token.trim().replace(/^Bearer\s+/i, '')}`
  }
  if (fanout && account?.userId !== undefined && account?.userId !== null && account.userId !== '') {
    for (const name of USER_ID_HEADERS) headers[name] = String(account.userId)
  }
  return headers
}

async function requestJson(site, path, options, { method, headers, body, credential = true } = {}) {
  const res = await safeFetch(site.origin + path, {
    method: method ?? 'GET',
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(headers ?? {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    allowLocal: site.allowLocal === true,
    localOrigin: site.origin,
    credentialOrigin: credential ? site.origin : undefined,
    fetchImpl: options.fetchImpl,
    resolve: options.resolve,
    timeoutMs: options.timeoutMs,
  })
  let json
  try { json = JSON.parse(res.text) } catch { /* not json */ }
  return {
    status: res.status,
    headers: res.headers,
    setCookie: res.setCookie ?? [],
    json,
    ok: res.status >= 200 && res.status < 300,
    retryAfterMs: retryAfterMs(res.headers['retry-after']),
  }
}

const POLICY_CODE = /^(ip-|loopback|plain-http|metadata|credential|url-|bad-|empty-url)/

/** Snapshot-side call: upstream failures become data, policy refusals throw. */
async function call(site, path, options, init) {
  try {
    return await requestJson(site, path, options, init)
  } catch (err) {
    if (err?.name === 'SsrfError' && POLICY_CODE.test(err.code ?? '')) throw err
    return { status: 0, headers: {}, json: undefined, ok: false, error: redactError(err) }
  }
}

function failureError(res, fallback) {
  const message = serverMessage(res.json)
  if (message) return redactError(new Error(message))
  if (res.error) return res.error
  return res.status ? `${fallback}（HTTP ${res.status}）` : fallback
}

function noteFailure(errors, capability, res, fallback) {
  errors.push({
    capability,
    error: failureError(res, fallback),
    ...(res.retryAfterMs !== undefined ? { retryAfterMs: res.retryAfterMs } : {}),
  })
}

const isAuthStatus = (status) => status === 401 || status === 403

// ---------- account snapshot ----------

/**
 * Read the account channel for one site. Returns
 * { balance?, usedTotal?, username?, userId?, checkin?, announcements?,
 *   capabilities:{balance,checkinStatus,announcement}, errors[],
 *   rotatedAccount? }.
 * rotatedAccount carries the new Sub2API refresh token and must be
 * persisted by the caller (the old one is invalidated by rotation).
 */
export async function fetchAccountSnapshot(site, account, options = {}) {
  return isSub2Site(site, account)
    ? sub2Snapshot(site, account ?? {}, options)
    : newApiSnapshot(site, account ?? {}, options)
}

async function newApiSnapshot(site, account, options) {
  const capabilities = { balance: 'unknown', checkinStatus: 'unknown', announcement: 'unknown' }
  const errors = []
  const out = { capabilities, errors }
  let headers = accountHeaders(account, { fanout: true })

  // Newer panels: the persisted new_api_refresh cookie is not itself an
  // auth credential — exchange it for a short-lived JWT first (and
  // persist the rotated refresh cookie via rotatedAccount).
  if (account.kind === 'cookie' && /^new_api_refresh=/.test(String(account.cookie ?? '').trim())) {
    const refreshRes = await call(site, '/api/user/auth/refresh', options, {
      method: 'POST',
      headers: { cookie: account.cookie.trim(), origin: site.origin },
      body: {},
    })
    const jwt = refreshRes.json?.data?.access_token
    if (refreshRes.ok && str(jwt)) {
      headers = accountHeaders(
        { kind: 'jwt', token: jwt, userId: account.userId }, { fanout: true },
      )
      const rotated = cookiePair(refreshRes.setCookie?.join('; ') ?? refreshRes.headers['set-cookie'], 'new_api_refresh')
      if (rotated && rotated !== account.cookie.trim()) {
        out.rotatedAccount = { kind: 'cookie', cookie: rotated, userId: account.userId }
      }
    } else if (isAuthStatus(refreshRes.status)) {
      capabilities.balance = 'no-permission'
      noteFailure(errors, 'balance', refreshRes, '登录会话已失效，请重新登录')
      return out
    }
  }

  // Public status first: it fills quotaPerUnit / currency /
  // checkin_enabled gaps and carries announcements[].
  const statusRes = await call(site, '/api/status', options, { credential: false })
  const statusData = statusRes.json?.success === true
    && statusRes.json.data && typeof statusRes.json.data === 'object'
    ? statusRes.json.data : null
  const quotaPerUnit = num(site.quotaPerUnit) ?? num(statusData?.quota_per_unit) ?? 500000
  const currency = site.currency ?? statusData?.quota_display_type
  const checkinEnabled = site.checkinEnabled
    ?? (typeof statusData?.checkin_enabled === 'boolean' ? statusData.checkin_enabled : undefined)
  const statusAnnouncements = statusRes.ok ? parseStatusAnnouncements(statusRes.json) : null

  const selfRes = await call(site, '/api/user/self', options, { headers })
  let selfCheckin
  if (isAuthStatus(selfRes.status)) {
    capabilities.balance = 'no-permission'
    noteFailure(errors, 'balance', selfRes, '账号凭据无权限或已失效')
  } else if (selfRes.ok && selfRes.json?.success !== false) {
    const parsed = parseOneApiUserSelf(selfRes.json, quotaPerUnit, currency)
    if (parsed) {
      out.balance = parsed.balance
      if (parsed.usedTotal !== undefined) out.usedTotal = parsed.usedTotal
      if (parsed.username) out.username = parsed.username
      if (selfRes.json.data?.id !== undefined) out.userId = selfRes.json.data.id
      selfCheckin = parsed.checkin
      capabilities.balance = 'supported'
    } else {
      noteFailure(errors, 'balance', selfRes, '账号信息响应无法解析')
    }
  } else if (selfRes.json?.success === false
    && AUTH_MESSAGE.test(serverMessage(selfRes.json) ?? '')) {
    capabilities.balance = 'no-permission'
    noteFailure(errors, 'balance', selfRes, '账号凭据无权限或已失效')
  } else {
    noteFailure(errors, 'balance', selfRes, '账号信息获取失败')
  }

  if (checkinEnabled === false) {
    capabilities.checkinStatus = 'unsupported'
  } else {
    const now = options.now ? new Date(options.now) : new Date()
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    const checkinRes = await call(site, `/api/user/checkin?month=${month}`, options, { headers })
    if (isAuthStatus(checkinRes.status)) {
      capabilities.checkinStatus = 'no-permission'
      noteFailure(errors, 'checkinStatus', checkinRes, '签到状态无权限读取')
    } else if (checkinRes.status === 404) {
      capabilities.checkinStatus = 'unsupported'
    } else if (checkinRes.ok || checkinRes.json?.success === false) {
      const parsed = parseNewApiCheckin(checkinRes.json)
      if (parsed?.enabled === false) {
        capabilities.checkinStatus = 'unsupported'
      } else if (parsed) {
        out.checkin = {
          ...parsed,
          ...(parsed.totalQuota !== undefined
            ? {
              totalQuotaAmount: parsed.totalQuota / quotaPerUnit,
              currency: normalizeCurrency(currency),
            }
            : {}),
        }
        capabilities.checkinStatus = 'supported'
      } else if (checkinRes.json?.success === false) {
        capabilities.checkinStatus = 'no-permission'
        noteFailure(errors, 'checkinStatus', checkinRes, '签到状态无权限读取')
      } else {
        noteFailure(errors, 'checkinStatus', checkinRes, '签到状态响应无法解析')
      }
    } else {
      noteFailure(errors, 'checkinStatus', checkinRes, '签到状态获取失败')
    }
  }
  if (!out.checkin && selfCheckin && capabilities.checkinStatus === 'unknown') {
    out.checkin = selfCheckin
    capabilities.checkinStatus = 'supported'
  }

  const noticeRes = await call(site, '/api/notice', options, { headers })
  const notice = noticeRes.ok ? parseNotice(noticeRes.json) : null
  const announcements = announcementList([
    ...(statusAnnouncements ?? []),
    ...(notice ?? []),
  ])
  if (statusAnnouncements !== null || notice !== null) {
    capabilities.announcement = 'supported'
    out.announcements = announcements
  } else if (isAuthStatus(noticeRes.status) || isAuthStatus(statusRes.status)) {
    capabilities.announcement = 'no-permission'
    noteFailure(errors, 'announcement', noticeRes, '公告无权限读取')
  } else if (noticeRes.status === 404 && statusRes.status === 404) {
    capabilities.announcement = 'unsupported'
  } else {
    noteFailure(errors, 'announcement', noticeRes, '公告获取失败')
  }

  return out
}

async function sub2Snapshot(site, account, options) {
  const capabilities = { balance: 'unknown', checkinStatus: 'unsupported', announcement: 'unknown' }
  const errors = []
  const out = { capabilities, errors }

  let token = account.kind === 'cookie' ? undefined : str(account.token)
  let rotatedAccount
  if (account.kind === 'refresh' && str(account.refreshToken)) {
    const refreshRes = await call(site, '/api/v1/auth/refresh', options, {
      method: 'POST',
      body: { refresh_token: account.refreshToken },
    })
    const data = refreshRes.json?.data
    if (refreshRes.ok && str(data?.access_token)) {
      token = data.access_token
      if (str(data.refresh_token) && data.refresh_token !== account.refreshToken) {
        rotatedAccount = {
          kind: 'refresh',
          refreshToken: data.refresh_token,
          ...(account.userId !== undefined ? { userId: account.userId } : {}),
        }
      }
    } else {
      capabilities.balance = isAuthStatus(refreshRes.status) ? 'no-permission' : 'unknown'
      noteFailure(errors, 'balance', refreshRes, '刷新令牌已失效，请重新登录')
    }
  }

  const headers = token
    ? { authorization: `Bearer ${token.replace(/^Bearer\s+/i, '')}` }
    : accountHeaders(account)
  if (token || headers.cookie) {
    const meRes = await call(site, '/api/v1/auth/me', options, { headers })
    if (isAuthStatus(meRes.status)) {
      capabilities.balance = 'no-permission'
      noteFailure(errors, 'balance', meRes, '账号凭据无权限或已失效')
    } else if (meRes.ok) {
      const parsed = parseSub2Me(meRes.json)
      if (parsed) {
        out.balance = parsed.balance
        if (parsed.username) out.username = parsed.username
        if (parsed.userId !== undefined) out.userId = parsed.userId
        capabilities.balance = 'supported'
      } else {
        noteFailure(errors, 'balance', meRes, '账号信息响应无法解析')
      }
    } else if (capabilities.balance !== 'no-permission') {
      noteFailure(errors, 'balance', meRes, '账号信息获取失败')
    }
  } else if (capabilities.balance === 'unknown') {
    capabilities.balance = 'no-permission'
    errors.push({ capability: 'balance', error: '账号凭据为空，请重新登录' })
  }

  const annRes = await call(site, '/api/v1/announcements', options, { headers })
  const announcements = annRes.ok ? parseSub2Announcements(annRes.json) : null
  if (announcements !== null) {
    capabilities.announcement = 'supported'
    out.announcements = announcements
  } else if (isAuthStatus(annRes.status)) {
    capabilities.announcement = 'no-permission'
    noteFailure(errors, 'announcement', annRes, '公告无权限读取')
  } else if (annRes.status === 404) {
    capabilities.announcement = 'unsupported'
  } else {
    noteFailure(errors, 'announcement', annRes, '公告获取失败')
  }

  if (rotatedAccount) {
    if (rotatedAccount.userId === undefined && out.userId !== undefined) {
      rotatedAccount.userId = out.userId
    }
    out.rotatedAccount = rotatedAccount
  }
  return out
}

// ---------- password login ----------

/**
 * Exchange username/email + password for a storable account credential.
 * Returns { account:{kind,token?,userId?,refreshToken?,cookie?},
 * username }. Turnstile, 2FA and encrypted-password logins throw
 * coded errors telling the user to log in manually and import the
 * resulting token/cookie instead.
 */
export async function loginAccount(site, credentials = {}, options = {}) {
  const password = typeof credentials.password === 'string' ? credentials.password : ''
  if (!password) {
    throw codedError('missing-credentials', '请输入密码')
  }
  if (isSub2Site(site, null)) return sub2Login(site, credentials, password, options)
  if (site.family === 'custom' || site.panel === 'custom') {
    throw codedError(
      'unsupported-login',
      '该站点面板未知，无法自动登录；请在浏览器手动登录后导入账号令牌/Cookie',
    )
  }
  return newApiLogin(site, credentials, password, options)
}

/** Public pre-login probe; only SSRF policy refusals propagate. */
async function precheck(site, path, options) {
  try {
    const res = await requestJson(site, path, options, { credential: false })
    return res.json?.data && typeof res.json.data === 'object' ? res.json.data : null
  } catch (err) {
    if (err?.name === 'SsrfError' && POLICY_CODE.test(err.code ?? '')) throw err
    return null
  }
}

function throwLoginFailure(res) {
  const json = res.json ?? {}
  const data = json.data && typeof json.data === 'object' ? json.data : {}
  const message = serverMessage(json) ?? ''
  if (data.require_verification || json.require_verification
    || data.requires_2fa || json.requires_2fa
    || data.two_factor_required || TWO_FACTOR_MESSAGE.test(message)) {
    throw codedError(
      'two-factor-required',
      '该账号开启了两步验证，无法自动登录；请在浏览器手动登录后导入账号令牌/Cookie',
    )
  }
  if (TURNSTILE_MESSAGE.test(message)) {
    throw codedError(
      'turnstile-required',
      '该站点开启了 Turnstile 人机验证，无法自动登录；请在浏览器手动登录后导入账号令牌/Cookie',
    )
  }
  if (ENCRYPTED_MESSAGE.test(message)) {
    throw codedError(
      'unsupported-login',
      '该站点要求加密密码登录，暂不支持自动登录；请在浏览器手动登录后导入账号令牌/Cookie',
    )
  }
  throw codedError(
    'login-failed',
    message ? `登录失败：${redactError(new Error(message))}` : `登录失败（HTTP ${res.status}）`,
  )
}

/** Pull one cookie pair out of a possibly merged set-cookie header. */
function cookiePair(setCookie, name) {
  if (!setCookie) return undefined
  const match = String(setCookie).match(new RegExp(`(?:^|,\\s*)${name}=([^;,]+)`))
  const value = match?.[1]?.trim().replace(/^"|"$/g, '')
  return value ? `${name}=${value}` : undefined
}

function compactAccount(account) {
  return Object.fromEntries(
    Object.entries(account).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  )
}

async function newApiLogin(site, credentials, password, options) {
  const username = str(credentials.username) ?? str(credentials.email)
  if (!username) throw codedError('missing-credentials', '请输入用户名或邮箱')

  const statusData = await precheck(site, '/api/status', options)
  if (statusData?.turnstile_check === true) {
    throw codedError(
      'turnstile-required',
      '该站点开启了 Turnstile 人机验证，无法自动登录；请在浏览器手动登录后导入账号令牌/Cookie',
    )
  }
  const encryptedLogin = statusData && Object.entries(statusData).some(
    ([key, value]) => value && /(password|login).*encrypt|encrypt.*(password|login)/i.test(key),
  )
  if (encryptedLogin) {
    throw codedError(
      'unsupported-login',
      '该站点要求加密密码登录，暂不支持自动登录；请在浏览器手动登录后导入账号令牌/Cookie',
    )
  }

  const res = await requestJson(site, '/api/user/login', options, {
    method: 'POST',
    body: { username, password },
  })
  const data = res.json?.data && typeof res.json.data === 'object' ? res.json.data : {}
  const setCookie = res.headers['set-cookie']
  const refreshCookie = cookiePair(setCookie, 'new_api_refresh')
  const sessionCookie = cookiePair(setCookie, 'session')
  const succeeded = res.ok && res.json?.success !== false
    && (res.json?.success === true || str(data.access_token) || refreshCookie || sessionCookie)
  if (!succeeded) throwLoginFailure(res)
  if (data.require_verification || data.requires_2fa) throwLoginFailure(res)

  const userId = data.user?.id ?? data.id ?? data.user_id
  const displayName = str(data.user?.username) ?? str(data.username) ?? username

  // Newer panels: the JWT lives ~15 minutes, so persist the refresh
  // cookie instead. Older panels: the session cookie is the credential.
  if (refreshCookie) {
    return { account: compactAccount({ kind: 'cookie', cookie: refreshCookie, userId }), username: displayName }
  }
  if (sessionCookie) {
    return { account: compactAccount({ kind: 'cookie', cookie: sessionCookie, userId }), username: displayName }
  }
  if (str(data.session)) {
    const cookie = data.session.includes('=') ? data.session : `session=${data.session}`
    return { account: compactAccount({ kind: 'cookie', cookie, userId }), username: displayName }
  }
  if (str(data.access_token)) {
    return {
      account: compactAccount({ kind: 'jwt', token: data.access_token, userId }),
      username: displayName,
    }
  }
  throw codedError(
    'unsupported-login',
    '登录响应未返回可保存的会话凭据；请在浏览器手动登录后导入账号令牌/Cookie',
  )
}

async function sub2Login(site, credentials, password, options) {
  const email = str(credentials.email) ?? str(credentials.username)
  if (!email) throw codedError('missing-credentials', '请输入邮箱')

  const settings = await precheck(site, '/api/v1/settings/public', options)
  if (settings?.turnstile_enabled === true || settings?.turnstileEnabled === true) {
    throw codedError(
      'turnstile-required',
      '该站点开启了 Turnstile 人机验证，无法自动登录；请在浏览器手动登录后导入刷新令牌',
    )
  }
  if (settings?.password_login_enabled === false
    || settings?.email_login_enabled === false
    || settings?.login_enabled === false) {
    throw codedError(
      'unsupported-login',
      '该站点未开启密码登录；请在浏览器手动登录后导入刷新令牌',
    )
  }

  const res = await requestJson(site, '/api/v1/auth/login', options, {
    method: 'POST',
    body: { email, password },
  })
  const data = res.json?.data && typeof res.json.data === 'object' ? res.json.data : {}
  if (data.requires_2fa || res.json?.requires_2fa) throwLoginFailure(res)
  const succeeded = res.ok
    && (res.json?.code === undefined || res.json.code === 0)
    && res.json?.success !== false
    && str(data.access_token)
  if (!succeeded) throwLoginFailure(res)

  const userId = data.user?.id ?? data.id
  const username = str(data.user?.username) ?? str(data.user?.email) ?? email
  if (str(data.refresh_token)) {
    return {
      account: compactAccount({ kind: 'refresh', refreshToken: data.refresh_token, userId }),
      username,
    }
  }
  return {
    account: compactAccount({ kind: 'jwt', token: data.access_token, userId }),
    username,
  }
}
