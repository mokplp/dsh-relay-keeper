/**
 * All API Hub backup import: parse V1-V4 full backups (and the V1
 * array variants) into normalized entries, decrypt the WebDAV
 * encrypted envelope, and produce a redacted preview.
 *
 * Secrets live only in entry.secrets on the host side; previewEntries
 * is the only shape allowed to cross to the client. Inference sk- keys
 * exist solely in apiCredentialProfiles — account entries never carry
 * one, and login passwords are parsed for completeness but the caller
 * deliberately does not persist them.
 */

import { createDecipheriv, createHash, pbkdf2 } from 'node:crypto'
import { promisify } from 'node:util'
import { normalizeSiteUrl, redactError } from './ssrf.js'

const pbkdf2Async = promisify(pbkdf2)

const SUPPORTED_VERSIONS = new Set(['1.0', '2.0', '3.0', '4.0'])
const ENCRYPTED_TYPE = 'all-api-hub-webdav-backup-encrypted'

// All API Hub site_type -> keeper panel id. Lookup is case-insensitive
// (the backup writes e.g. "Veloera" / "VoAPI" / "Super-API" verbatim);
// unknown / unrecognized types hint nothing rather than guessing.
const PANEL_BY_SITE_TYPE = {
  'new-api': 'new-api',
  'one-api': 'one-api',
  veloera: 'veloera',
  'one-hub': 'one-hub',
  'done-hub': 'done-hub',
  sub2api: 'sub2api',
  anyrouter: 'anyrouter',
  voapi: 'voapi',
  'voapi-v2': 'voapi',
  'super-api': 'super-api',
  unknown: null,
}

function codedError(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

/** True when obj is the All API Hub encrypted-backup envelope. */
export function isEncryptedBackup(obj) {
  return !!obj && typeof obj === 'object' && obj.type === ENCRYPTED_TYPE
}

/**
 * Decrypt an encrypted backup envelope:
 * { type, v:1, kdf:"PBKDF2", cipher:"AES-GCM", iter, salt/iv/ct b64 }.
 * PBKDF2-SHA256 derives an AES-256-GCM key; the last 16 bytes of ct
 * are the GCM auth tag. Returns the parsed backup object.
 */
export async function decryptBackup(obj, password) {
  if (!isEncryptedBackup(obj)) {
    throw codedError('invalid-encrypted-backup', '不是 All API Hub 加密备份文件')
  }
  if (!password) {
    throw codedError('encrypted-backup', '这是加密备份，请输入备份密码后再导入')
  }
  const iter = Number(obj.iter)
  if (!Number.isInteger(iter) || iter <= 0 || iter > 10_000_000) {
    throw codedError('invalid-encrypted-backup', '加密备份的迭代次数异常，文件可能已损坏')
  }
  if (obj.kdf !== undefined && obj.kdf !== 'PBKDF2') {
    throw codedError('invalid-encrypted-backup', `不支持的密钥派生方式：${obj.kdf}`)
  }
  if (obj.cipher !== undefined && obj.cipher !== 'AES-GCM') {
    throw codedError('invalid-encrypted-backup', `不支持的加密方式：${obj.cipher}`)
  }
  const salt = Buffer.from(String(obj.salt ?? ''), 'base64')
  const iv = Buffer.from(String(obj.iv ?? ''), 'base64')
  const ct = Buffer.from(String(obj.ct ?? ''), 'base64')
  if (!salt.length || iv.length !== 12 || ct.length <= 16) {
    throw codedError('invalid-encrypted-backup', '加密备份字段不完整，文件可能已损坏')
  }
  const key = await pbkdf2Async(String(password), salt, iter, 32, 'sha256')
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(ct.subarray(ct.length - 16))
  let plain
  try {
    plain = Buffer.concat([
      decipher.update(ct.subarray(0, ct.length - 16)),
      decipher.final(),
    ]).toString('utf8')
  } catch {
    throw codedError('bad-backup-password', '备份密码不正确，或文件已损坏')
  }
  try {
    return JSON.parse(plain)
  } catch {
    throw codedError('invalid-encrypted-backup', '解密后的备份内容不是有效的 JSON')
  }
}

/**
 * Parse an All API Hub backup (JSON string or object) into entries.
 * options.password decrypts the encrypted envelope when present.
 * Returns { version, entries, warnings } — warnings cover skipped or
 * deduplicated rows; per-entry warnings ride on the entry itself.
 */
export async function parseAllApiHubBackup(input, options = {}) {
  let root = input
  if (typeof input === 'string') {
    try {
      root = JSON.parse(input)
    } catch {
      throw codedError('invalid-backup', '备份内容不是有效的 JSON')
    }
  }
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    throw codedError('invalid-backup', '备份内容不是有效的 All API Hub 备份')
  }
  if (isEncryptedBackup(root)) {
    if (!options.password) {
      throw codedError('encrypted-backup', '这是加密备份，请输入备份密码后再导入')
    }
    root = await decryptBackup(root, options.password)
    if (!root || typeof root !== 'object' || Array.isArray(root)) {
      throw codedError('invalid-backup', '解密后的备份内容不是有效的 All API Hub 备份')
    }
  }

  // Missing version means the V1 layout; an explicit version we do not
  // know is refused instead of being parsed on a guess.
  let version = '1.0'
  if (root.version !== undefined && root.version !== null && root.version !== '') {
    if (typeof root.version !== 'string' || !SUPPORTED_VERSIONS.has(root.version)) {
      throw codedError(
        'unsupported-backup-version',
        `不支持的备份版本：${String(root.version)}（仅支持 1.0–4.0）`,
      )
    }
    version = root.version
  }

  const accounts = extractAccounts(root)
  const profiles = extractProfiles(root)

  if (root.type === 'preferences' && !accounts.length && !profiles.length) {
    throw codedError(
      'no-accounts',
      '这份文件只有偏好设置、没有账号，应该是导错了文件；请在 All API Hub 里导出全量备份',
    )
  }
  if (!accounts.length && !profiles.length) {
    throw codedError('no-accounts', '备份里没有找到账号或 API 凭据，请确认导出的是全量备份')
  }

  const tagsById = collectTagsById(root)
  const warnings = []
  const entries = []
  const seen = new Set()
  const push = (entry) => {
    if (seen.has(entry.dedupeKey)) {
      warnings.push(`重复条目已跳过：${entry.name}（${entry.origin}）`)
      return
    }
    seen.add(entry.dedupeKey)
    entries.push(entry)
  }

  for (const account of accounts) {
    const entry = accountEntry(account, tagsById, warnings)
    if (entry) push(entry)
  }
  for (const profile of profiles) {
    const entry = credentialEntry(profile, tagsById, warnings)
    if (entry) push(entry)
  }

  return { version, entries, warnings }
}

