import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseNewApiCheckin, parseNotice, parseStatusAnnouncements,
  parseSub2Me, parseSub2Announcements,
  fetchAccountSnapshot, loginAccount,
} from '../lib/account.js'

// Fake fetchImpl routed by pathname; resolve() bypasses real DNS so
// safeFetch's SSRF checks pass for the example origins.
function fakeFetch(routes, calls = []) {
  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(url)
    calls.push({ url: parsed, init })
    const route = routes[parsed.pathname]
    if (!route) {
      return new Response(JSON.stringify({ success: false, message: 'not found' }), {
        status: 404, headers: { 'content-type': 'application/json' },
      })
    }
    const { status = 200, json, headers = {} } = typeof route === 'function'
      ? route(parsed, init) : route
    return new Response(JSON.stringify(json ?? {}), {
      status, headers: { 'content-type': 'application/json', ...headers },
    })
  }
  return { fetchImpl, resolve: async () => ['93.184.216.34'], calls }
}

const newApiSite = {
  origin: 'https://alpha.example.com', family: 'one-api', panel: 'new-api',
  quotaPerUnit: 500000, currency: 'USD',
}
const sub2Site = { origin: 'https://beta.example.com', family: 'sub2api', panel: 'sub2api' }

// ---------- parsers ----------
test('parsers: checkin, notice, status announcements', () => {
  assert.deepEqual(
    parseNewApiCheckin({
      success: true,
      data: { enabled: true, stats: { checked_in_today: true, checkin_count: 3, total_quota: 1500000 } },
    }),
    { enabled: true, checkedInToday: true, state: 'done', checkinCount: 3, totalQuota: 1500000 },
  )
  assert.deepEqual(
    parseNewApiCheckin({ success: false, message: 'checkin is not enabled' }),
    { enabled: false },
  )
  assert.equal(parseNewApiCheckin({ success: false, message: 'unauthorized' }), null)
  assert.equal(parseNewApiCheckin(null), null)

  assert.deepEqual(parseNotice({ success: true, data: '维护通知' }), [{ content: '维护通知' }])
  assert.deepEqual(parseNotice({ success: true, data: '' }), [])
  assert.equal(parseNotice({ success: false, message: 'x' }), null)

  assert.deepEqual(
    parseStatusAnnouncements({
      success: true,
      data: {
        announcements: [
          { title: '公告一', content: '内容一', publish_time: '2026-12-01' },
          '纯文本公告',
          { title: '公告一', content: '内容一' }, // duplicate dropped
        ],
      },
    }),
    [
      { title: '公告一', content: '内容一', createdAt: '2026-12-01' },
      { content: '纯文本公告' },
    ],
  )
  assert.equal(parseStatusAnnouncements({ success: true, data: {} }), null)
})

test('parsers: Sub2API me and announcements', () => {
  assert.deepEqual(
    parseSub2Me({ code: 0, data: { balance: 12.5, username: 'bob', id: 7 } }),
    { balance: { amount: 12.5, currency: 'USD' }, username: 'bob', userId: 7 },
  )
  assert.equal(parseSub2Me({ code: 401, message: 'unauthorized' }), null)
  assert.equal(parseSub2Me({ code: 0, data: { username: 'bob' } }), null)

  assert.deepEqual(
    parseSub2Announcements({
      code: 0,
      data: [{ title: 'Hi', content: 'Body', created_at: '2026-12-02T00:00:00Z' }],
    }),
    [{ title: 'Hi', content: 'Body', createdAt: '2026-12-02T00:00:00Z' }],
  )
  assert.equal(parseSub2Announcements({ code: 500, data: [] }), null)
})

// ---------- snapshots ----------
test('New API snapshot: balance, checkin, merged announcements, header fanout', async () => {
  const { fetchImpl, resolve, calls } = fakeFetch({
    '/api/status': {
      json: {
        success: true,
        data: {
          quota_per_unit: 500000, quota_display_type: 'USD', checkin_enabled: true,
          announcements: [{ title: '公告一', content: '内容一' }],
        },
      },
    },
    '/api/user/self': {
      json: {
        success: true,
        data: { id: 42, username: 'alice', group: 'default', quota: 2590000, used_quota: 500000 },
      },
    },
    '/api/user/checkin': {
      json: {
        success: true,
        data: { enabled: true, stats: { checked_in_today: false, checkin_count: 2, total_quota: 1000000 } },
      },
    },
    '/api/notice': { json: { success: true, data: '内容一' } },
  })
  const snap = await fetchAccountSnapshot(
    newApiSite,
    { kind: 'access-token', token: 'fake-system-token', userId: 42 },
    { fetchImpl, resolve, now: new Date(2026, 11, 17) },
  )
  assert.deepEqual(snap.balance, { amount: 5.18, currency: 'USD' })
  assert.equal(snap.usedTotal, 1)
  assert.equal(snap.username, 'alice')
  assert.equal(snap.userId, 42)
  assert.equal(snap.checkin.state, 'pending')
  assert.equal(snap.checkin.totalQuotaAmount, 2)
  assert.equal(snap.checkin.currency, 'USD')
  assert.deepEqual(snap.capabilities, {
    balance: 'supported', checkinStatus: 'supported', announcement: 'supported',
  })
  assert.deepEqual(snap.errors, [])
  // Notice text duplicates the status announcement content under a
  // title, so both survive; identical rows would dedupe.
  assert.equal(snap.announcements.length, 2)

  const selfCall = calls.find((c) => c.url.pathname === '/api/user/self')
  assert.equal(selfCall.init.headers.authorization, 'Bearer fake-system-token')
  for (const name of ['New-API-User', 'Veloera-User', 'voapi-user', 'User-id', 'Rix-Api-User', 'neo-api-user']) {
    assert.equal(selfCall.init.headers[name], '42', name)
  }
  const checkinCall = calls.find((c) => c.url.pathname === '/api/user/checkin')
  assert.equal(checkinCall.url.searchParams.get('month'), '2026-12')
})

