import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { classifyIp, normalizeSiteUrl, assertOriginAllowed, safeFetch, redactError } from '../lib/ssrf.js'
import { classifyProbe, probeSite } from '../lib/detect.js'
import { windowVerdict, balanceVerdict, computeStatus } from '../lib/status.js'
import { parseOneApiTokenUsage, parseSub2Usage, parseOneApiPricing, refreshSite } from '../lib/adapters.js'
import { aggregateUsage } from '../lib/usage.js'
import { credentialSegment, credentialSegments, legacyCredentialSegment } from '../lib/credentials.js'

// ---------- SSRF ----------
test('classifyIp refuses non-public ranges', () => {
  assert.equal(classifyIp('127.0.0.1'), 'loopback')
  assert.equal(classifyIp('10.0.0.5'), 'private')
  assert.equal(classifyIp('172.16.1.1'), 'private')
  assert.equal(classifyIp('192.168.1.1'), 'private')
  assert.equal(classifyIp('169.254.169.254'), 'metadata')
  assert.equal(classifyIp('100.64.0.1'), 'cgnat')
  assert.equal(classifyIp('8.8.8.8'), 'public')
  assert.equal(classifyIp('::1'), 'loopback')
  assert.equal(classifyIp('fd00::1'), 'private')
  assert.equal(classifyIp('fe80::1'), 'link-local')
  assert.equal(classifyIp('::ffff:127.0.0.1'), 'loopback')
  assert.equal(classifyIp('2606:4700:4700::1111'), 'public')
})

test('normalizeSiteUrl strips query/credentials handling', () => {
  const site = normalizeSiteUrl('jarvisai.to/usage?k=secret')
  assert.equal(site.origin, 'https://jarvisai.to')
  assert.equal(site.inputPath, '/usage')
  assert.throws(() => normalizeSiteUrl('https://user:pass@example.com'), /embedded credentials/)
  assert.throws(() => normalizeSiteUrl('ftp://example.com'), /Unsupported scheme/)
  assert.throws(() => normalizeSiteUrl('https://metadata.google.internal'), /metadata/)
})

test('assertOriginAllowed blocks private DNS answers and plain http', async () => {
  const site = normalizeSiteUrl('https://evil.example.com')
  await assert.rejects(
    assertOriginAllowed(site, { resolve: async () => ['10.1.2.3'] }),
    /private/)
  await assert.rejects(
    assertOriginAllowed(normalizeSiteUrl('http://example.com'), { resolve: async () => ['8.8.8.8'] }),
    /Only https/)
  const ok = await assertOriginAllowed(site, { resolve: async () => ['8.8.8.8'] })
  assert.deepEqual(ok.addresses, ['8.8.8.8'])
})

test('redactError strips keys and query strings', () => {
  const out = redactError(new Error('fetch https://x.example.com/a?key=sk-abcdefgh123456 failed Bearer abcdef'))
  assert.ok(!out.includes('abcdefgh123456'))
  assert.ok(!out.includes('?key='))
})

// ---------- status ----------
test('window verdict thresholds: >35 green, 10-35 yellow, <10 red', () => {
  const v = (remaining) => windowVerdict({ label: 'w', remaining, limit: 100 }).level
  assert.equal(v(86), 'ok')
  assert.equal(v(35.1), 'ok')
  assert.equal(v(35), 'low')
  assert.equal(v(10), 'low')
  assert.equal(v(9.9), 'critical')
  assert.equal(v(0), 'exhausted')
  assert.equal(windowVerdict({ label: 'w', remaining: 5 }).level, 'unknown')
})

test('balance verdict absolute lines', () => {
  assert.equal(balanceVerdict({ amount: 0.5, currency: 'CNY' }).level, 'critical')
  assert.equal(balanceVerdict({ amount: 3, currency: 'CNY' }).level, 'low')
  assert.equal(balanceVerdict({ amount: 45, currency: 'CNY' }).level, 'ok')
  assert.equal(balanceVerdict({ amount: 0.1, currency: 'USD' }).level, 'critical')
  assert.equal(balanceVerdict({ amount: 299.61, currency: 'USD' }).level, 'ok')
  assert.equal(balanceVerdict({ amount: 10, currency: 'credits' }).level, 'unknown')
})

test('computeStatus: tightest window wins, unknown never zero', () => {
  const s = computeStatus({
    windows: [
      { label: 'day', remaining: 90, limit: 100 },
      { label: 'week', remaining: 5, limit: 100 },
    ],
    balance: { amount: 100, currency: 'USD' },
  })
  assert.equal(s.level, 'critical')
  assert.equal(s.tightestLabel, 'week')
  assert.equal(computeStatus({ windows: [] }).level, 'unknown')
})

// ---------- detection fixtures ----------
const statusJson = (data) => ({ httpStatus: 200, json: { success: true, data } })

