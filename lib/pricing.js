/**
 * Model pricing + cost estimation.
 *
 * Price sources, in priority order:
 *  1. user override (settings.modelPrices) — per 1M tokens, user currency
 *  2. site-synced panel pricing (New API family /api/pricing ratios)
 * Unknown price => cost stays undefined; never presented as 0 or exact.
 * All costs are local estimates, not the site's bill.
 *
 * New API family ratio semantics: model_ratio 1 == $2 per 1M input
 * tokens (quota_per_unit 500000 == $1, ratio is per-token quota/1000),
 * completion_ratio multiplies the input price for output, cache_ratio
 * multiplies it for cache reads. quota_type 1 rows are fixed price
 * per call (model_price).
 */

const finite = (v) => (Number.isFinite(v) && v >= 0 ? v : undefined)

/** Derive per-1M-token prices from a panel model row, if possible. */
export function priceFromPanelModel(model, currency = 'USD') {
  if (!model || typeof model !== 'object') return undefined
  if (model.quotaType === 1 && finite(model.fixedPrice) !== undefined) {
    return { fixedPerCall: model.fixedPrice, currency, source: 'site' }
  }
  const ratio = finite(model.inputRatio)
  if (ratio === undefined) return undefined
  const input = ratio * 2
  return {
    input,
    output: input * (finite(model.completionRatio) ?? 1),
    cacheRead: input * (finite(model.cacheRatio) ?? 1),
    cacheWrite: input,
    currency,
    source: 'site',
  }
}

/** Normalize a user override {input, output, cacheRead?, currency?}. */
export function priceFromOverride(raw) {
  if (!raw || typeof raw !== 'object') return undefined
  const input = finite(Number(raw.input))
  const output = finite(Number(raw.output))
  if (input === undefined && output === undefined) return undefined
  return {
    input: input ?? 0,
    output: output ?? 0,
    cacheRead: finite(Number(raw.cacheRead)) ?? input ?? 0,
    cacheWrite: finite(Number(raw.cacheWrite)) ?? input ?? 0,
    currency: typeof raw.currency === 'string' && raw.currency ? raw.currency : 'USD',
    source: 'user',
  }
}

/** Estimated cost of one usage bucket under a price; undefined if unpriced. */
export function costOfUsage(usage, price, calls = 1) {
  if (!price || !usage) return undefined
  if (price.fixedPerCall !== undefined) return price.fixedPerCall * calls
  const per = (tokens, rate) => ((finite(tokens) ?? 0) / 1e6) * (finite(rate) ?? 0)
  return per(usage.input, price.input)
    + per(usage.output, price.output)
    + per(usage.cacheRead, price.cacheRead)
    + per(usage.cacheWrite, price.cacheWrite)
}

/**
 * Build a price resolver: (model, provider) -> price | undefined.
 * sites: [{ providerRoute, currency, models }] with panel model rows.
 * overrides: { [model]: {input, output, cacheRead, currency} }
 */
export function makePriceResolver({ sites = [], overrides = {} } = {}) {
  const byProvider = new Map()
  const byModel = new Map()
  for (const site of sites) {
    for (const model of site.models ?? []) {
      const price = priceFromPanelModel(model, site.currency ?? 'USD')
      if (!price) continue
      if (site.providerRoute) byProvider.set(`${site.providerRoute}\n${model.name}`, price)
      if (!byModel.has(model.name)) byModel.set(model.name, price)
    }
  }
  return (model, provider) => {
    if (!model) return undefined
    const override = priceFromOverride(overrides[model])
    if (override) return override
    if (provider && byProvider.has(`${provider}\n${model}`)) {
      return byProvider.get(`${provider}\n${model}`)
    }
    return byModel.get(model)
  }
}