test('New API snapshot: cookie auth, 401 maps to no-permission, checkin disabled', async () => {
  const { fetchImpl, resolve, calls } = fakeFetch({
    '/api/status': { json: { success: true, data: { announcements: [] } } },
    '/api/user/self': { status: 401, json: { success: false, message: 'unauthorized' } },
    '/api/user/checkin': { json: { success: false, message: 'checkin is not enabled' } },
    '/api/notice': { json: { success: true, data: '' } },
  })
  const snap = await fetchAccountSnapshot(
    { ...newApiSite, checkinEnabled: undefined },
    { kind: 'cookie', cookie: 'session=fake-cookie', userId: 42 },
    { fetchImpl, resolve },
  )
  assert.equal(snap.balance, undefined)
  assert.equal(snap.capabilities.balance, 'no-permission')
  assert.equal(snap.capabilities.checkinStatus, 'unsupported')
  assert.equal(snap.capabilities.announcement, 'supported')
  assert.ok(snap.errors.some((e) => e.capability === 'balance'))
  const selfCall = calls.find((c) => c.url.pathname === '/api/user/self')
  assert.equal(selfCall.init.headers.cookie, 'session=fake-cookie')
  assert.equal(selfCall.init.headers.authorization, undefined)
})

test('Sub2API snapshot: refresh rotation, me, announcements', async () => {
  const { fetchImpl, resolve, calls } = fakeFetch({
    '/api/v1/auth/refresh': (url, init) => {
      assert.deepEqual(JSON.parse(init.body), { refresh_token: 'fake-refresh-old' })
      return {
        json: {
          code: 0,
          data: { access_token: 'fake-jwt-new', refresh_token: 'fake-refresh-new', user: { id: 7 } },
        },
      }
    },
    '/api/v1/auth/me': (url, init) => {
      assert.equal(init.headers.authorization, 'Bearer fake-jwt-new')
      return { json: { code: 0, data: { balance: 12.5, username: 'bob', id: 7 } } }
    },
    '/api/v1/announcements': {
      json: { code: 0, data: [{ title: 'Hi', content: 'Body', created_at: '2026-12-02' }] },
    },
  })
  const snap = await fetchAccountSnapshot(
    sub2Site,
    { kind: 'refresh', refreshToken: 'fake-refresh-old', userId: 7 },
    { fetchImpl, resolve },
  )
  assert.deepEqual(snap.balance, { amount: 12.5, currency: 'USD' })
  assert.equal(snap.username, 'bob')
  assert.equal(snap.capabilities.checkinStatus, 'unsupported')
  assert.equal(snap.capabilities.announcement, 'supported')
  assert.deepEqual(snap.rotatedAccount, {
    kind: 'refresh', refreshToken: 'fake-refresh-new', userId: 7,
  })
  assert.ok(!JSON.stringify(snap).includes('fake-jwt-new'))
  assert.equal(calls.length, 3)
})

test('Sub2API snapshot: expired JWT maps to no-permission', async () => {
  const { fetchImpl, resolve } = fakeFetch({
    '/api/v1/auth/me': { status: 403, json: { code: 403, message: 'forbidden' } },
    '/api/v1/announcements': { json: { code: 0, data: [] } },
  })
  const snap = await fetchAccountSnapshot(
    sub2Site, { kind: 'jwt', token: 'fake-jwt-expired' }, { fetchImpl, resolve },
  )
  assert.equal(snap.capabilities.balance, 'no-permission')
  assert.equal(snap.balance, undefined)
  assert.deepEqual(snap.announcements, [])
})