/** Account rows across layouts: full, V1 bare array, V1 data.accounts. */
function extractAccounts(root) {
  if (Array.isArray(root.accounts)) return root.accounts
  if (Array.isArray(root.accounts?.accounts)) return root.accounts.accounts
  if (Array.isArray(root.data?.accounts)) return root.data.accounts
  if (Array.isArray(root.data?.accounts?.accounts)) return root.data.accounts.accounts
  if (Array.isArray(root.data)) return root.data
  return []
}

/** Inference-key profiles: apiCredentialProfiles.profiles (or bare). */
function extractProfiles(root) {
  const node = root.apiCredentialProfiles ?? root.data?.apiCredentialProfiles
  if (Array.isArray(node)) return node
  if (Array.isArray(node?.profiles)) return node.profiles
  return []
}

/** tagStore lives at the top level and/or inside the accounts node. */
function collectTagsById(root) {
  const merged = {}
  for (const store of [root.accounts?.tagStore, root.data?.tagStore, root.tagStore]) {
    const byId = store?.tagsById
    if (byId && typeof byId === 'object') Object.assign(merged, byId)
  }
  return merged
}

/** Resolve tagIds (via tagStore) plus legacy inline tags into names. */
function resolveTags(row, tagsById) {
  const names = []
  const add = (name) => {
    const text = str(name)
    if (text && !names.includes(text)) names.push(text)
  }
  if (Array.isArray(row.tagIds)) {
    for (const id of row.tagIds) {
      const tag = tagsById[id] ?? tagsById[String(id)]
      add(typeof tag === 'string' ? tag : tag?.name)
    }
  }
  if (Array.isArray(row.tags)) {
    for (const tag of row.tags) add(typeof tag === 'string' ? tag : tag?.name)
  }
  return names
}

/** Normalize a backup URL to an origin, or warn and return null. */
function originOf(rawUrl, label, warnings) {
  try {
    return normalizeSiteUrl(String(rawUrl ?? '')).origin
  } catch (err) {
    warnings.push(`已跳过「${label}」：站点地址无效（${redactError(err)}）`)
    return null
  }
}

