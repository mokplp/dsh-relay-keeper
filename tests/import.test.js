import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCipheriv, pbkdf2Sync, randomBytes } from 'node:crypto'
import {
  isEncryptedBackup, decryptBackup, parseAllApiHubBackup, previewEntries,
} from '../lib/import.js'

const V4 = {
  version: '4.0',
  timestamp: 1765000000000,
  accounts: {
    accounts: [
      {
        site_name: 'Alpha',
        site_url: 'https://alpha.example.com/login?next=/console',
        site_type: 'new-api',
        authType: 'access_token',
        account_info: { id: 42, access_token: 'fake-system-token-alpha', username: 'alice' },
        tagIds: ['t1', 't2'],
        tags: ['legacy-tag'],
      },
      {
        site_name: 'Beta',
        site_url: 'beta.example.com',
        site_type: 'sub2api',
        authType: 'access_token',
        account_info: { id: 7, username: 'bob@example.com' },
        sub2apiAuth: { refreshToken: 'fake-refresh-beta' },
        tagIds: ['t3'],
      },
      {
        site_name: 'Gamma',
        site_url: 'https://gamma.example.com',
        site_type: 'Veloera',
        authType: 'cookie',
        account_info: { id: '9', username: 'carol' },
        cookieAuth: { sessionCookie: 'session=fake-cookie-gamma' },
        login: { credentials: { username: 'carol', password: 'fake-login-password' } },
      },
      {
        site_name: 'Delta',
        site_url: 'https://delta.example.com',
        site_type: 'unknown',
        authType: 'none',
        account_info: { id: 3, username: 'dave' },
        disabled: true,
      },
      {
        site_name: 'Broken',
        site_url: 'ftp://broken.example.com',
        site_type: 'one-api',
        authType: 'none',
        account_info: {},
      },
    ],
    bookmarks: [],
    pinnedAccountIds: [],
    tagStore: { tagsById: { t3: { name: '公益站' } } },
  },
  tagStore: { tagsById: { t1: { name: '主力' }, t2: '备用' } },
  preferences: { theme: 'dark' },
  apiCredentialProfiles: {
    profiles: [
      {
        name: 'Alpha key',
        baseUrl: 'https://alpha.example.com/v1',
        apiKey: 'sk-fake-alpha-key',
        apiType: 'openai',
        tagIds: ['t1'],
      },
    ],
  },
}

test('parse V4 full backup: accounts, credential, tags, panel hints', async () => {
  const { version, entries, warnings } = await parseAllApiHubBackup(JSON.stringify(V4))
  assert.equal(version, '4.0')
  assert.equal(entries.length, 5) // 4 accounts + 1 credential, broken skipped
  assert.ok(warnings.some((w) => w.includes('Broken')))

  const [alpha, beta, gamma, delta, key] = entries
  assert.equal(alpha.kind, 'account')
  assert.equal(alpha.origin, 'https://alpha.example.com') // path/query stripped
  assert.equal(alpha.panelHint, 'new-api')
  assert.equal(alpha.accountUserId, 42)
  assert.equal(alpha.username, 'alice')
  assert.deepEqual(alpha.tags, ['主力', '备用', 'legacy-tag'])
  assert.equal(alpha.secrets.accessToken, 'fake-system-token-alpha')
  assert.equal(alpha.secrets.apiKey, undefined) // sk- never on account entries
  assert.equal(alpha.dedupeKey, 'https://alpha.example.com|42')

  assert.equal(beta.panelHint, 'sub2api')
  assert.equal(beta.origin, 'https://beta.example.com')
  assert.equal(beta.secrets.refreshToken, 'fake-refresh-beta')
  assert.deepEqual(beta.tags, ['公益站']) // tagStore inside accounts node

  assert.equal(gamma.panelHint, 'veloera') // site_type matched case-insensitively
  assert.equal(gamma.siteTypeRaw, 'Veloera')
  assert.equal(gamma.secrets.cookie, 'session=fake-cookie-gamma')
  assert.equal(gamma.secrets.loginPassword, 'fake-login-password')

  assert.equal(delta.panelHint, null)
  assert.equal(delta.disabled, true)
  assert.ok(delta.warnings.length >= 1)

  assert.equal(key.kind, 'credential')
  assert.equal(key.origin, 'https://alpha.example.com')
  assert.equal(key.secrets.apiKey, 'sk-fake-alpha-key')
  assert.match(key.dedupeKey, /^https:\/\/alpha\.example\.com\|key:[0-9a-f]{16}$/)
  assert.deepEqual(key.tags, ['主力'])
})

test('panel hint mapping covers every All API Hub site_type', async () => {
  const types = [
    'new-api', 'one-api', 'Veloera', 'one-hub', 'done-hub', 'sub2api',
    'anyrouter', 'VoAPI', 'voapi-v2', 'Super-API', 'unknown', 'mystery-panel',
  ]
  const { entries } = await parseAllApiHubBackup({
    version: '3.0',
    accounts: {
      accounts: types.map((site_type, i) => ({
        site_name: `S${i}`,
        site_url: `https://s${i}.example.com`,
        site_type,
        authType: 'none',
        account_info: { id: i, username: `u${i}` },
      })),
    },
  })
  assert.deepEqual(entries.map((e) => e.panelHint), [
    'new-api', 'one-api', 'veloera', 'one-hub', 'done-hub', 'sub2api',
    'anyrouter', 'voapi', 'voapi', 'super-api', null, null,
  ])
  assert.ok(entries.at(-1).warnings.some((w) => w.includes('mystery-panel')))
})

