/**
 * SSRF-safe outbound fetching for user-supplied relay-site URLs.
 *
 * Policy (per plan, Claude review P0):
 * - Only https, except loopback http when the user explicitly enabled the
 *   local-panel exception.
 * - Hostnames are resolved and every resulting address is checked;
 *   loopback / private / link-local / CGNAT / multicast / metadata
 *   addresses are refused unless the exact origin was user-confirmed as a
 *   local exception.
 * - Redirects are followed manually, hop by hop, re-validating each hop;
 *   credentials are never forwarded across origins, and cross-origin
 *   redirects are refused for credentialed requests.
 * - Timeout, response-size and redirect-count caps; errors are redacted
 *   (no query strings, no credential material).
 *
 * Known limit: DNS is checked at resolve time and the fetch re-resolves;
 * a hostile DNS server could rebind between the two (TOCTOU). Pinning the
 * validated address would need a custom dispatcher with SNI handling;
 * recorded in docs/verification.md as a residual risk.
 */

import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

export class SsrfError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'SsrfError'
    this.code = code
  }
}

const METADATA_HOSTS = new Set(['metadata.google.internal', 'metadata.goog'])

/** Parse an IPv4 string into [a,b,c,d] or null. */
function ipv4Parts(ip) {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN))
  return nums.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? nums : null
}

/**
 * Classify an IP literal. Returns 'public' or a refusal reason:
 * 'loopback' | 'private' | 'link-local' | 'cgnat' | 'multicast' |
 * 'reserved' | 'metadata' | 'invalid'.
 */
export function classifyIp(ip) {
  const kind = isIP(ip)
  if (kind === 4) {
    const [a, b] = ipv4Parts(ip) ?? []
    if (a === undefined) return 'invalid'
    if (a === 127) return 'loopback'
    if (a === 10) return 'private'
    if (a === 172 && b >= 16 && b <= 31) return 'private'
    if (a === 192 && b === 168) return 'private'
    if (a === 169 && b === 254) return ip === '169.254.169.254' ? 'metadata' : 'link-local'
    if (a === 100 && b >= 64 && b <= 127) return 'cgnat'
    if (a === 0) return 'reserved'
    if (a >= 224 && a <= 239) return 'multicast'
    if (a >= 240) return 'reserved'
    if (a === 192 && b === 0) return 'reserved'
    if (a === 198 && (b === 18 || b === 19)) return 'fake-ip' // benchmarking range; Clash/Mihomo fake-ip pool
    return 'public'
  }
  if (kind === 6) {
    const lower = ip.toLowerCase()
    if (lower === '::1') return 'loopback'
    if (lower === '::') return 'reserved'
    // IPv4-mapped / compatible forms: classify by the embedded IPv4.
    const mapped = lower.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/) || lower.match(/^::(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped) return classifyIp(mapped[1])
    const head = lower.split(':')[0]
    const first = parseInt(head || '0', 16)
    if ((first & 0xfe00) === 0xfc00) return 'private' // fc00::/7 unique-local
    if ((first & 0xffc0) === 0xfe80) return 'link-local' // fe80::/10
    if ((first & 0xff00) === 0xff00) return 'multicast'
    if (lower.startsWith('fd00:ec2::254')) return 'metadata'
    return 'public'
  }
  return 'invalid'
}

export function isLoopbackHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return host === 'localhost' || host.endsWith('.localhost') || classifyIp(host) === 'loopback'
}

/**
 * Normalize user input into a site origin. Accepts panel pages, login
 * pages, usage pages and inference base URLs; keeps a non-root path prefix
 * only when it looks like a reverse-proxy subpath deployment is impossible
 * to distinguish — P1 keeps origin only and records the original path.
 * Strips credentials, query and fragment (never stored, never logged).
 */
