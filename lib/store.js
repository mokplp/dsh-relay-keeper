/**
 * Site registry persistence. Stores site metadata and credential
 * REFERENCES only — never secret values, never passwords. Secret values
 * live in the dsh credential store under
 * credentialKey('dsh-relay-keeper', siteId); that store is
 * $DSH_HOME-scoped (shared across profiles under one DSH_HOME), not
 * profile-isolated. This file lives in the plugin data dir
 * ($DSH_HOME/relay-keeper), mode 0600, atomic tmp+rename writes.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const SECRET_SHAPE = /\bsk-[A-Za-z0-9_-]{12,}\b/

export class SiteStore {
  constructor(dataDir) {
    this.dataDir = dataDir
    this.path = join(dataDir, 'sites.json')
    this.state = { version: 1, sites: [], settings: {} }
    this.load()
  }

  load() {
    try {
      if (existsSync(this.path)) {
        const parsed = JSON.parse(readFileSync(this.path, 'utf8'))
        if (parsed && Array.isArray(parsed.sites)) this.state = parsed
      }
    } catch {
      // Corrupt registry: start empty rather than crash the host; the
      // original file is left untouched for manual recovery.
      this.state = { version: 1, sites: [], settings: {} }
    }
    return this.state
  }

  save() {
    const text = JSON.stringify(this.state, null, 2)
    if (SECRET_SHAPE.test(text)) {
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

  add(site) {
    const record = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      providerRoute: '',
      credentialRef: '',
      allowLocal: false,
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
}

/** Public projection: everything the client may see (no refs' values). */
export function publicSite(site, snapshot, status) {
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
    hasCredential: Boolean(site.credentialRef),
    allowLocal: site.allowLocal === true,
    capabilities: snapshot?.capabilities ?? site.capabilities ?? {},
    snapshot: snapshot ? stripSnapshot(snapshot) : undefined,
    status,
    lastVerifiedAt: site.lastVerifiedAt,
  }
}

function stripSnapshot(snapshot) {
  const { models, ...rest } = snapshot
  return { ...rest, modelCount: Array.isArray(models) ? models.length : undefined, models: models?.slice(0, 200) }
}