// ---------- login ----------
test('login New API old version: session cookie saved, password not echoed', async () => {
  const { fetchImpl, resolve, calls } = fakeFetch({
    '/api/status': { json: { success: true, data: { turnstile_check: false } } },
    '/api/user/login': (url, init) => {
      assert.deepEqual(JSON.parse(init.body), { username: 'alice', password: 'fake-password' })
      return {
        json: { success: true, data: { id: 42, username: 'alice' } },
        headers: { 'set-cookie': 'session=fake-session-value; Path=/; HttpOnly' },
      }
    },
  })
  const result = await loginAccount(
    newApiSite, { username: 'alice', password: 'fake-password' }, { fetchImpl, resolve },
  )
  assert.deepEqual(result.account, { kind: 'cookie', cookie: 'session=fake-session-value', userId: 42 })
  assert.equal(result.username, 'alice')
  assert.ok(!JSON.stringify(result).includes('fake-password'))
  assert.equal(calls.filter((c) => c.url.pathname === '/api/user/login').length, 1)
})

test('login New API new version: refresh cookie preferred over short-lived JWT', async () => {
  const { fetchImpl, resolve } = fakeFetch({
    '/api/status': { json: { success: true, data: { turnstile_check: false } } },
    '/api/user/login': {
      json: {
        success: true,
        data: {
          access_token: 'fake-jwt-15min',
          user: { id: 42, username: 'alice' },
          session: { id: 'sess-1' },
        },
      },
      headers: { 'set-cookie': 'new_api_refresh=fake-refresh-cookie; Path=/; HttpOnly' },
    },
  })
  const result = await loginAccount(
    newApiSite, { username: 'alice', password: 'fake-password' }, { fetchImpl, resolve },
  )
  assert.deepEqual(result.account, {
    kind: 'cookie', cookie: 'new_api_refresh=fake-refresh-cookie', userId: 42,
  })
  assert.ok(!JSON.stringify(result).includes('fake-jwt-15min'))
})

test('login Sub2API: refresh token saved, JWT discarded', async () => {
  const { fetchImpl, resolve } = fakeFetch({
    '/api/v1/settings/public': { json: { code: 0, data: { turnstile_enabled: false } } },
    '/api/v1/auth/login': (url, init) => {
      assert.deepEqual(JSON.parse(init.body), { email: 'bob@example.com', password: 'fake-password' })
      return {
        json: {
          code: 0,
          data: {
            access_token: 'fake-jwt', refresh_token: 'fake-refresh',
            user: { id: 7, username: 'bob' },
          },
        },
      }
    },
  })
  const result = await loginAccount(
    sub2Site, { email: 'bob@example.com', password: 'fake-password' }, { fetchImpl, resolve },
  )
  assert.deepEqual(result.account, { kind: 'refresh', refreshToken: 'fake-refresh', userId: 7 })
  assert.equal(result.username, 'bob')
  assert.ok(!JSON.stringify(result).includes('fake-password'))
})

test('login refused when Turnstile is enabled (New API and Sub2API)', async () => {
  const newApi = fakeFetch({
    '/api/status': { json: { success: true, data: { turnstile_check: true } } },
    '/api/user/login': { json: { success: true, data: {} } },
  })
  await assert.rejects(
    loginAccount(newApiSite, { username: 'alice', password: 'fake-password' }, newApi),
    (err) => err.code === 'turnstile-required' && /手动/.test(err.message),
  )
  assert.equal(newApi.calls.some((c) => c.url.pathname === '/api/user/login'), false)

  const sub2 = fakeFetch({
    '/api/v1/settings/public': { json: { code: 0, data: { turnstile_enabled: true } } },
    '/api/v1/auth/login': { json: { code: 0, data: {} } },
  })
  await assert.rejects(
    loginAccount(sub2Site, { email: 'bob@example.com', password: 'fake-password' }, sub2),
    (err) => err.code === 'turnstile-required',
  )
  assert.equal(sub2.calls.some((c) => c.url.pathname === '/api/v1/auth/login'), false)
})

test('login 2FA and bad password produce coded errors without the password', async () => {
  const sub2 = fakeFetch({
    '/api/v1/settings/public': { json: { code: 0, data: { turnstile_enabled: false } } },
    '/api/v1/auth/login': { json: { code: 0, data: { requires_2fa: true, temp_token: 'fake-temp' } } },
  })
  await assert.rejects(
    loginAccount(sub2Site, { email: 'bob@example.com', password: 'fake-password' }, sub2),
    (err) => err.code === 'two-factor-required' && !err.message.includes('fake-password'),
  )

  const newApi = fakeFetch({
    '/api/status': { json: { success: true, data: { turnstile_check: false } } },
    '/api/user/login': {
      json: { success: false, message: '用户名或密码错误', data: { require_verification: true } },
    },
  })
  await assert.rejects(
    loginAccount(newApiSite, { username: 'alice', password: 'fake-password' }, newApi),
    (err) => err.code === 'two-factor-required',
  )

  const bad = fakeFetch({
    '/api/status': { json: { success: true, data: { turnstile_check: false } } },
    '/api/user/login': { status: 401, json: { success: false, message: '用户名或密码错误' } },
  })
  await assert.rejects(
    loginAccount(newApiSite, { username: 'alice', password: 'fake-password' }, bad),
    (err) => err.code === 'login-failed' && !err.message.includes('fake-password'),
  )
})