test('detect New API by header and by fields', () => {
  const byHeader = classifyProbe({
    hostname: 'a.example.com',
    status: { ...statusJson({ system_name: 'X', quota_per_unit: 500000 }), headers: { 'x-new-api-version': 'v1.0.0' } },
    sub2Settings: { httpStatus: 404 },
    home: { httpStatus: 200, text: '<html></html>' },
  })
  assert.equal(byHeader.panel, 'new-api')
  assert.equal(byHeader.confidence, 'high')

  const byFields = classifyProbe({
    hostname: 'b.example.com',
    status: statusJson({
      system_name: '91Token', quota_per_unit: 500000, quota_display_type: 'CNY',
      HeaderNavModules: '{}', checkin_enabled: true, linuxdo_oauth: false,
    }),
    sub2Settings: { httpStatus: 404 },
    home: { httpStatus: 200, text: '© New API' },
  })
  assert.equal(byFields.panel, 'new-api')
  assert.equal(byFields.currency, 'CNY')
  assert.equal(byFields.checkinEnabled, true)
})

test('detect Sub2API, One API, family fallback, custom, anyrouter', () => {
  const sub2 = classifyProbe({
    hostname: 'jarvisai.to',
    status: { httpStatus: 404 },
    sub2Settings: {
      httpStatus: 200,
      json: { code: 0, data: { site_name: '贾维斯公益站', api_base_url: 'https://jarvisai.to/v1', version: '0.2.29', subscription_enabled: true } },
    },
    home: { httpStatus: 200, text: '' },
  })
  assert.equal(sub2.panel, 'sub2api')
  assert.equal(sub2.apiBaseUrl, 'https://jarvisai.to/v1')

  const oneApi = classifyProbe({
    hostname: 'old.example.com',
    status: statusJson({ system_name: 'Old', quota_per_unit: 500000, version: '0.6.0' }),
    sub2Settings: { httpStatus: 404 },
    home: { httpStatus: 200, text: '' },
  })
  assert.equal(oneApi.panel, 'one-api')

  const family = classifyProbe({
    hostname: 'fork.example.com',
    status: statusJson({ system_name: 'Fork', quota_per_unit: 500000, some_custom_field: 1 }),
    sub2Settings: { httpStatus: 404 },
    home: { httpStatus: 200, text: '' },
  })
  assert.equal(family.panel, 'one-api') // thin envelope leans One API, medium confidence
  assert.equal(family.confidence, 'medium')

  const custom = classifyProbe({
    hostname: 'llmlux.com',
    status: { httpStatus: 404 },
    sub2Settings: { httpStatus: 404 },
    home: { httpStatus: 200, text: '<html>workbench</html>' },
  })
  assert.equal(custom.panel, 'custom')

  const anyrouter = classifyProbe({ hostname: 'anyrouter.top', status: { httpStatus: 200 }, sub2Settings: {}, home: {} })
  assert.equal(anyrouter.panel, 'anyrouter')
})

test('detect Veloera / OneHub / DoneHub weak signals stay medium', () => {
  const veloera = classifyProbe({
    hostname: 'v.example.com',
    status: statusJson({ system_name: 'Veloera', quota_per_unit: 500000, HeaderNavModules: '{}', quota_display_type: 'USD' }),
    sub2Settings: { httpStatus: 404 },
    home: { httpStatus: 200, text: 'Veloera' },
  })
  assert.equal(veloera.panel, 'veloera')
  assert.equal(veloera.confidence, 'medium')

  const doneHub = classifyProbe({
    hostname: 'd.example.com',
    status: { httpStatus: 404 },
    sub2Settings: { httpStatus: 404 },
    home: { httpStatus: 200, text: 'DoneHub console' },
  })
  assert.equal(doneHub.panel, 'done-hub')
})

// ---------- adapters ----------
test('parse One API token usage with unit conversion', () => {
  const parsed = parseOneApiTokenUsage({
    code: true,
    data: { total_granted: 50000000, total_used: 1000000, total_available: 49000000, unlimited_quota: false },
  }, 500000)
  assert.equal(parsed.windows[0].remaining, 98)
  assert.equal(parsed.windows[0].limit, 100)
  assert.equal(parsed.balance.amount, 98)
  assert.equal(parsed.balance.currency, 'credits') // no display type known
})

