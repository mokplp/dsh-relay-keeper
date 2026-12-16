/**
 * dsh-relay-keeper （中转站管家 Relay Keeper）— host half.
 *
 * Multi-panel relay-site manager inside DeepSeek Harness: safe panel
 * detection, balance/quota snapshots, check-in status (read-only in
 * P1), and local token-usage aggregation. The plugin never sends
 * inference requests, never injects prompt content, and never switches
 * providers automatically.
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import z from '@deepseek-ai/schemastery'
import { SiteStore, publicSite } from './store.js'
import { probeSite, PANELS } from './detect.js'
import { refreshSite } from './adapters.js'
import { computeStatus, resolveThresholds } from './status.js'
import { aggregateUsage, recordFromEvent } from './usage.js'
import { redactError } from './ssrf.js'

export const name = 'dsh-relay-keeper'

export const Config = z.object({
  enabled: z.boolean().description('Set false to disable the plugin entirely.'),
  dataDir: z.string().description('Plugin data directory. Default $DSH_HOME/relay-keeper.'),
  allowLocalPanels: z.boolean().description('Allow loopback/private panel origins the user explicitly confirms. Default false.'),
})

function log(message) {
  process.stderr.write(`dsh-relay-keeper: ${message}\n`)
}

export function apply(ctx, rawConfig = {}) {
  if (rawConfig.enabled === false) {
    log('disabled by config')
    return
  }
  const dataDir = rawConfig.dataDir
    ?? join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'relay-keeper')
  const store = new SiteStore(dataDir)
  const snapshots = new Map() // siteId -> snapshot
  const failures = new Map() // siteId -> { count, nextAt }
  const inFlight = new Set()

  const thresholds = () => resolveThresholds(store.settings().thresholds)

  // Credentials live in dsh's own store, never in sites.json. Primary
  // address: credentialKey('dsh-relay-keeper', siteId) record namespace
  // (ApiKeyRecord). Fallback: a user-named env-style CredentialRef.
  // The local store is $DSH_HOME-scoped (shared across profiles under
  // the same DSH_HOME), not profile-isolated.
  async function credentialsService() {
    try {
      const credentials = ctx.get?.('credentials', false) ?? ctx.get?.('credentials')
      if (!credentials) return undefined
      const mod = await import('@deepseek-ai/dsh-credentials').catch(() => undefined)
      return { credentials, mod }
    } catch {
      return undefined
    }
  }

  async function resolveSecret(site) {
    try {
      const svc = await credentialsService()
      if (!svc) return undefined
      const { credentials, mod } = svc
      if (mod?.credentialKey && credentials.readRecord) {
        const record = await credentials.readRecord(mod.credentialKey(name, site.id))
        if (record?.kind === 'api-key' && record.key) return record.key
      }
      if (site.credentialRef && credentials.resolve) {
        const ref = mod?.credentialRef ? mod.credentialRef(site.credentialRef) : site.credentialRef
        const hit = await credentials.resolve(ref)
        if (typeof hit === 'string') return hit
        return hit?.value ?? hit?.secret ?? hit?.key
      }
      return undefined
    } catch (err) {
      log(`credential resolve failed for site ${site.id}: ${redactError(err)}`)
      return undefined
    }
  }

  async function hasStoredCredential(site) {
    if (site.credentialRef) return true
    try {
      const svc = await credentialsService()
      if (!svc?.mod?.credentialKey || !svc.credentials.describeRecord) return false
      const info = await svc.credentials.describeRecord(svc.mod.credentialKey(name, site.id))
      return info?.configured === true
    } catch {
      return false
    }
  }

  async function refreshOne(site, { force = false } = {}) {
    if (inFlight.has(site.id)) return snapshots.get(site.id)
    const failure = failures.get(site.id)
    if (!force && failure && Date.now() < failure.nextAt) return snapshots.get(site.id)
    inFlight.add(site.id)
    try {
      const secret = await resolveSecret(site)
      const { snapshot, capabilities, errors } = await refreshSite(site, secret)
      if (errors.length && !snapshot.balance && !snapshot.windows.length) {
        const count = (failure?.count ?? 0) + 1
        const backoff = Math.min(30 * 60 * 1000, 30 * 1000 * 2 ** (count - 1))
        const retryAfter = Math.max(0, ...errors.map((e) => e.retryAfterMs ?? 0))
        failures.set(site.id, { count, nextAt: Date.now() + Math.max(backoff, retryAfter) })
        const previous = snapshots.get(site.id)
        if (previous) {
          previous.stale = true
          previous.lastError = errors[0].error
          return previous
        }
        snapshot.lastError = errors[0].error
      } else {
        failures.delete(site.id)
      }
      snapshot.capabilities = capabilities
      snapshots.set(site.id, snapshot)
      store.update(site.id, { capabilities, lastVerifiedAt: snapshot.fetchedAt })
      return snapshot
    } catch (err) {
      log(`refresh failed for ${site.origin}: ${redactError(err)}`)
      const previous = snapshots.get(site.id)
      if (previous) { previous.stale = true; previous.lastError = redactError(err) }
      return previous
    } finally {
      inFlight.delete(site.id)
    }
  }

  async function statePayload() {
    const t = thresholds()
    const sites = await Promise.all(store.list().map(async (site) => {
      const snapshot = snapshots.get(site.id)
      const pub = publicSite(site, snapshot, snapshot ? computeStatus(snapshot, t) : undefined)
      pub.hasCredential = await hasStoredCredential(site)
      return pub
    }))
    return {
      sites,
      settings: {
        thresholds: t,
        capsuleEnabled: store.settings().capsuleEnabled !== false,
        allowLocalPanels: rawConfig.allowLocalPanels === true,
      },
      panels: PANELS,
    }
  }

  async function usagePayload() {
    const records = []
    let source = 'unavailable'
    try {
      const persistence = ctx.get?.('sessionPersistence', false) ?? ctx.get?.('sessionPersistence')
      if (persistence?.list && persistence?.open) {
        source = 'sessionPersistence'
        const sessions = await persistence.list()
        for (const snap of (sessions ?? []).slice(-200)) {
          const header = snap.header ?? snap
          const sessionId = header.id ?? snap.id ?? snap.sessionId
          if (!sessionId) continue
          try {
            const handle = await persistence.open(sessionId, 'read')
            const result = await handle.read()
            const events = Array.isArray(result) ? result : result?.events ?? []
            // Fork-inherited prefix events belong to the parent session's
            // ledger; counting them here would double-count.
            const inherited = handle.inheritedEventCount ?? 0
            let selection = null
            for (const event of events) {
              if (event?.type === 'model/selection') selection = event.data
              if (typeof event?.seq === 'number' && event.seq < inherited) continue
              const record = recordFromEvent(sessionId, event)
              if (record) {
                records.push({
                  ...record,
                  parentSessionId: record.parentSessionId ?? header.parentSession,
                  model: record.model ?? selection?.model,
                  provider: record.provider ?? selection?.provider,
                })
              }
            }
            await handle.close?.()
          } catch { /* one unreadable session must not sink the page */ }
        }
      }
    } catch (err) {
      log(`usage aggregation unavailable: ${redactError(err)}`)
    }
    return { ...aggregateUsage(records), source, recordCount: records.length }
  }

  // Background refresh: current-ish cadence without hammering panels.
  // Client-driven refresh (popover 30s / dashboard 60s) layers on top.
  const sweep = setInterval(() => {
    for (const site of store.list()) void refreshOne(site)
  }, 5 * 60 * 1000)
  sweep.unref?.()
  const warmup = setTimeout(() => {
    for (const site of store.list()) void refreshOne(site)
  }, 5000)
  warmup.unref?.()
  ctx.effect?.(() => () => { clearInterval(sweep); clearTimeout(warmup) })

  ctx.inject?.(['webServer'], (hostCtx) => {
    const json = (response, status, body) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify(body))
    }
    const readBody = (request) => new Promise((resolve, reject) => {
      const chunks = []
      let size = 0
      request.on('data', (chunk) => {
        size += chunk.length
        if (size > 64 * 1024) { reject(new Error('body too large')); request.destroy(); return }
        chunks.push(chunk)
      })
      request.on('end', () => {
        try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}) }
        catch (err) { reject(err) }
      })
      request.on('error', reject)
    })
    const guard = (request, response) => {
      if (request.method !== 'GET' && request.headers['x-dsh-relay-keeper'] !== '1') {
        json(response, 403, { error: 'missing x-dsh-relay-keeper header' })
        return false
      }
      return true
    }
    const handle = (fn) => async (request, response) => {
      if (!guard(request, response)) return
      try {
        json(response, 200, await fn(request))
      } catch (err) {
        const status = err?.name === 'SsrfError' ? 400 : 500
        json(response, status, { error: redactError(err), code: err?.code })
      }
    }

    const routes = [
      ['/dsh-relay-keeper/state', handle(async () => statePayload())],
      ['/dsh-relay-keeper/usage', handle(async () => usagePayload())],
      ['/dsh-relay-keeper/detect', handle(async (request) => {
        const body = await readBody(request)
        const allowLocal = rawConfig.allowLocalPanels === true && body.allowLocal === true
        return probeSite(String(body.url ?? ''), { allowLocal })
      })],
      ['/dsh-relay-keeper/sites', handle(async (request) => {
        const body = await readBody(request)
        if (body.action === 'remove') {
          snapshots.delete(body.id)
          const removed = store.remove(body.id)
          // Deleting a site also deletes its stored key record.
          try {
            const svc = await credentialsService()
            if (svc?.mod?.credentialKey && svc.credentials.deleteRecord) {
              await svc.credentials.deleteRecord(svc.mod.credentialKey(name, body.id))
            }
          } catch { /* record may not exist */ }
          return { ok: removed, ...(await statePayload()) }
        }
        if (body.action === 'update') {
          const patch = {}
          for (const key of ['name', 'providerRoute', 'credentialRef', 'panel', 'family', 'panelLabel']) {
            if (body[key] !== undefined) patch[key] = body[key]
          }
          const site = store.update(body.id, patch)
          if (site) await refreshOne(site, { force: true })
          return statePayload()
        }
        // add: re-probe server-side; never trust client-supplied verdicts.
        const allowLocal = rawConfig.allowLocalPanels === true && body.allowLocal === true
        const detected = await probeSite(String(body.url ?? ''), { allowLocal })
        const panel = body.panelOverride && PANELS[body.panelOverride] ? body.panelOverride : detected.panel
        const site = store.add({
          name: String(body.name || detected.siteName || detected.hostname),
          origin: detected.origin,
          panel,
          family: panel ? PANELS[panel].family : detected.family,
          panelLabel: panel ? PANELS[panel].label : detected.panelLabel,
          confidence: detected.confidence,
          evidence: detected.evidence,
          version: detected.version,
          apiBaseUrl: detected.apiBaseUrl,
          quotaPerUnit: detected.quotaPerUnit,
          currency: detected.currency,
          checkinEnabled: detected.checkinEnabled,
          announcement: detected.announcement,
          providerRoute: String(body.providerRoute ?? ''),
          credentialRef: String(body.credentialRef ?? ''),
          allowLocal,
        })
        await refreshOne(site, { force: true })
        return statePayload()
      })],
      ['/dsh-relay-keeper/refresh', handle(async (request) => {
        const body = await readBody(request).catch(() => ({}))
        const targets = body.id ? [store.get(body.id)].filter(Boolean) : store.list()
        await Promise.all(targets.map((site) => refreshOne(site, { force: body.force === true })))
        return statePayload()
      })],
      ['/dsh-relay-keeper/settings', handle(async (request) => {
        const body = await readBody(request)
        const settings = { ...store.settings() }
        if (body.thresholds) settings.thresholds = body.thresholds
        if (body.capsuleEnabled !== undefined) settings.capsuleEnabled = body.capsuleEnabled === true
        store.saveSettings(settings)
        return statePayload()
      })],
      // Write/clear a site's inference key in the dsh credential store
      // under credentialKey('dsh-relay-keeper', siteId). The value is
      // never echoed back, logged, or written to sites.json.
      ['/dsh-relay-keeper/credential', handle(async (request) => {
        const body = await readBody(request)
        const site = store.get(body.id)
        if (!site) throw new Error('unknown site')
        const svc = await credentialsService()
        if (!svc?.mod?.credentialKey) throw new Error('credentials service unavailable')
        const key = svc.mod.credentialKey(name, site.id)
        if (body.clear === true) {
          await svc.credentials.deleteRecord(key)
        } else {
          const value = String(body.key ?? '').trim()
          if (!value) throw new Error('empty key')
          await svc.credentials.modifyRecord(key, async () => ({ kind: 'api-key', key: value }))
          await refreshOne(site, { force: true })
        }
        return statePayload()
      })],
    ]
    for (const [path, handler] of routes) {
      hostCtx.effect(() => hostCtx.webServer.register({ kind: 'exact', path, handler }),
        `dsh-relay-keeper: ${path}`)
    }
  })

  log(`ready; ${store.list().length} site(s) registered`)
  return { store, refreshOne, statePayload }
}
