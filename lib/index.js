/**
 * dsh-relay-keeper （中转站管家 Relay Keeper）— host half.
 *
 * Multi-panel relay-site manager inside DeepSeek Harness: safe panel
 * detection, balance/quota snapshots, account-token channel, All API
 * Hub backup import, check-in status, and local token-usage
 * aggregation. The plugin never sends inference requests, never
 * injects prompt content, and never switches providers automatically.
 *
 * Secret isolation (user hard requirement): inference keys and account
 * credentials live only in the dsh credential store and host memory.
 * No route returns secret values, no agent tool exposes them, nothing
 * secret enters prompts/context, UI only sees hasCredential booleans,
 * and logs/diagnostics are redacted. Passwords are used in memory for
 * one login exchange and never persisted. Residual risk: an agent
 * with unrestricted file access could read $DSH_HOME/.credentials.yaml
 * directly — deny that path in the dsh sandbox (see README).
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import z from '@deepseek-ai/schemastery'
import { SiteStore, publicSite, estimateDaysLeft } from './store.js'
import { probeSite, PANELS } from './detect.js'
import { refreshSite } from './adapters.js'
import { fetchAccountSnapshot, loginAccount } from './account.js'
import { parseAllApiHubBackup, previewEntries } from './import.js'
import { computeStatus, resolveThresholds } from './status.js'
import { aggregateUsage, recordFromEvent } from './usage.js'
import { makePriceResolver, costOfUsage } from './pricing.js'
import { redactError } from './ssrf.js'
import { credentialSegment, credentialSegments, accountCredentialSegment } from './credentials.js'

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
  const pendingImports = new Map() // importId -> { entries, expiresAt } (secrets in memory only)

  // Restore last snapshots so the capsule has data right after restart.
  for (const site of store.list()) {
    if (site.lastSnapshot) snapshots.set(site.id, { ...site.lastSnapshot, stale: true })
  }

  const thresholds = () => resolveThresholds(store.settings().thresholds)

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

  async function readCredentialRecord(segment) {
    const svc = await credentialsService()
    if (!svc?.mod?.credentialKey || !svc.credentials.readRecord) return undefined
    const record = await svc.credentials.readRecord(svc.mod.credentialKey(name, segment))
    return record?.kind === 'api-key' && record.key ? record.key : undefined
  }

  async function writeCredentialRecord(segment, value) {
    const svc = await credentialsService()
    if (!svc?.mod?.credentialKey) throw new Error('credentials service unavailable')
    await svc.credentials.modifyRecord(
      svc.mod.credentialKey(name, segment),
      async () => ({ kind: 'api-key', key: value }),
    )
  }

  async function deleteCredentialRecord(segment) {
    try {
      const svc = await credentialsService()
      if (svc?.mod?.credentialKey && svc.credentials.deleteRecord) {
        await svc.credentials.deleteRecord(svc.mod.credentialKey(name, segment))
      }
    } catch { /* record may not exist */ }
  }

  async function hasCredentialRecord(segment) {
    try {
      const svc = await credentialsService()
      if (!svc?.mod?.credentialKey || !svc.credentials.describeRecord) return false
      const info = await svc.credentials.describeRecord(svc.mod.credentialKey(name, segment))
      return info?.configured === true
    } catch {
      return false
    }
  }

  /** Inference key, host-side only. */
  async function resolveSecret(site) {
    try {
      for (const segment of credentialSegments(site.id)) {
        const value = await readCredentialRecord(segment)
        if (value) return value
      }
      return undefined
    } catch (err) {
      log(`credential resolve failed for site ${site.id}: ${redactError(err)}`)
      return undefined
    }
  }

  /** Account credential object, host-side only. */
  async function resolveAccount(site) {
    try {
      const raw = await readCredentialRecord(accountCredentialSegment(site.id))
      if (!raw) return undefined
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' ? parsed : undefined
    } catch {
      return undefined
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

      // Account channel: total balance / check-in / announcements the
      // inference key cannot see. Account balance wins when present.
      const account = await resolveAccount(site)
      if (account) {
        try {
          const acct = await fetchAccountSnapshot(site, account)
          if (acct.balance) snapshot.balance = acct.balance
          if (acct.usedTotal !== undefined) snapshot.usedTotal = acct.usedTotal
          if (acct.username) snapshot.username = acct.username
          if (acct.checkin) snapshot.checkin = acct.checkin
          if (acct.announcements?.length) snapshot.announcements = acct.announcements
          Object.assign(capabilities, acct.capabilities ?? {})
          errors.push(...(acct.errors ?? []))
          if (acct.rotatedAccount) {
            await writeCredentialRecord(
              accountCredentialSegment(site.id), JSON.stringify(acct.rotatedAccount),
            ).catch(() => {})
          }
        } catch (err) {
          errors.push({ capability: 'balance', error: redactError(err) })
        }
      }

      if (errors.length && !snapshot.balance && !snapshot.windows.length) {
        const count = (failure?.count ?? 0) + 1
        const backoff = Math.min(30 * 60 * 1000, 30 * 1000 * 2 ** (count - 1))
        const retryAfter = Math.max(0, ...errors.map((e) => e.retryAfterMs ?? 0))
        failures.set(site.id, { count, nextAt: Date.now() + Math.max(backoff, retryAfter) })
        const previous = snapshots.get(site.id)
        if (previous?.balance || previous?.windows?.length) {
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
      const patch = { capabilities, lastVerifiedAt: snapshot.fetchedAt }
      if (snapshot.balance || snapshot.windows.length) {
        const { models, ...persist } = snapshot
        patch.lastSnapshot = persist
      }
      store.update(site.id, patch)
      if (snapshot.balance) {
        store.recordHistory(site.id, {
          at: snapshot.fetchedAt,
          amount: snapshot.balance.amount,
          currency: snapshot.balance.currency,
        })
      }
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
      const history = store.history(site.id)
      const pub = publicSite(site, snapshot, snapshot ? computeStatus(snapshot, t) : undefined, {
        history,
        daysLeft: estimateDaysLeft(history, snapshot?.balance?.amount),
      })
      pub.hasCredential = false
      for (const segment of credentialSegments(site.id)) {
        if (await hasCredentialRecord(segment)) { pub.hasCredential = true; break }
      }
      pub.hasAccountCredential = await hasCredentialRecord(accountCredentialSegment(site.id))
      return pub
    }))
    sites.sort((a, b) => Number(b.pinned) - Number(a.pinned))
    return {
      sites,
      settings: {
        thresholds: t,
        capsuleEnabled: store.settings().capsuleEnabled !== false,
        budgetMonthlyTokens: store.settings().budgetMonthlyTokens ?? null,
        modelPrices: store.settings().modelPrices ?? {},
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
    const siteByProvider = {}
    for (const site of store.list()) {
      if (site.providerRoute) siteByProvider[site.providerRoute] = site.id
    }
    const priceFor = makePriceResolver({
      sites: store.list().map((site) => ({
        providerRoute: site.providerRoute,
        currency: site.currency ?? snapshots.get(site.id)?.balance?.currency,
        models: snapshots.get(site.id)?.models ?? [],
      })),
      overrides: store.settings().modelPrices ?? {},
    })
    const now = new Date()
    const period = (rangeDays) => aggregateUsage(records, { rangeDays, siteByProvider, priceFor, now })
    const last = [...records].filter((r) => r.usage)
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))[0]
    const lastPrice = last ? priceFor(last.model, last.provider) : undefined
    return {
      ...period(14),
      periods: {
        today: period(1),
        week: period(7),
        month: period(now.getDate()),
      },
      lastRecord: last ? {
        at: last.at, model: last.model, provider: last.provider,
        usage: last.usage,
        cost: costOfUsage(last.usage, lastPrice),
        costCurrency: lastPrice?.currency,
        price: lastPrice,
      } : undefined,
      modelPrices: store.settings().modelPrices ?? {},
      source,
      recordCount: records.length,
    }
  }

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
    const readBody = (request, maxBytes = 64 * 1024) => new Promise((resolve, reject) => {
      const chunks = []
      let size = 0
      request.on('data', (chunk) => {
        size += chunk.length
        if (size > maxBytes) { reject(new Error('body too large')); request.destroy(); return }
        chunks.push(chunk)
      })
      request.on('end', () => {
        try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}) }
        catch (err) { reject(err) }
      })
      request.on('error', reject)
    })

    // Route guard: method whitelist per route, custom header on writes
    // (CSRF), and same-origin Origin check when the browser sends one.
    // Host webServer auth (login state) applies on top of this.
    const guard = (request, response, method) => {
      if (request.method !== method) {
        json(response, 405, { error: 'method not allowed' })
        return false
      }
      const origin = request.headers.origin
      if (origin) {
        try {
          if (new URL(origin).host !== request.headers.host) {
            json(response, 403, { error: 'cross-origin request refused' })
            return false
          }
        } catch {
          json(response, 403, { error: 'bad origin' })
          return false
        }
      }
      if (method !== 'GET' && request.headers['x-dsh-relay-keeper'] !== '1') {
        json(response, 403, { error: 'missing x-dsh-relay-keeper header' })
        return false
      }
      return true
    }
    const handle = (method, fn) => async (request, response) => {
      if (!guard(request, response, method)) return
      try {
        json(response, 200, await fn(request))
      } catch (err) {
        const status = err?.name === 'SsrfError' || err?.code ? 400 : 500
        json(response, status, { error: redactError(err), code: err?.code })
      }
    }

    async function addSiteFromDetection(detected, body, allowLocal) {
      const panel = body.panelOverride && PANELS[body.panelOverride] ? body.panelOverride : detected.panel
      return store.add({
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
        tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
        accountUserId: body.accountUserId ? String(body.accountUserId) : undefined,
        username: body.username ? String(body.username) : undefined,
        allowLocal,
      })
    }

    const routes = [
      ['/dsh-relay-keeper/state', handle('GET', async () => statePayload())],
      ['/dsh-relay-keeper/usage', handle('GET', async () => usagePayload())],
      ['/dsh-relay-keeper/detect', handle('POST', async (request) => {
        const body = await readBody(request)
        const allowLocal = rawConfig.allowLocalPanels === true && body.allowLocal === true
        return probeSite(String(body.url ?? ''), { allowLocal })
      })],
      ['/dsh-relay-keeper/sites', handle('POST', async (request) => {
        const body = await readBody(request)
        if (body.action === 'remove') {
          snapshots.delete(body.id)
          const removed = store.remove(body.id)
          for (const segment of credentialSegments(body.id)) await deleteCredentialRecord(segment)
          await deleteCredentialRecord(accountCredentialSegment(body.id))
          return { ok: removed, ...(await statePayload()) }
        }
        if (body.action === 'update') {
          const site = store.get(body.id)
          if (!site) throw new Error('unknown site')
          const patch = {}
          if (typeof body.name === 'string') patch.name = body.name
          if (typeof body.providerRoute === 'string') patch.providerRoute = body.providerRoute
          if (Array.isArray(body.tags)) patch.tags = body.tags.map(String)
          if (typeof body.pinned === 'boolean') patch.pinned = body.pinned
          if (body.budget === null || (body.budget && typeof body.budget === 'object')) patch.budget = body.budget
          if (body.panelOverride && PANELS[body.panelOverride]) {
            patch.panel = body.panelOverride
            patch.family = PANELS[body.panelOverride].family
            patch.panelLabel = PANELS[body.panelOverride].label
            patch.capabilities = {}
          }
          const updated = store.update(body.id, patch)
          if (updated) await refreshOne(updated, { force: true })
          return statePayload()
        }
        const allowLocal = rawConfig.allowLocalPanels === true && body.allowLocal === true
        const detected = await probeSite(String(body.url ?? ''), { allowLocal })
        const site = await addSiteFromDetection(detected, body, allowLocal)
        await refreshOne(site, { force: true })
        return { addedSiteId: site.id, ...(await statePayload()) }
      })],
      ['/dsh-relay-keeper/refresh', handle('POST', async (request) => {
        const body = await readBody(request).catch(() => ({}))
        const targets = body.id ? [store.get(body.id)].filter(Boolean) : store.list()
        await Promise.all(targets.map((site) => refreshOne(site, { force: body.force === true })))
        return statePayload()
      })],
      ['/dsh-relay-keeper/settings', handle('POST', async (request) => {
        const body = await readBody(request)
        const settings = { ...store.settings() }
        if (body.thresholds) settings.thresholds = body.thresholds
        if (body.capsuleEnabled !== undefined) settings.capsuleEnabled = body.capsuleEnabled === true
        if (body.modelPrices && typeof body.modelPrices === 'object') {
          const clean = {}
          for (const [model, raw] of Object.entries(body.modelPrices).slice(0, 200)) {
            if (!raw || typeof raw !== 'object') continue
            const entry = {}
            for (const key of ['input', 'output', 'cacheRead', 'cacheWrite']) {
              const v = Number(raw[key])
              if (Number.isFinite(v) && v >= 0) entry[key] = v
            }
            if (entry.input === undefined && entry.output === undefined) continue
            entry.currency = typeof raw.currency === 'string' ? raw.currency.slice(0, 8) : 'USD'
            clean[String(model).slice(0, 200)] = entry
          }
          settings.modelPrices = clean
        }
        if (body.budgetMonthlyTokens !== undefined) {
          settings.budgetMonthlyTokens = Number.isFinite(body.budgetMonthlyTokens) && body.budgetMonthlyTokens > 0
            ? body.budgetMonthlyTokens : null
        }
        store.saveSettings(settings)
        return statePayload()
      })],
      // Inference key write/clear. Value never echoed back or logged.
      ['/dsh-relay-keeper/credential', handle('POST', async (request) => {
        const body = await readBody(request)
        const site = store.get(body.id)
        if (!site) throw new Error('unknown site')
        if (body.clear === true) {
          for (const segment of credentialSegments(site.id)) await deleteCredentialRecord(segment)
        } else {
          const value = String(body.key ?? '').trim()
          if (!value) throw new Error('empty key')
          await writeCredentialRecord(credentialSegment(site.id), value)
          if (site.authKind === 'none') store.update(site.id, { authKind: 'inference-key' })
          await refreshOne(site, { force: true })
        }
        return statePayload()
      })],
      // Account credential: system access token (+ user id) pasted by
      // the user, or cleared. Stored apart from the inference key.
      ['/dsh-relay-keeper/account', handle('POST', async (request) => {
        const body = await readBody(request)
        const site = store.get(body.id)
        if (!site) throw new Error('unknown site')
        if (body.clear === true) {
          await deleteCredentialRecord(accountCredentialSegment(site.id))
          store.update(site.id, { authKind: 'inference-key' })
        } else {
          const token = String(body.token ?? '').trim()
          if (!token) throw new Error('empty token')
          const account = {
            kind: 'access-token',
            token,
            userId: body.userId ? String(body.userId) : site.accountUserId,
          }
          await writeCredentialRecord(accountCredentialSegment(site.id), JSON.stringify(account))
          store.update(site.id, {
            authKind: 'account-token',
            accountUserId: account.userId,
          })
          await refreshOne(site, { force: true })
        }
        return statePayload()
      })],
      // Password login: password lives only in this request's memory,
      // exchanged for a session/refresh credential; never persisted.
      ['/dsh-relay-keeper/login', handle('POST', async (request) => {
        const body = await readBody(request)
        const site = store.get(body.id)
        if (!site) throw new Error('unknown site')
        const result = await loginAccount(site, {
          username: String(body.username ?? ''),
          email: String(body.email ?? body.username ?? ''),
          password: String(body.password ?? ''),
        })
        await writeCredentialRecord(accountCredentialSegment(site.id), JSON.stringify(result.account))
        store.update(site.id, {
          authKind: 'account-session',
          accountUserId: result.account.userId ?? site.accountUserId,
          username: result.username ?? site.username,
        })
        await refreshOne(site, { force: true })
        return statePayload()
      })],
      // All API Hub backup import, two steps: preview (secrets stay in
      // host memory, response is redacted) then confirm by importId.
      ['/dsh-relay-keeper/import/preview', handle('POST', async (request) => {
        const body = await readBody(request, 8 * 1024 * 1024)
        const parsed = await parseAllApiHubBackup(body.content ?? '', {
          password: body.password ? String(body.password) : undefined,
        })
        const existing = new Set(store.list().map((s) => `${s.origin}|${s.accountUserId ?? s.username ?? s.name}`))
        const entries = previewEntries(parsed.entries).map((entry, i) => ({
          ...entry,
          index: i,
          duplicate: existing.has(parsed.entries[i].dedupeKey),
        }))
        const importId = randomUUID()
        pendingImports.set(importId, { entries: parsed.entries, expiresAt: Date.now() + 10 * 60 * 1000 })
        return { importId, version: parsed.version, entries, warnings: parsed.warnings }
      })],
      ['/dsh-relay-keeper/import/confirm', handle('POST', async (request) => {
        const body = await readBody(request)
        const pending = pendingImports.get(body.importId)
        if (!pending || pending.expiresAt < Date.now()) {
          pendingImports.delete(body.importId)
          throw new Error('导入预览已过期，请重新选择文件')
        }
        pendingImports.delete(body.importId)
        const selected = new Set(Array.isArray(body.indexes) ? body.indexes : pending.entries.map((_, i) => i))
        const report = { imported: 0, skipped: 0, warnings: [] }
        for (const [i, entry] of pending.entries.entries()) {
          if (!selected.has(i)) { report.skipped += 1; continue }
          try {
            const detected = await probeSite(entry.origin, {}).catch(() => null)
            const panel = entry.panelHint && PANELS[entry.panelHint]
              ? entry.panelHint : detected?.panel
            const site = store.add({
              name: entry.name,
              origin: entry.origin,
              panel,
              family: panel ? PANELS[panel].family : detected?.family ?? 'custom',
              panelLabel: panel ? PANELS[panel].label : detected?.panelLabel ?? '自研/未知',
              confidence: detected?.confidence ?? 'low',
              evidence: detected?.evidence ?? [],
              version: detected?.version,
              apiBaseUrl: detected?.apiBaseUrl,
              quotaPerUnit: detected?.quotaPerUnit,
              currency: detected?.currency,
              checkinEnabled: detected?.checkinEnabled,
              announcement: detected?.announcement,
              tags: entry.tags ?? [],
              accountUserId: entry.accountUserId,
              username: entry.username,
              authKind: entry.secrets?.accessToken || entry.secrets?.cookie || entry.secrets?.refreshToken
                ? 'account-token' : entry.secrets?.apiKey ? 'inference-key' : 'none',
            })
            if (entry.secrets?.apiKey) {
              await writeCredentialRecord(credentialSegment(site.id), entry.secrets.apiKey)
            }
            const account = entry.secrets?.accessToken
              ? { kind: 'access-token', token: entry.secrets.accessToken, userId: entry.accountUserId }
              : entry.secrets?.cookie
                ? { kind: 'cookie', cookie: entry.secrets.cookie, userId: entry.accountUserId }
                : entry.secrets?.refreshToken
                  ? { kind: 'refresh', refreshToken: entry.secrets.refreshToken, userId: entry.accountUserId }
                  : undefined
            if (account) {
              await writeCredentialRecord(accountCredentialSegment(site.id), JSON.stringify(account))
            }
            // Login passwords from the backup are deliberately NOT
            // imported or stored; user re-logs-in if ever needed.
            report.imported += 1
            void refreshOne(site, { force: true })
          } catch (err) {
            report.skipped += 1
            report.warnings.push(`${entry.name}: ${redactError(err)}`)
          }
        }
        return { report, ...(await statePayload()) }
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
