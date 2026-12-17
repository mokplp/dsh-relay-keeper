/**
 * Site registry persistence. Stores site metadata and credential
 * REFERENCES only — never secret values, never passwords. Secret values
 * live in the dsh credential store under
 * credentialKey('dsh-relay-keeper', 'site-<siteId>') (inference key) and
 * 'acct-<siteId>' (account credential); that store is $DSH_HOME-scoped
 * (shared across profiles under one DSH_HOME), not profile-isolated.
 * This file lives in the plugin data dir ($DSH_HOME/relay-keeper),
 * mode 0600, atomic tmp+rename writes.
 *
 * v2 adds: authKind/accountUserId/tags/pinned/budget on sites, balance
 * history points for sparklines and days-left estimates, and the last
 * snapshot per site so the capsule has data right after a restart
 * (marked stale until the first refresh lands).
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

// Refuse to persist anything credential-shaped, whatever its prefix:
// inference keys, scoped PATs, JWTs, and long opaque tokens in
// secret-named fields. Site names/origins never match these.
const SECRET_SHAPES = [
  /\b(?:sk|nap)-[A-Za-z0-9_-]{12,}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]+){1,2}\b/,
  /"(?:access[_-]?token|refresh[_-]?token|api[_-]?key|password|passwd|secret|cookie|session)"\s*:\s*"[^"]{8,}"/i,
]

const HISTORY_CAP = 400 // points per site, oldest dropped

export class SiteStore {
  constructor(dataDir) {
    this.dataDir = dataDir
    this.path = join(dataDir, 'sites.json')
    this.state = { version: 2, sites: [], settings: {}, history: {} }
    this.load()
  }

  load() {
    try {
      if (existsSync(this.path)) {
        const parsed = JSON.parse(readFileSync(this.path, 'utf8'))
        if (parsed && Array.isArray(parsed.sites)) {
          this.state = { version: 2, settings: {}, history: {}, ...parsed, version: 2 }
          for (const site of this.state.sites) {
            site.authKind ??= site.credentialRef ? 'credential-ref' : 'none'
            site.tags ??= []
            site.pinned ??= false
          }
        }
      }
    } catch {
      // Corrupt registry: start empty rather than crash the host; the
      // original file is left untouched for manual recovery.
      this.state = { version: 2, sites: [], settings: {}, history: {} }
    }
    return this.state
  }

  save() {
    const text = JSON.stringify(this.state, null, 2)
    if (SECRET_SHAPES.some((re) => re.test(text))) {
      throw new Error('refusing to persist secret-shaped material in sites.json')
    }
    mkdirSync(this.dataDir, { recursive: true })
    const tmp = `${this.path}.tmp`
    writeFileSync(tmp, text, { mode: 0o600 })
    renameSync(tmp, this.path)
    try { chmodSync(this.path, 0o600) } catch { /* Windows ACLs differ */ }
  }

  list() {
    return this.state.sites
  }

  get(id) {
    return this.state.sites.find((s) => s.id === id)
  }

  findByOrigin(origin) {
    return this.state.sites.filter((s) => s.origin === origin)
  }

  add(site) {
    const record = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      providerRoute: '',
      credentialRef: '',
      allowLocal: false,
      authKind: 'none',
      tags: [],
      pinned: false,
      ...site,
    }
    this.state.sites.push(record)
    this.save()
    return record
  }

  update(id, patch) {
    const site = this.get(id)
    if (!site) return undefined
    Object.assign(site, patch)
    this.save()
    return site
  }

  remove(id) {
    const before = this.state.sites.length
    this.state.sites = this.state.sites.filter((s) => s.id !== id)
    if (this.state.history) delete this.state.history[id]
    if (this.state.sites.length !== before) this.save()
    return this.state.sites.length !== before
  }

  settings() {
    return this.state.settings ?? {}
  }

  saveSettings(settings) {
    this.state.settings = settings
    this.save()
  }

  /** Append a balance history point (money only, never credentials). */
  recordHistory(siteId, point) {
    if (!point || !Number.isFinite(point.amount)) return
    this.state.history ??= {}
    const list = this.state.history[siteId] ?? []
    const last = list[list.length - 1]
    // Collapse same-day unchanged points to keep the file small.
    if (last && last.amount === point.amount
      && String(last.at).slice(0, 10) === String(point.at).slice(0, 10)) return
    list.push({ at: point.at, amount: point.amount, currency: point.currency })
    this.state.history[siteId] = list.slice(-HISTORY_CAP)
    this.save()
  }

  history(siteId) {
    return this.state.history?.[siteId] ?? []
  }
}

/**
 * Estimate days of balance left from history: recent burn rate over the
 * last up-to-14 days of points. Returns undefined when there is not
 * enough signal (never fabricate).
 */
export function estimateDaysLeft(points, currentAmount) {
  if (!Array.isArray(points) || points.length < 2 || !Number.isFinite(currentAmount)) return undefined
  const sorted = [...points].sort((a, b) => String(a.at).localeCompare(String(b.at)))
  const last = sorted[sorted.length - 1]
  const cutoff = new Date(last.at).getTime() - 14 * 86400000
  const window = sorted.filter((p) => new Date(p.at).getTime() >= cutoff)
  const first = window[0]
  const days = (new Date(last.at) - new Date(first.at)) / 86400000
  if (days < 1) return undefined
  const burned = first.amount - last.amount
  if (burned <= 0) return undefined
  const perDay = burned / days
  return Math.max(0, Math.round((currentAmount / perDay) * 10) / 10)
}

const SNAPSHOT_FIELDS = [
  'windows', 'balance', 'unlimited', 'todayUsage', 'totalUsage', 'usedTotal',
  'subscriptionExpiresAt', 'announcement', 'announcements', 'checkin',
  'fetchedAt', 'stale', 'lastError', 'capabilities', 'username',
]

/** Whitelisted snapshot projection — new adapter fields stay host-side
 *  until explicitly listed here. */
export function stripSnapshot(snapshot) {
  const out = {}
  for (const field of SNAPSHOT_FIELDS) {
    if (snapshot[field] !== undefined) out[field] = snapshot[field]
  }
  out.modelCount = Array.isArray(snapshot.models) ? snapshot.models.length : undefined
  out.models = snapshot.models?.slice(0, 200)
  return out
}

/** Public projection: everything the client may see (no secret values). */
export function publicSite(site, snapshot, status, extras = {}) {
  return {
    id: site.id,
    name: site.name,
    origin: site.origin,
    panel: site.panel,
    family: site.family,
    panelLabel: site.panelLabel,
    confidence: site.confidence,
    evidence: site.evidence,
    version: site.version,
    apiBaseUrl: site.apiBaseUrl,
    providerRoute: site.providerRoute,
    authKind: site.authKind ?? 'none',
    accountUserId: site.accountUserId,
    username: site.username,
    tags: site.tags ?? [],
    pinned: site.pinned === true,
    budget: site.budget,
    hasCredential: false,
    hasAccountCredential: false,
    allowLocal: site.allowLocal === true,
    checkinEnabled: site.checkinEnabled === true,
    currency: site.currency,
    capabilities: snapshot?.capabilities ?? site.capabilities ?? {},
    snapshot: snapshot ? stripSnapshot(snapshot) : undefined,
    status,
    history: extras.history?.slice(-60),
    daysLeft: extras.daysLeft,
    lastVerifiedAt: site.lastVerifiedAt,
  }
}