test('One API balance currency follows quota_display_type', () => {
  const body = {
    code: true,
    data: {
      total_granted: 500000, total_used: 0, total_available: 500000, unlimited_quota: false,
      user_quota: { total_available: 2590000 },
    },
  }
  const usd = parseOneApiTokenUsage(body, 500000, 'USD')
  assert.equal(usd.balance.amount, 5.18)
  assert.equal(usd.balance.currency, 'USD')
  assert.equal(usd.windows[0].unit, 'USD')
  assert.equal(parseOneApiTokenUsage(body, 500000, 'CNY').balance.currency, 'CNY')
  // TOKENS/CUSTOM/unknown display types must not invent a currency.
  assert.equal(parseOneApiTokenUsage(body, 500000, 'TOKENS').balance.currency, 'credits')
  assert.equal(parseOneApiTokenUsage(body, 500000, 'CUSTOM').balance.currency, 'credits')
})

test('parse Sub2API usage shapes', () => {
  const parsed = parseSub2Usage({
    balance: 299.61,
    quota: { limit: 100, used: 0.39, remaining: 99.61 },
    subscription: { daily_usage: 14, daily_limit: 100, expires_at: '2027-01-01' },
    usage: { today: { requests: 5, tokens: 58140, cost: 0.3883 }, total: { requests: 50 } },
  })
  assert.equal(parsed.balance.amount, 299.61)
  assert.equal(parsed.windows.length, 2)
  assert.equal(parsed.todayUsage.cost, 0.3883)
})

test('parse pricing rows', () => {
  const models = parseOneApiPricing({ data: [{ model_name: 'gpt-x', model_ratio: 5, completion_ratio: 5 }] })
  assert.equal(models[0].name, 'gpt-x')
  assert.equal(models[0].inputRatio, 5)
})

