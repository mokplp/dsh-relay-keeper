import { test } from 'node:test'
import assert from 'node:assert/strict'
import { priceFromPanelModel, makePriceResolver, costOfUsage } from '../lib/pricing.js'
import { aggregateUsage } from '../lib/usage.js'

test('panel ratio derives per-1M prices', () => {
  const p = priceFromPanelModel({ name: 'm', inputRatio: 2.5, completionRatio: 4, cacheRatio: 0.1 })
  assert.equal(p.input, 5); assert.equal(p.output, 20); assert.equal(p.cacheRead, 0.5)
  const fixed = priceFromPanelModel({ name: 'm', quotaType: 1, fixedPrice: 0.04 })
  assert.equal(fixed.fixedPerCall, 0.04)
  assert.equal(priceFromPanelModel({ name: 'm' }), undefined)
})

test('override wins over site price; cost math', () => {
  const resolve = makePriceResolver({
    sites: [{ providerRoute: 'r', currency: 'USD', models: [{ name: 'm', inputRatio: 1, completionRatio: 2 }] }],
    overrides: { m: { input: 10, output: 50, cacheRead: 1, currency: 'USD' } },
  })
  const price = resolve('m', 'r')
  assert.equal(price.source, 'user')
  const cost = costOfUsage({ input: 1e6, output: 1e5, cacheRead: 2e6 }, price)
  assert.equal(cost, 10 + 5 + 2)
  assert.equal(resolve('nope'), undefined)
})

test('aggregateUsage accumulates per-model cost and pricedCalls', () => {
  const now = new Date()
  const records = [
    { sessionId: 's', at: now.toISOString(), model: 'm', provider: 'r', usage: { input: 1e6, output: 0, cacheRead: 0 } },
    { sessionId: 's', at: now.toISOString(), model: 'x', provider: 'r', usage: { input: 1e6, output: 0, cacheRead: 0 } },
  ]
  const priceFor = (model) => model === 'm' ? { input: 3, output: 6, cacheRead: 0.3, currency: 'USD', source: 'site' } : undefined
  const out = aggregateUsage(records, { rangeDays: 1, priceFor, now })
  const m = out.byModel.find((r) => r.model === 'm')
  assert.equal(m.cost, 3); assert.equal(m.pricedCalls, 1); assert.equal(m.costCurrency, 'USD')
  assert.equal(out.today.cost, 3); assert.equal(out.today.pricedCalls, 1); assert.equal(out.today.calls, 2)
})