test('V1 variants: bare accounts array and data.accounts', async () => {
  const row = {
    site_name: 'Old',
    site_url: 'https://old.example.com',
    site_type: 'one-api',
    authType: 'access_token',
    account_info: { id: 1, access_token: 'fake-old-token', username: 'erin' },
    passwordAuth: { username: 'erin', password: 'fake-old-password' },
    tags: [{ name: '旧标签' }],
  }
  const bare = await parseAllApiHubBackup({ accounts: [row] })
  assert.equal(bare.version, '1.0') // missing version means V1
  assert.equal(bare.entries[0].secrets.accessToken, 'fake-old-token')
  assert.equal(bare.entries[0].secrets.loginPassword, 'fake-old-password')
  assert.deepEqual(bare.entries[0].tags, ['旧标签'])

  const nested = await parseAllApiHubBackup({ data: { accounts: [row] } })
  assert.equal(nested.entries.length, 1)
  assert.equal(nested.entries[0].dedupeKey, 'https://old.example.com|1')
})

test('preferences-only, unknown version and empty backups are refused', async () => {
  await assert.rejects(
    parseAllApiHubBackup({ version: '4.0', type: 'preferences', preferences: {} }),
    (err) => err.code === 'no-accounts',
  )
  await assert.rejects(
    parseAllApiHubBackup({ version: '5.0', accounts: { accounts: [] } }),
    (err) => err.code === 'unsupported-backup-version',
  )
  await assert.rejects(
    parseAllApiHubBackup({ version: '4.0', accounts: { accounts: [] } }),
    (err) => err.code === 'no-accounts',
  )
  await assert.rejects(
    parseAllApiHubBackup('not json'),
    (err) => err.code === 'invalid-backup',
  )
})

test('duplicate accounts and credentials are deduplicated by dedupeKey', async () => {
  const account = {
    site_name: 'Dup',
    site_url: 'https://dup.example.com',
    site_type: 'new-api',
    authType: 'access_token',
    account_info: { id: 5, access_token: 'fake-dup-token', username: 'fred' },
  }
  const profile = {
    name: 'Dup key', baseUrl: 'https://dup.example.com/v1',
    apiKey: 'sk-fake-dup-key', apiType: 'openai', tagIds: [],
  }
  const { entries, warnings } = await parseAllApiHubBackup({
    version: '2.0',
    accounts: { accounts: [account, { ...account, site_name: 'Dup again' }] },
    apiCredentialProfiles: { profiles: [profile, { ...profile, name: 'Dup key 2' }] },
  })
  assert.equal(entries.length, 2)
  assert.equal(warnings.filter((w) => w.includes('重复')).length, 2)
})

function encryptEnvelope(plainObject, password) {
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const iter = 1000
  const key = pbkdf2Sync(password, salt, iter, 32, 'sha256')
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([
    cipher.update(JSON.stringify(plainObject), 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ])
  return {
    type: 'all-api-hub-webdav-backup-encrypted',
    v: 1,
    kdf: 'PBKDF2',
    cipher: 'AES-GCM',
    iter,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    ct: ct.toString('base64'),
  }
}

test('encrypted backup roundtrip and password errors', async () => {
  const envelope = encryptEnvelope(V4, 'fake-backup-password')
  assert.equal(isEncryptedBackup(envelope), true)
  assert.equal(isEncryptedBackup(V4), false)
  assert.equal(isEncryptedBackup(null), false)

  const decrypted = await decryptBackup(envelope, 'fake-backup-password')
  assert.equal(decrypted.version, '4.0')

  const parsed = await parseAllApiHubBackup(JSON.stringify(envelope), {
    password: 'fake-backup-password',
  })
  assert.equal(parsed.entries.length, 5)

  await assert.rejects(
    parseAllApiHubBackup(envelope),
    (err) => err.code === 'encrypted-backup',
  )
  await assert.rejects(
    parseAllApiHubBackup(envelope, { password: 'wrong-password' }),
    (err) => err.code === 'bad-backup-password',
  )
})

test('previewEntries redacts every secret into presence booleans', async () => {
  const { entries } = await parseAllApiHubBackup(V4)
  const preview = previewEntries(entries)
  const serialized = JSON.stringify(preview)
  for (const secret of [
    'fake-system-token-alpha', 'fake-refresh-beta', 'session=fake-cookie-gamma',
    'fake-login-password', 'sk-fake-alpha-key',
  ]) {
    assert.ok(!serialized.includes(secret), `preview leaked ${secret}`)
  }
  assert.equal(preview[0].hasAccessToken, true)
  assert.equal(preview[0].hasApiKey, false)
  assert.equal(preview[1].hasRefreshToken, true)
  assert.equal(preview[2].hasCookie, true)
  assert.equal(preview[2].hasLoginPassword, true)
  assert.equal(preview[4].hasApiKey, true)
  for (const row of preview) assert.equal('secrets' in row, false)
})