export function normalizeSiteUrl(input) {
  if (typeof input !== 'string' || !input.trim()) {
    throw new SsrfError('empty-url', 'URL is empty')
  }
  let text = input.trim()
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`
  let url
  try {
    url = new URL(text)
  } catch {
    throw new SsrfError('bad-url', 'URL cannot be parsed')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new SsrfError('bad-scheme', `Unsupported scheme: ${url.protocol}`)
  }
  if (url.username || url.password) {
    throw new SsrfError('url-credentials', 'URLs with embedded credentials are refused')
  }
  const hostname = url.hostname.toLowerCase()
  if (!hostname) throw new SsrfError('bad-url', 'URL has no host')
  if (METADATA_HOSTS.has(hostname)) {
    throw new SsrfError('metadata-host', 'Cloud metadata hostnames are refused')
  }
  return {
    origin: url.origin,
    protocol: url.protocol,
    hostname,
    port: url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80),
    inputPath: url.pathname === '/' ? '' : url.pathname,
  }
}

/**
 * Validate that a normalized site may be contacted.
 * options.allowLocal: user explicitly enabled local panels AND confirmed
 * this exact origin (checked by caller); loopback/private then allowed
 * for that origin only. Public http is always refused.
 */
export async function assertOriginAllowed(site, options = {}) {
  const { allowLocal = false, resolve = defaultResolve } = options
  if (site.protocol === 'http:' && !(allowLocal && isLoopbackHost(site.hostname))) {
    throw new SsrfError('plain-http', 'Only https sites are supported (loopback http needs the local-panel exception)')
  }
  if (allowLocal) return { addresses: [], local: true }
  if (isLoopbackHost(site.hostname)) {
    throw new SsrfError('loopback', 'Loopback targets are refused unless the local-panel exception is enabled for this origin')
  }
  const addresses = await resolve(site.hostname)
  if (!addresses.length) throw new SsrfError('dns-empty', 'Hostname did not resolve')
  for (const address of addresses) {
    const cls = classifyIp(address)
    // fake-ip: local proxy (Clash/Mihomo/Bettbox) synthesizes 198.18/15
    // answers and routes by hostname; refusing it breaks every site for
    // proxy users. Literal-IP URLs in that range stay refused because
    // isIP(hostname) short-circuits resolve() to the literal itself.
    if (cls === 'fake-ip' && !isIP(site.hostname)) continue
    if (cls !== 'public') {
      throw new SsrfError(`ip-${cls}`, `Refusing to contact ${cls} address for ${site.hostname}`)
    }
  }
  return { addresses, local: false }
}

async function defaultResolve(hostname) {
  if (isIP(hostname)) return [hostname]
  const records = await lookup(hostname, { all: true, verbatim: true })
  return records.map((r) => r.address)
}

const DEFAULT_LIMITS = { timeoutMs: 8000, maxBytes: 512 * 1024, maxRedirects: 3 }

/**
 * Fetch a URL under the SSRF policy.
 * options: { allowLocal, credentialOrigin, headers, method, body,
 *            timeoutMs, maxBytes, maxRedirects, fetchImpl, resolve }
 * Credentialed requests (credentialOrigin set) refuse cross-origin
 * redirects and never forward headers to another origin.
 * Returns { status, headers (plain object, lowercased), text, finalUrl,
 *           redirects: [origins...] }.
 */
export async function safeFetch(rawUrl, options = {}) {
  const limits = { ...DEFAULT_LIMITS, ...pickLimits(options) }
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  let current = new URL(rawUrl)
  const startOrigin = current.origin
  const redirects = []

  for (let hop = 0; hop <= limits.maxRedirects; hop++) {
    const site = normalizeSiteUrl(current.href)
    const localHere = options.allowLocal === true && site.origin === (options.localOrigin ?? startOrigin)
    await assertOriginAllowed(site, { allowLocal: localHere, resolve: options.resolve })

    const sameOrigin = site.origin === startOrigin
    const headers = { accept: 'application/json, text/html;q=0.8', ...(sameOrigin ? options.headers : {}) }
    if (options.credentialOrigin && site.origin !== options.credentialOrigin) {
      throw new SsrfError('credential-origin', 'Refusing to send credentials to an unconfirmed origin')
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), limits.timeoutMs)
    let response
    try {
      response = await fetchImpl(current.href, {
        method: options.method ?? 'GET',
        headers,
        body: options.body,
        redirect: 'manual',
        signal: controller.signal,
      })
    } catch (err) {
      throw new SsrfError(err?.name === 'AbortError' ? 'timeout' : 'network', redactError(err))
    } finally {
      clearTimeout(timer)
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location')
      if (!location) return finish(response, current, redirects, limits)
      const next = new URL(location, current.href)
      redirects.push(next.origin)
      if (options.credentialOrigin && next.origin !== options.credentialOrigin) {
        throw new SsrfError('credential-redirect', 'Credentialed request refused a cross-origin redirect')
      }
      if (hop === limits.maxRedirects) {
        throw new SsrfError('too-many-redirects', 'Too many redirects')
      }
      current = next
      continue
    }
    return finish(response, current, redirects, limits)
  }
  throw new SsrfError('too-many-redirects', 'Too many redirects')
}

function pickLimits(options) {
  const out = {}
  for (const key of ['timeoutMs', 'maxBytes', 'maxRedirects']) {
    if (Number.isFinite(options[key])) out[key] = options[key]
  }
  return out
}

async function finish(response, url, redirects, limits) {
  const text = await readCapped(response, limits.maxBytes)
  const headers = {}
  response.headers.forEach((value, key) => { headers[key.toLowerCase()] = value })
  // Session cookies (account login) need the raw Set-Cookie list; the
  // combined header loses boundaries. Values stay host-side only.
  let setCookie = []
  try { setCookie = response.headers.getSetCookie?.() ?? [] } catch { /* older fetch */ }
  if (!setCookie.length && headers['set-cookie']) setCookie = [headers['set-cookie']]
  return { status: response.status, headers, setCookie, text, finalUrl: url.href, redirects }
}

async function readCapped(response, maxBytes) {
  if (!response.body) return ''
  const reader = response.body.getReader()
  const chunks = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => {})
      throw new SsrfError('too-large', `Response exceeds ${maxBytes} bytes`)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** Strip query strings and credential-shaped material from error text. */
export function redactError(err) {
  const message = String(err?.message ?? err ?? 'unknown error')
  return message
    .replace(/https?:\/\/[^\s'"]+/g, (m) => {
      try { return new URL(m).origin } catch { return '[url]' }
    })
    // Inference keys, scoped PATs and JWTs: remove entirely, keep no prefix.
    .replace(/\b(?:sk|nap)-[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]+){1,2}\b/g, '[redacted]')
    // key=value / "key":"value" / key: value shapes for common secret names.
    .replace(/("?(?:access[_-]?token|refresh[_-]?token|api[_-]?key|token|key|password|passwd|secret|cookie|session|authorization)"?\s*[:=]\s*"?)[^\s"',}]+/gi, '$1[redacted]')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]')
    .slice(0, 300)
}

/** Parse Retry-After (seconds or HTTP date) into ms, capped. */
export function retryAfterMs(headerValue, now = Date.now()) {
  if (!headerValue) return undefined
  const seconds = Number(headerValue)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 15 * 60 * 1000)
  const at = Date.parse(headerValue)
  if (Number.isFinite(at)) return Math.min(Math.max(0, at - now), 15 * 60 * 1000)
  return undefined
}