// ---------- fake panel server end-to-end ----------
function fakePanel(handler) {
  return new Promise((resolve) => {
    const server = createServer(handler)
    server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` }))
  })
}

test('probe + refresh against fake New API panel (local exception)', async () => {
  const { server, origin } = await fakePanel((req, res) => {
    res.setHeader('content-type', 'application/json')
    if (req.url === '/api/status') {
      res.setHeader('x-new-api-version', 'v1.0.0')
      return res.end(JSON.stringify({
        success: true,
        data: { system_name: 'Fake', quota_per_unit: 500000, quota_display_type: 'USD', checkin_enabled: true, HeaderNavModules: '{}' },
      }))
    }
    if (req.url === '/api/pricing') {
      return res.end(JSON.stringify({ data: [{ model_name: 'gpt-x', model_ratio: 5, completion_ratio: 5 }] }))
    }
    if (req.url === '/api/usage/token/') {
      if (req.headers.authorization !== 'Bearer sk-test') { res.statusCode = 401; return res.end('{}') }
      return res.end(JSON.stringify({
        code: true,
        data: { total_granted: 50000000, total_used: 49000000, total_available: 1000000, unlimited_quota: false },
      }))
    }
    res.statusCode = 404
    return res.end('{}')
  })
  try {
    const detected = await probeSite(origin, { allowLocal: true })
    assert.equal(detected.panel, 'new-api')
    const site = {
      origin, panel: detected.panel, family: detected.family,
      quotaPerUnit: detected.quotaPerUnit, currency: detected.currency, allowLocal: true, checkinEnabled: true,
    }
    const { snapshot, capabilities } = await refreshSite(site, 'sk-test')
    assert.equal(snapshot.balance.amount, 2)
    assert.equal(snapshot.balance.currency, 'USD')
    assert.equal(capabilities.balance, 'supported')
    assert.equal(capabilities.models, 'supported')
    const status = computeStatus(snapshot)
    assert.equal(status.level, 'critical') // 2% remaining
  } finally {
    server.close()
  }
})

test('Sub2API /v1/usage unsupported_endpoint 404 marks balance unsupported with hint', async () => {
  // Shape seen live on jarvisai.to (customized Sub2API): inference-only,
  // key usage endpoint disabled with an explicit error code.
  const { server, origin } = await fakePanel((req, res) => {
    res.setHeader('content-type', 'application/json')
    if (req.url === '/v1/usage') {
      res.statusCode = 404
      return res.end(JSON.stringify({
        error: {
          message: 'This service only supports Codex CLI, Claude Code and Gemini CLI.',
          type: 'invalid_request_error',
          code: 'unsupported_endpoint',
        },
      }))
    }
    res.statusCode = 404
    return res.end('{}')
  })
  try {
    const site = { origin, panel: 'sub2api', family: 'sub2api', allowLocal: true }
    const { capabilities, errors } = await refreshSite(site, 'sk-test')
    assert.equal(capabilities.balance, 'unsupported')
    assert.equal(capabilities.quotaWindows, 'unsupported')
    assert.equal(errors[0].error, '该站不支持 Key 查额度，请用账号登录')
  } finally {
    server.close()
  }
})

test('Sub2API plain 404 on /v1/usage stays unknown, not unsupported', async () => {
  const { server, origin } = await fakePanel((req, res) => {
    res.setHeader('content-type', 'application/json')
    res.statusCode = 404
    return res.end(JSON.stringify({ error: { message: 'not found', code: 'not_found' } }))
  })
  try {
    const site = { origin, panel: 'sub2api', family: 'sub2api', allowLocal: true }
    const { capabilities, errors } = await refreshSite(site, 'sk-test')
    assert.equal(capabilities.balance, 'unknown')
    assert.equal(errors[0].error, 'HTTP 404')
  } finally {
    server.close()
  }
})

test('safeFetch refuses loopback without local exception', async () => {
  const { server, origin } = await fakePanel((req, res) => res.end('{}'))
  try {
    await assert.rejects(safeFetch(`${origin}/api/status`), /Loopback|Only https/)
  } finally {
    server.close()
  }
})

test('safeFetch caps response size', async () => {
  const { server, origin } = await fakePanel((req, res) => res.end('x'.repeat(100000)))
  try {
    await assert.rejects(
      safeFetch(`${origin}/`, { allowLocal: true, localOrigin: origin, maxBytes: 1024 }),
      /exceeds/)
  } finally {
    server.close()
  }
})

// ---------- usage ----------
test('aggregateUsage: today/range/models/session rollup/missing', () => {
  const now = new Date()
  const iso = (d) => d.toISOString()
  const records = [
    { sessionId: 's1', at: iso(now), model: 'gpt-x', usage: { input: 100, output: 50, cacheRead: 900 } },
    { sessionId: 's2', parentSessionId: 's1', at: iso(now), model: 'gpt-x', usage: { input: 10, output: 5 } },
    { sessionId: 's3', at: iso(now), model: 'gpt-y' },
    { sessionId: 's4', at: iso(new Date(now.getTime() - 30 * 86400000)), model: 'gpt-x', usage: { input: 999 } },
  ]
  const agg = aggregateUsage(records, { now })
  assert.equal(agg.today.calls, 3)
  assert.equal(agg.today.missing, 1)
  assert.equal(agg.today.cacheRead, 900)
  assert.equal(agg.bySession[0].sessionId, 's1')
  assert.equal(agg.bySession[0].calls, 2)
  assert.equal(agg.byModel[0].model, 'gpt-x')
})

test('recordFromEvent reads the real dsh 0.3.0-rc.2 event shape', async () => {
  const { recordFromEvent } = await import('../lib/usage.js')
  const at = Date.now()
  const rec = recordFromEvent('sess-1', {
    type: 'assistant/message', seq: 7, time: at,
    data: {
      turn: 1, step: 1, message: {},
      usage: { inputTokens: 120, outputTokens: 45, cacheReadTokens: 880, cacheWriteTokens: 10 },
    },
  })
  assert.equal(rec.usage.input, 120)
  assert.equal(rec.usage.output, 45)
  assert.equal(rec.usage.cacheRead, 880)
  assert.equal(rec.usage.cacheWrite, 10)
  assert.equal(rec.at, new Date(at).toISOString())
  // No usage reported: missing, never zero.
  const missing = recordFromEvent('sess-1', {
    type: 'assistant/message', seq: 8, time: at, data: { turn: 1, step: 2, message: {} },
  })
  assert.equal(missing.usage, undefined)
  // Non-assistant events are not usage records.
  assert.equal(recordFromEvent('sess-1', { type: 'user/message', seq: 1, time: at, data: {} }), null)
})

test('credential segments satisfy credentialKey grammar for any site id', async () => {
  // credentialKey(scope, segment) requires /^[a-z][a-z0-9-]*$/ — the
  // segment must start with a letter. Raw randomUUID() site ids break
  // that whenever the UUID starts with a digit (the 0.1.0 bug), so
  // records are addressed under a 'site-' prefixed segment instead.
  const grammar = /^[a-z][a-z0-9-]*$/
  const digitUuid = '1c4cb890-dbb6-416a-babf-4be42e7b553e'
  assert.doesNotMatch(digitUuid, grammar)
  assert.equal(credentialSegment(digitUuid), `site-${digitUuid}`)
  assert.match(credentialSegment(digitUuid), grammar)
  // No legacy record can exist for a digit-leading id: it never saved.
  assert.equal(legacyCredentialSegment(digitUuid), undefined)
  assert.deepEqual(credentialSegments(digitUuid), [`site-${digitUuid}`])
  // Letter-leading ids may have a pre-0.1.1 raw-id record: read/delete
  // must still cover it, after the new prefixed address.
  const letterUuid = 'a1b2c3d4-1234-4abc-8def-0123456789ab'
  assert.deepEqual(credentialSegments(letterUuid), [`site-${letterUuid}`, letterUuid])
  const { randomUUID } = await import('node:crypto')
  for (let i = 0; i < 50; i += 1) {
    assert.match(credentialSegment(randomUUID()), grammar)
  }
  assert.match('dsh-relay-keeper', grammar)
})
