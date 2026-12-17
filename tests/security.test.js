import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SiteStore, publicSite, stripSnapshot, estimateDaysLeft } from '../lib/store.js'
import { redactError } from '../lib/ssrf.js'
import { accountCredentialSegment, credentialSegment } from '../lib/credentials.js'

test('account credential segment is grammar-valid and distinct', () => {
  const id = '1c4cb890-dbb6-416a-babf-4be42e7b553e'
  assert.match(accountCredentialSegment(id), /^[a-z][a-z0-9-]*$/)
  assert.notEqual(accountCredentialSegment(id), credentialSegment(id))
})

test('store refuses secret-shaped material of any prefix', () => {
  const store = new SiteStore(mkdtempSync(join(tmpdir(), 'rk-')))
  assert.throws(() => store.add({ name: 'x', origin: 'https://a.example', note: 'sk-abcdefghijklmnop' }))
  assert.throws(() => store.add({ name: 'x', origin: 'https://a.example', note: 'nap-abcdefghijklmnop' }))
  assert.throws(() => store.add({
    name: 'x', origin: 'https://a.example',
    note: '"access_token": "abcdefgh12345678"',
  }))
})

test('snapshot whitelist keeps unknown adapter fields host-side', () => {
  const out = stripSnapshot({
    balance: { amount: 1, currency: 'USD' },
    windows: [],
    secretField: 'should-not-leak',
    models: [{ name: 'm' }],
  })
  assert.equal(out.secretField, undefined)
  assert.equal(out.balance.amount, 1)
  assert.equal(out.modelCount, 1)
})

test('publicSite never carries credential values', () => {
  const pub = publicSite(
    { id: 'x', name: 'n', origin: 'https://a.example', credentialRef: 'SOME_REF' },
    { windows: [], balance: { amount: 2, currency: 'USD' } },
    undefined,
  )
  assert.equal(JSON.stringify(pub).includes('SOME_REF'), false)
  assert.equal(pub.hasCredential, false)
  assert.equal(pub.hasAccountCredential, false)
})

test('history collapses same-day unchanged points and estimates days left', () => {
  const store = new SiteStore(mkdtempSync(join(tmpdir(), 'rk-')))
  const site = store.add({ name: 'n', origin: 'https://a.example' })
  store.recordHistory(site.id, { at: '2026-12-10T10:00:00Z', amount: 10, currency: 'USD' })
  store.recordHistory(site.id, { at: '2026-12-10T12:00:00Z', amount: 10, currency: 'USD' })
  store.recordHistory(site.id, { at: '2026-12-17T10:00:00Z', amount: 3, currency: 'USD' })
  const points = store.history(site.id)
  assert.equal(points.length, 2)
  // Burned 7 over 7 days = 1/day; 3 left -> 3 days.
  assert.equal(estimateDaysLeft(points, 3), 3)
  assert.equal(estimateDaysLeft(points.slice(0, 1), 3), undefined)
})

test('redactError strips keys, JWTs and secret fields entirely', () => {
  const msg = redactError(new Error(
    'fail sk-abcdefghijklmnop Bearer abcdefghij {"access_token":"xyz123456789"} '
    + 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signaturepart at https://a.example/path?q=1',
  ))
  assert.equal(msg.includes('sk-'), false)
  assert.equal(msg.includes('abcdefghij'), false)
  assert.equal(msg.includes('xyz123456789'), false)
  assert.equal(msg.includes('eyJ'), false)
  assert.equal(msg.includes('q=1'), false)
})