function accountEntry(row, tagsById, warnings) {
  if (!row || typeof row !== 'object') {
    warnings.push('已跳过一条格式异常的账号记录')
    return null
  }
  const name = str(row.site_name) ?? str(row.site_url) ?? '未命名站点'
  const origin = originOf(row.site_url, name, warnings)
  if (!origin) return null

  const entryWarnings = []
  const siteTypeRaw = str(row.site_type) ?? null
  const panelHint = siteTypeRaw
    ? (PANEL_BY_SITE_TYPE[siteTypeRaw.toLowerCase()] ?? null)
    : null
  if (siteTypeRaw && !(siteTypeRaw.toLowerCase() in PANEL_BY_SITE_TYPE)) {
    entryWarnings.push(`未知站点类型「${siteTypeRaw}」，导入时将自动识别面板`)
  }

  const info = row.account_info && typeof row.account_info === 'object' ? row.account_info : {}
  const loginCreds = row.login?.credentials && typeof row.login.credentials === 'object'
    ? row.login.credentials : {}
  const passwordAuth = row.passwordAuth && typeof row.passwordAuth === 'object'
    ? row.passwordAuth : {}

  const accountUserId = info.id ?? null
  const username = str(info.username)
    ?? str(loginCreds.username) ?? str(passwordAuth.username) ?? null

  const secrets = {}
  const accessToken = str(info.access_token)
  if (accessToken) secrets.accessToken = accessToken
  const cookie = str(row.cookieAuth?.sessionCookie) ?? str(row.cookieAuth?.cookie)
  if (cookie) secrets.cookie = cookie
  const refreshToken = str(row.sub2apiAuth?.refreshToken)
  if (refreshToken) secrets.refreshToken = refreshToken
  const loginUsername = str(loginCreds.username) ?? str(passwordAuth.username)
  if (loginUsername) secrets.loginUsername = loginUsername
  const loginPassword = str(loginCreds.password) ?? str(passwordAuth.password)
  if (loginPassword) secrets.loginPassword = loginPassword

  if (!secrets.accessToken && !secrets.cookie && !secrets.refreshToken) {
    entryWarnings.push('没有可用的账号凭据（令牌/Cookie/刷新令牌），导入后需手动连接账号')
  }
  if (row.disabled === true) entryWarnings.push('该账号在 All API Hub 中处于停用状态')

  return {
    kind: 'account',
    name,
    origin,
    panelHint,
    siteTypeRaw,
    authType: str(row.authType) ?? 'none',
    accountUserId,
    username,
    tags: resolveTags(row, tagsById),
    disabled: row.disabled === true,
    secrets,
    dedupeKey: `${origin}|${accountUserId || username || name}`,
    warnings: entryWarnings,
  }
}

function credentialEntry(row, tagsById, warnings) {
  if (!row || typeof row !== 'object') {
    warnings.push('已跳过一条格式异常的 API 凭据记录')
    return null
  }
  const name = str(row.name) ?? str(row.baseUrl) ?? '未命名凭据'
  const apiKey = str(row.apiKey)
  if (!apiKey) {
    warnings.push(`已跳过「${name}」：API 凭据缺少密钥`)
    return null
  }
  const origin = originOf(row.baseUrl, name, warnings)
  if (!origin) return null

  const keyHash = createHash('sha256').update(apiKey).digest('hex').slice(0, 16)
  return {
    kind: 'credential',
    name,
    origin,
    panelHint: null,
    siteTypeRaw: str(row.apiType) ?? null,
    authType: 'api-key',
    accountUserId: null,
    username: null,
    tags: resolveTags(row, tagsById),
    disabled: row.disabled === true,
    secrets: { apiKey },
    dedupeKey: `${origin}|key:${keyHash}`,
    warnings: [],
  }
}

/**
 * Redacted preview rows for the client: secrets are replaced by
 * presence booleans, so no key material ever leaves the host.
 */
export function previewEntries(entries) {
  return (entries ?? []).map((entry) => {
    const { secrets = {}, ...rest } = entry
    return {
      ...rest,
      tags: [...(entry.tags ?? [])],
      warnings: [...(entry.warnings ?? [])],
      hasAccessToken: !!secrets.accessToken,
      hasCookie: !!secrets.cookie,
      hasRefreshToken: !!secrets.refreshToken,
      hasApiKey: !!secrets.apiKey,
      hasLoginPassword: !!secrets.loginPassword,
    }
  })
}
