/**
 * dsh-relay-keeper client half (browser).
 * Hand-written lazy-CJS factory, no build step (same format as
 * dsh-bettbox-proxy). Registers:
 *  - balance capsule in conversation.input.right + status popover
 *  - settings.section dashboard: overview cards, add-site with
 *    detection evidence, token usage, diagnostics
 *  - sidebar card + composer usage bar when those slots exist
 * Status verdicts come from the host (single computeStatus); the
 * client only renders them.
 */
window.__ModuleLoader__.load({
  id: 'dsh-relay-keeper',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    const h = React.createElement
    // Composer slots contain fixed overlays; popovers must portal to
    // document.body (slot contract). Guarded: fall back to inline.
    let ReactDOM = null
    try { ReactDOM = require('react-dom') } catch { /* inline fallback */ }
    const name = 'dsh-relay-keeper'
    const inject = ['slots', 'modelDirectories']
    const zh = typeof navigator !== 'undefined' && /^zh/i.test(navigator.language || '')
    const t = zh ? {
      nav: '中转站管家', title: '中转站管家', sub: '九种面板自动识别 · 余额额度 · Token 记账',
      add: '添加站点', urlPh: '粘贴任意网址：面板页 / 登录页 / 用量页 / 推理地址',
      detect: '识别', detecting: '识别中…', save: '保存并同步', name: '名称（可空）',
      route: '绑定 provider 路由（可空）', credRef: '凭据引用名（可空，Key 存 dsh 凭据库）',
      allowLocal: '本机/内网面板（显式例外）', evidence: '识别证据', confidence: '置信度',
      balance: '账户余额', todayUsed: '今日已用', refresh: '立即刷新', open: '打开站点',
      overview: '总览', usage: '计费统计', diagnostics: '诊断', noSites: '还没有站点，填个网址试试',
      unknown: '额度未知', stale: '缓存数据', updated: '更新于', checkin: '签到',
      checkinPending: '今日未签到', checkinDone: '今日已签到', checkinUnknown: '签到状态未知',
      remove: '删除', totalBalance: '全部站点余额', todayTokens: '今日 Token',
      cacheHit: '缓存命中', calls: '调用次数', byModel: '按模型', sessions: '会话排行',
      input: '输入', output: '输出', cache: '缓存命中量', loading: '加载中…',
      capSupported: '支持', capNoPerm: '无权限', capUnsupported: '不支持',
      capUnknown: '未知', capUnverified: '未验证', remaining: '剩余', resets: '重置',
      manualPanel: '手动改判面板', autoPanel: '自动识别结果',
      capsule: '显示余额胶囊', apiKey: '推理 Key（可空，存 dsh 凭据库）',
      keySaved: 'Key 已存凭据库', keyNone: '未存 Key', saveKey: '存 Key', clearKey: '清除',
      sessionUsage: '本会话', matched: '当前模型所在站', monthTokens: '本月 Token', trend14: '近 14 天趋势', bySite: '按站点', budget: '本月 Token 预算', budgetPh: '预算（Token，空=不限）', daysLeft: '约可撑', days: '天', importTitle: '导入 All API Hub 备份', importHint: '选择备份 JSON 或粘贴内容，导入前预览，密钥只进凭据库', importPreview: '预览导入', importConfirm: '确认导入所选', importPassword: '加密备份密码（如有）', accountToken: '系统访问令牌', accountUserId: '用户 ID', saveAccount: '存账号令牌', accountSaved: '账号已连接', loginTitle: '账号密码登录（密码不保存）', username: '用户名/邮箱', password: '密码', login: '登录并保存会话', clearAccount: '断开账号', announcements: '公告', alertSites: '告警站点', accountOptional: '账号登录（可选，Key 查不到余额时用）', accountHint: '系统访问令牌和账号密码二选一，也可与推理 Key 同时填；密码只换会话令牌，不保存', accountFailed: '站点已保存，但账号连接失败：', billing: '计费统计', todayCost: '今日花费（估算）', monthCost: '本月花费（估算）', weekCost: '近 7 天花费', costShare: '占比', estCost: '花费（估）', pricePerM: '单价 /1M', currentModel: '当前模型', switchModel: '点选切换模型', lastTurn: '最近一轮', sessionCost: '本会话花费（估）', todayModelCost: '该模型今日花费', noPrice: '未设单价', setPrice: '设单价', inputPrice: '输入 $/1M', outputPrice: '输出 $/1M', cachePrice: '缓存 $/1M', save: '保存', periodToday: '今日', periodWeek: '近 7 天', periodMonth: '本月', unpriced: '未计价调用', priceHint: '单价来自站点同步或你的设置，花费为本地估算', switching: '切换中…', switchFail: '切换失败', modelSearch: '搜索模型…', importedModels: '已导入模型（站点同步）', cannotSwitch: '此环境不支持直接切换，请用输入框旁的模型选择器',
    } : {
      nav: 'Relay Keeper', title: 'Relay Keeper', sub: 'Panel auto-detection · balances · token ledger',
      add: 'Add site', urlPh: 'Paste any URL: panel / login / usage / inference',
      detect: 'Detect', detecting: 'Detecting…', save: 'Save & sync', name: 'Name (optional)',
      route: 'Provider route (optional)', credRef: 'Credential reference (optional)',
      allowLocal: 'Local/LAN panel (explicit exception)', evidence: 'Detection evidence', confidence: 'Confidence',
      balance: 'Balance', todayUsed: 'Used today', refresh: 'Refresh', open: 'Open site',
      overview: 'Overview', usage: 'Token usage', diagnostics: 'Diagnostics', noSites: 'No sites yet',
      unknown: 'Quota unknown', stale: 'Cached', updated: 'Updated', checkin: 'Check-in',
      checkinPending: 'Not checked in today', checkinDone: 'Checked in', checkinUnknown: 'Check-in unknown',
      remove: 'Remove', totalBalance: 'Total balance', todayTokens: 'Tokens today',
      cacheHit: 'Cache hit', calls: 'Calls', byModel: 'By model', sessions: 'Sessions',
      input: 'Input', output: 'Output', cache: 'Cache read', loading: 'Loading…',
      capSupported: 'supported', capNoPerm: 'no permission', capUnsupported: 'unsupported',
      capUnknown: 'unknown', capUnverified: 'unverified', remaining: 'left', resets: 'resets',
      manualPanel: 'Override panel', autoPanel: 'Auto-detected',
      capsule: 'Show balance capsule', apiKey: 'Inference key (optional, stored in dsh credentials)',
      keySaved: 'Key stored', keyNone: 'No key stored', saveKey: 'Save key', clearKey: 'Clear',
      sessionUsage: 'This session', matched: 'Current model site', monthTokens: 'Tokens this month', trend14: 'Last 14 days', bySite: 'By site', budget: 'Monthly token budget', budgetPh: 'Budget (tokens, empty = none)', daysLeft: '~', days: 'days left', importTitle: 'Import All API Hub backup', importHint: 'Pick the backup JSON or paste it; preview first, secrets go to the credential store', importPreview: 'Preview import', importConfirm: 'Import selected', importPassword: 'Backup password (if encrypted)', accountToken: 'System access token', accountUserId: 'User ID', saveAccount: 'Save account token', accountSaved: 'Account connected', loginTitle: 'Password login (password never stored)', username: 'Username / email', password: 'Password', login: 'Log in & save session', clearAccount: 'Disconnect account', announcements: 'Announcements', alertSites: 'Sites needing attention', accountOptional: 'Account login (optional, when the key cannot read balance)', accountHint: 'Access token OR username/password; either can combine with the inference key. Password is exchanged for a session token and never stored', accountFailed: 'Site saved, but account connection failed: ', billing: 'Billing', todayCost: 'Cost today (est.)', monthCost: 'Cost this month (est.)', weekCost: 'Cost last 7 days', costShare: 'Share', estCost: 'Cost (est.)', pricePerM: 'Price /1M', currentModel: 'Current model', switchModel: 'Tap to switch model', lastTurn: 'Last turn', sessionCost: 'Session cost (est.)', todayModelCost: 'This model today', noPrice: 'No price set', setPrice: 'Set price', inputPrice: 'Input $/1M', outputPrice: 'Output $/1M', cachePrice: 'Cache $/1M', save: 'Save', periodToday: 'Today', periodWeek: '7 days', periodMonth: 'Month', unpriced: 'unpriced calls', priceHint: 'Prices from site sync or your settings; costs are local estimates', switching: 'Switching…', switchFail: 'Switch failed', modelSearch: 'Search models…', importedModels: 'Imported models (site sync)', cannotSwitch: 'Direct switching unavailable here; use the model picker by the composer',
    }

    const api = (path, init = {}) => fetch(path, {
      credentials: 'same-origin',
      ...init,
      headers: { 'x-dsh-relay-keeper': '1', 'content-type': 'application/json', ...(init.headers || {}) },
    }).then(async (res) => {
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`)
      return body
    })

    // Shared state store: one poller for capsule + dashboard.
    let state = null
    let usage = null
    const listeners = new Set()
    const emit = () => listeners.forEach((fn) => fn())
    async function loadState() {
      try { state = await api('/dsh-relay-keeper/state'); emit() } catch { /* keep last */ }
    }
    async function loadUsage() {
      try { usage = await api('/dsh-relay-keeper/usage'); emit() } catch { /* keep last */ }
    }
    function useStore() {
      const [, setTick] = React.useState(0)
      React.useEffect(() => {
        const fn = () => setTick((n) => n + 1)
        listeners.add(fn)
        if (!state) void loadState()
        return () => listeners.delete(fn)
      }, [])
      return { state, usage }
    }
    // Idle cadence 5 min; pauses while the tab is hidden.
    setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      void api('/dsh-relay-keeper/refresh', { method: 'POST', body: '{}' })
        .then((s) => { state = s; emit() }).catch(() => {})
    }, 5 * 60 * 1000)

    // Cute pastel design system (cat-cafe inspired): cream, sakura
    // pink, peach, mint, lavender; big radii, pill buttons, soft
    // shadows. Neutrals ride host theme vars so light/dark both work.
    const C = {
      ink: 'var(--dsw-alias-label-primary, #43303c)',
      sub: 'var(--dsw-alias-label-secondary, #93798a)',
      faint: 'var(--dsw-alias-label-tertiary, #b79cae)',
      cardBg: 'var(--dsw-alias-bg-layer-1, #fffafc)',
      softBg: 'var(--dsw-alias-bg-layer-2, #fff2f7)',
      line: 'var(--dsw-alias-border-l1, #f6dde8)',
      pink: '#ff7aa8', pinkDeep: '#f2528a', peach: '#ffb26b',
      mint: '#25c48d', lavender: '#9b8cff', sky: '#5bb8f5',
      font: "'Baloo 2','Quicksand','PingFang SC','Microsoft YaHei',system-ui,sans-serif",
    }
    const LEVEL_STYLE = {
      ok: { fg: '#0b6b4a', bg: '#e2f8ec', border: '#a7e8c8', solid: '#25c48d', icon: '♥' },
      low: { fg: '#92600a', bg: '#fff3d9', border: '#f6d9a0', solid: '#f5a623', icon: '!' },
      critical: { fg: '#b4233a', bg: '#ffe7ec', border: '#f7bcc9', solid: '#f2528a', icon: '!' },
      exhausted: { fg: '#b4233a', bg: '#ffe7ec', border: '#f7bcc9', solid: '#e0344f', icon: '✕' },
      unknown: { fg: '#8a7382', bg: '#f7eef3', border: '#ecd9e4', solid: '#c4a6ba', icon: '?' },
    }
    const PANEL_COLOR = {
      'new-api': ['#e3f0ff', '#2f6fed'], 'one-api': ['#e3f0ff', '#2f6fed'],
      veloera: ['#e9e4ff', '#7a5af8'], 'super-api': ['#e3f0ff', '#2f6fed'],
      voapi: ['#ffe9f2', '#f2528a'], 'one-hub': ['#e0f6ff', '#0284c7'],
      'done-hub': ['#e0f6ff', '#0284c7'], sub2api: ['#efeaff', '#6a4ae0'],
      anyrouter: ['#fff0e0', '#ea580c'], custom: ['#f3eaf0', '#93798a'],
    }
    const PANEL_EMOJI = {
      'new-api': '🐱', 'one-api': '🐈', veloera: '🦊', 'super-api': '🐯',
      voapi: '🐰', 'one-hub': '🐼', 'done-hub': '🐨', sub2api: '🦄',
      anyrouter: '🚀', custom: '🧸',
    }
    const fmtMoney = (amount, currency) => {
      if (!Number.isFinite(amount)) return '—'
      const sym = currency === 'CNY' ? '¥' : currency === 'USD' ? '$' : ''
      return `${sym}${amount.toFixed(2)}${sym ? '' : ` ${currency ?? ''}`}`
    }
    const fmtCost = (amount, currency = 'USD') => {
      if (!Number.isFinite(amount)) return '—'
      const sym = currency === 'CNY' ? '¥' : '$'
      return `${sym}${amount < 0.01 && amount > 0 ? amount.toFixed(4) : amount.toFixed(2)}`
    }
    const fmtTokens = (n) => {
      if (!Number.isFinite(n)) return '—'
      if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`
      if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`
      return String(Math.round(n))
    }
    // Price lookup mirroring host pricing.js: user override first,
    // then site-synced panel ratios (ratio 1 == $2 / 1M input).
    function priceOf(model, provider) {
      if (!model) return undefined
      const override = state?.settings?.modelPrices?.[model] ?? usage?.modelPrices?.[model]
      if (override && (override.input !== undefined || override.output !== undefined)) {
        return {
          input: override.input ?? 0, output: override.output ?? 0,
          cacheRead: override.cacheRead ?? override.input ?? 0,
          currency: override.currency ?? 'USD', source: 'user',
        }
      }
      const sites = state?.sites ?? []
      const ordered = [...sites].sort((a, b) =>
        Number(b.providerRoute === provider) - Number(a.providerRoute === provider))
      for (const site of ordered) {
        const row = (site.snapshot?.models ?? []).find((m) => m.name === model)
        if (!row) continue
        if (row.quotaType === 1 && Number.isFinite(row.fixedPrice)) {
          return { fixedPerCall: row.fixedPrice, currency: site.currency ?? 'USD', source: 'site' }
        }
        if (Number.isFinite(row.inputRatio)) {
          const input = row.inputRatio * 2
          return {
            input, output: input * (row.completionRatio ?? 1),
            cacheRead: input * (row.cacheRatio ?? 1),
            currency: site.currency ?? 'USD', source: 'site',
          }
        }
      }
      return undefined
    }
    const costOf = (u, price, calls = 1) => {
      if (!u || !price) return undefined
      if (price.fixedPerCall !== undefined) return price.fixedPerCall * calls
      const per = (tokens, rate) => ((tokens ?? 0) / 1e6) * (rate ?? 0)
      return per(u.input, price.input) + per(u.output, price.output)
        + per(u.cacheRead, price.cacheRead) + per(u.cacheWrite, price.cacheRead)
    }
    const priceText = (price) => {
      if (!price) return t.noPrice
      if (price.fixedPerCall !== undefined) return `${fmtCost(price.fixedPerCall, price.currency)}/call`
      return `${t.input} ${fmtCost(price.input, price.currency)} · ${t.cache} ${fmtCost(price.cacheRead, price.currency)} · ${t.output} ${fmtCost(price.output, price.currency)}`
    }
    const badge = (site) => {
      const [bg, fg] = PANEL_COLOR[site.panel] ?? PANEL_COLOR.custom
      return h('span', {
        style: { background: bg, color: fg, fontSize: 12, fontWeight: 800, borderRadius: 999, padding: '3px 11px', whiteSpace: 'nowrap' },
      }, `${PANEL_EMOJI[site.panel] ?? '🧸'} ${site.panelLabel ?? site.panel ?? '—'}`)
    }
    const bar = (pct, level) => h('div', {
      style: { height: 12, borderRadius: 99, background: C.softBg, overflow: 'hidden', boxShadow: 'inset 0 1px 3px rgba(180,120,150,.18)' },
    }, h('div', {
      style: {
        height: '100%', borderRadius: 99,
        width: `${Math.max(0, Math.min(100, pct ?? 0))}%`,
        background: `linear-gradient(90deg, ${LEVEL_STYLE[level]?.solid ?? '#c4a6ba'}, ${C.peach})`,
        transition: 'width .5s ease',
      },
    }))

    let currentSiteId = null
    function currentSite(selection) {
      const sites = state?.sites ?? []
      // Match the session's current provider route first (modelSelection
      // projection), then the manually picked site, then the first site.
      const provider = selection?.next?.provider ?? selection?.lastUsed?.provider
      if (provider) {
        const matched = sites.find((s) => s.providerRoute && s.providerRoute === provider)
        if (matched) return matched
      }
      return sites.find((s) => s.id === currentSiteId) ?? sites[0]
    }

    function Capsule(props) {
      const { state: s } = useStore()
      const [open, setOpen] = React.useState(false)
      const [anchor, setAnchor] = React.useState(null)
      const selection = typeof props?.useProjection === 'function'
        ? props.useProjection('modelSelection') : undefined
      const tokenUsage = typeof props?.useProjection === 'function'
        ? props.useProjection('tokenUsage') : undefined
      const directory = props?.directory
      const [dirState, setDirState] = React.useState(() => directory?.store?.getSnapshot?.())
      React.useEffect(() => {
        if (!directory?.store) return undefined
        setDirState(directory.store.getSnapshot())
        return directory.store.subscribe(() => setDirState(directory.store.getSnapshot()))
      }, [directory])
      React.useEffect(() => {
        if (!open) return undefined
        void loadUsage()
        void directory?.load?.().catch(() => {})
        void api('/dsh-relay-keeper/refresh', { method: 'POST', body: '{}' })
          .then((next) => { state = next; emit() }).catch(() => {})
        const timer = setInterval(() => {
          if (document.hidden) return
          void api('/dsh-relay-keeper/refresh', { method: 'POST', body: '{}' })
            .then((next) => { state = next; emit() }).catch(() => {})
        }, 30000)
        return () => clearInterval(timer)
      }, [open])
      if (!s || s.settings?.capsuleEnabled === false) return null
      const current = dirState?.current ?? selection?.next ?? selection?.lastUsed
      const site = currentSite(current ? { next: current } : selection)
      if (!site) return null
      const status = site.status ?? { level: 'unknown', windows: [] }
      const style = LEVEL_STYLE[status.level] ?? LEVEL_STYLE.unknown
      const label = status.balance
        ? fmtMoney(status.balance.amount, status.balance.currency)
        : status.tightestPct !== undefined ? `${Math.round(status.tightestPct)}%` : t.unknown
      const popover = open
        ? h(Popover, { site, status, anchor, close: () => setOpen(false), directory, dirState, current, tokenUsage }) : null
      return h('span', { style: { position: 'relative', display: 'inline-flex', fontFamily: C.font } },
        h('button', {
          onClick: (e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            setAnchor({ right: window.innerWidth - rect.right, bottom: window.innerHeight - rect.top + 12 })
            setOpen(!open)
          },
          title: `${site.name} · ${current?.model ?? ''}`,
          style: {
            display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer',
            background: `linear-gradient(135deg, ${style.bg}, #fff5ea)`,
            border: `2px solid ${style.border}`, color: style.fg,
            fontWeight: 800, fontSize: 14, borderRadius: 999, padding: '5px 16px 5px 6px',
            fontFamily: C.font, boxShadow: '0 6px 18px rgba(214,140,175,.25)',
          },
        },
        h('span', {
          style: {
            width: 26, height: 26, borderRadius: '50%', background: '#fff',
            display: 'grid', placeItems: 'center', fontSize: 16,
            boxShadow: 'inset 0 0 0 2px rgba(255,255,255,.7)',
          },
        }, '🐱'),
        label,
        current?.model ? h('span', {
          style: { fontSize: 12, fontWeight: 700, opacity: 0.75, maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        }, current.model) : null,
        h('span', { style: { fontSize: 11, opacity: 0.6 } }, open ? '▾' : '▸')),
        popover && ReactDOM?.createPortal
          ? ReactDOM.createPortal(popover, document.body) : popover)
    }

    function ModelSwitcher({ directory, dirState, current, site }) {
      const [query, setQuery] = React.useState('')
      const [busy, setBusy] = React.useState('')
      const [error, setError] = React.useState('')
      const groups = dirState?.groups ?? []
      const imported = site?.snapshot?.models ?? []
      const pick = async (provider, model) => {
        if (!directory?.select) return
        setBusy(`${provider}/${model}`); setError('')
        try {
          const result = await directory.select({ provider, model })
          if (result && result.ok === false) {
            setError(`${t.switchFail}：${result.error?.message ?? ''}`)
          }
        } catch (err) { setError(`${t.switchFail}：${err.message}`) }
        setBusy('')
      }
      const row = (provider, modelId, modelName) => {
        const isCurrent = current?.provider === provider && current?.model === modelId
        const price = priceOf(modelId, provider)
        return h('button', {
          key: `${provider}/${modelId}`,
          disabled: busy !== '' || isCurrent,
          onClick: () => pick(provider, modelId),
          style: {
            display: 'flex', width: '100%', boxSizing: 'border-box', textAlign: 'left',
            gap: 10, alignItems: 'center', cursor: isCurrent ? 'default' : 'pointer',
            border: `1.5px solid ${isCurrent ? C.pink : C.line}`, borderRadius: 18,
            background: isCurrent ? 'linear-gradient(135deg,#fff0f5,#fff7ec)' : C.cardBg,
            color: C.ink, padding: '10px 14px', fontFamily: C.font,
          },
        },
        h('span', { style: { fontSize: 17 } }, isCurrent ? '🐾' : '🤍'),
        h('span', { style: { flex: 1, minWidth: 0 } },
          h('span', { style: { display: 'block', fontWeight: 800, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
            modelName ?? modelId),
          h('span', { style: { display: 'block', fontSize: 12, color: C.sub } },
            `${provider} · ${priceText(price)}`)),
        busy === `${provider}/${modelId}`
          ? h('span', { style: { fontSize: 12, color: C.sub } }, t.switching)
          : isCurrent ? h('span', {
            style: { fontSize: 12, fontWeight: 800, color: '#fff', background: C.pink, borderRadius: 999, padding: '2px 10px' },
          }, '✓') : null)
      }
      if (!directory?.select || !groups.length) {
        return h('div', { style: { marginTop: 16 } },
          h('div', { style: { fontWeight: 800, marginBottom: 8 } }, `🧺 ${t.importedModels}`),
          imported.length
            ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 220, overflowY: 'auto' } },
              imported.slice(0, 50).map((m) => h('div', {
                key: m.name,
                style: { border: `1.5px solid ${C.line}`, borderRadius: 18, padding: '10px 14px', background: C.cardBg },
              },
              h('b', { style: { fontSize: 14 } }, m.name),
              h('div', { style: { fontSize: 12, color: C.sub } }, priceText(priceOf(m.name, site?.providerRoute))))))
            : h('div', { style: { fontSize: 13, color: C.sub } }, t.cannotSwitch))
      }
      const q = query.trim().toLowerCase()
      const filtered = groups.map((g) => ({
        ...g,
        models: g.models.filter((m) => !q
          || m.id.toLowerCase().includes(q) || (m.name ?? '').toLowerCase().includes(q)
          || g.id.toLowerCase().includes(q)),
      })).filter((g) => g.models.length)
      return h('div', { style: { marginTop: 16 } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 } },
          h('b', null, `🎀 ${t.switchModel}`),
          h('input', {
            value: query, placeholder: t.modelSearch, onChange: (e) => setQuery(e.target.value),
            style: { ...inputStyle, width: 150, marginLeft: 'auto', padding: '6px 14px', fontSize: 13, borderRadius: 999 },
          })),
        error ? h('div', { style: { color: '#e0344f', fontSize: 13, marginBottom: 8 } }, error) : null,
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 260, overflowY: 'auto', paddingRight: 2 } },
          filtered.map((g) => h('div', { key: g.id, style: { display: 'flex', flexDirection: 'column', gap: 8 } },
            h('div', { style: { fontSize: 12, fontWeight: 800, color: C.sub, marginTop: 4 } }, `✿ ${g.name ?? g.id}`),
            g.models.map((m) => row(g.id, m.id, m.name))))))
    }

    function Popover({ site, status, anchor, close, directory, dirState, current, tokenUsage }) {
      const { usage: u } = useStore()
      const style = LEVEL_STYLE[status.level] ?? LEVEL_STYLE.unknown
      const word = { ok: '额度充足', low: '额度偏低', critical: '额度告急', exhausted: '已用完', unknown: t.unknown }[status.level]
      const price = priceOf(current?.model, current?.provider)
      const sessionUsage = tokenUsage ? {
        input: tokenUsage.uncachedInputTokens ?? 0,
        cacheRead: tokenUsage.cacheReadTokens ?? 0,
        cacheWrite: tokenUsage.cacheWriteTokens ?? 0,
        output: tokenUsage.outputTokens ?? 0,
      } : undefined
      const sessionCost = costOf(sessionUsage, price)
      const last = u?.lastRecord
      const todayModel = (u?.periods?.today?.byModel ?? []).find((r) => r.model === current?.model)
      const stat = (label, value, sub) => h('div', {
        style: { flex: 1, minWidth: 100, background: C.softBg, border: `1.5px dashed ${C.line}`, borderRadius: 18, padding: '10px 14px' },
      },
      h('div', { style: { fontSize: 12, color: C.sub, fontWeight: 700 } }, label),
      h('div', { style: { fontSize: 19, fontWeight: 800, color: C.ink } }, value),
      sub ? h('div', { style: { fontSize: 12, color: C.sub } }, sub) : null)
      return h('div', {
        style: {
          position: 'fixed',
          right: `clamp(8px, ${Math.max(8, anchor?.right ?? 16)}px, calc(100vw - min(440px, calc(100vw - 16px)) - 8px))`,
          bottom: Math.max(8, anchor?.bottom ?? 80),
          width: 'min(440px, calc(100vw - 16px))', boxSizing: 'border-box', zIndex: 1000,
          maxHeight: `calc(100vh - ${Math.max(8, anchor?.bottom ?? 80) + 16}px)`, overflowY: 'auto',
          background: `linear-gradient(170deg, ${C.cardBg}, ${C.softBg})`, color: C.ink,
          border: `2px solid ${C.line}`, borderRadius: 30, padding: 22,
          boxShadow: '0 28px 64px rgba(200,110,160,.28)', fontFamily: C.font,
        },
      },
      h('div', { style: { display: 'flex', gap: 10, alignItems: 'center' } },
        h('span', { style: { fontSize: 26 } }, '🐱'),
        h('b', { style: { fontSize: 19 } }, site.name), badge(site),
        h('button', { onClick: close, style: { marginLeft: 'auto', border: 0, background: C.softBg, borderRadius: '50%', width: 30, height: 30, cursor: 'pointer', fontSize: 14, color: C.sub } }, '✕')),
      h('div', { style: { color: C.faint, fontSize: 13, margin: '3px 0 14px' } }, site.origin),
      h('div', {
        style: {
          background: `linear-gradient(135deg, ${style.bg}, #fff7ec)`, border: `1.5px solid ${style.border}`,
          borderRadius: 22, padding: '14px 18px', display: 'flex', gap: 14, alignItems: 'center',
        },
      },
      h('span', {
        style: {
          width: 48, height: 48, borderRadius: '50%', background: '#fff', color: style.solid,
          display: 'grid', placeItems: 'center', fontSize: 24, fontWeight: 800,
          boxShadow: `inset 0 0 0 2.5px ${style.border}`,
        },
      }, style.icon),
      h('div', null,
        h('div', { style: { fontSize: 20, fontWeight: 800, color: style.fg } }, word),
        h('div', { style: { fontSize: 14, color: C.sub } },
          status.balance ? `${t.balance} ${fmtMoney(status.balance.amount, status.balance.currency)}` : (site.hasCredential ? t.unknown : t.keyNone),
          status.stale ? ` · ${t.stale}` : ''))),
      current?.model ? h('div', { style: { marginTop: 16 } },
        h('div', { style: { fontSize: 12, color: C.sub, fontWeight: 700 } }, `🌸 ${t.currentModel}`),
        h('div', { style: { fontSize: 17, fontWeight: 800, wordBreak: 'break-all' } },
          current.model,
          h('span', { style: { fontSize: 13, color: C.sub, fontWeight: 600 } }, ` · ${current.provider ?? ''}`)),
        h('div', { style: { fontSize: 13, color: C.sub, marginTop: 2 } },
          `${t.pricePerM}：${priceText(price)}`)) : null,
      h('div', { style: { display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' } },
        stat(`💸 ${t.lastTurn}`,
          last?.cost !== undefined ? fmtCost(last.cost, last.costCurrency) : '—',
          last ? `${last.model ?? ''} · ${fmtTokens((last.usage?.input ?? 0) + (last.usage?.cacheRead ?? 0) + (last.usage?.output ?? 0))} tok` : ''),
        stat(`🧾 ${t.sessionCost}`,
          sessionCost !== undefined ? fmtCost(sessionCost, price?.currency) : '—',
          sessionUsage ? `${fmtTokens(sessionUsage.input + sessionUsage.cacheRead + sessionUsage.output)} tok` : ''),
        stat(`📅 ${t.todayModelCost}`,
          todayModel?.pricedCalls ? fmtCost(todayModel.cost, todayModel.costCurrency) : '—',
          todayModel ? `${todayModel.calls} ${t.calls}` : '')),
      (status.windows ?? []).map((w) => h('div', { key: w.label, style: { marginTop: 16 } },
        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 7 } },
          h('span', { style: { fontWeight: 800, fontSize: 15 } }, w.label),
          h('span', { style: { fontSize: 23, fontWeight: 800 } },
            w.remainingPct !== undefined ? `${w.remainingPct.toFixed(1)}%` : '—',
            h('small', { style: { fontSize: 12, color: C.faint } }, ` ${t.remaining}`))),
        bar(w.remainingPct, w.level),
        h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 13, color: C.sub, marginTop: 6 } },
          h('span', null, w.used !== undefined ? `${t.todayUsed} ${fmtMoney(w.used, w.unit)}` : ''),
          h('span', null, w.resetsAt ? `${t.resets} ${new Date(w.resetsAt).toLocaleString()}` : '')))),
      h('div', { style: { marginTop: 14, fontSize: 14 } },
        `${status.checkin?.state === 'done' ? '🌼' : '🌱'} ${t.checkin}：${status.checkin?.state === 'done' ? t.checkinDone
          : status.checkin?.state === 'pending' ? t.checkinPending : t.checkinUnknown}`),
      h(ModelSwitcher, { directory, dirState, current, site }),
      h('div', {
        style: {
          marginTop: 18, paddingTop: 14, borderTop: `1.5px dashed ${C.line}`,
          display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8,
        },
      },
      h('span', { style: { fontSize: 13, color: C.faint } },
        status.fetchedAt ? `${t.updated} ${new Date(status.fetchedAt).toLocaleTimeString()}` : ''),
      h('span', null,
        h('a', { href: site.origin, target: '_blank', rel: 'noreferrer', style: { marginRight: 12, color: C.pinkDeep, fontWeight: 700 } }, t.open),
        h('button', {
          style: btnPrimary,
          onClick: () => api('/dsh-relay-keeper/refresh', {
            method: 'POST', body: JSON.stringify({ id: site.id, force: true }),
          }).then((next) => { state = next; emit() }).catch(() => {}),
        }, `↻ ${t.refresh}`))))
    }

    const btnPrimary = {
      border: 0, cursor: 'pointer', fontWeight: 800, borderRadius: 999, whiteSpace: 'nowrap',
      background: `linear-gradient(135deg, ${C.pink}, ${C.peach})`, color: '#fff',
      padding: '10px 22px', fontSize: 14, fontFamily: C.font,
      boxShadow: '0 6px 16px rgba(242,82,138,.30)',
    }
    const btnGhost = {
      border: `1.5px solid ${C.line}`, cursor: 'pointer', fontWeight: 700, borderRadius: 999,
      background: C.cardBg, color: C.ink, padding: '9px 18px', fontSize: 14, fontFamily: C.font,
    }
    const inputStyle = {
      width: '100%', boxSizing: 'border-box', fontSize: 15, border: `1.5px solid ${C.line}`,
      borderRadius: 16, padding: '11px 16px', background: C.softBg, color: C.ink, fontFamily: C.font,
    }
    const card = {
      border: `1.5px solid ${C.line}`, borderRadius: 26, padding: '20px 22px',
      background: C.cardBg, color: C.ink, fontFamily: C.font,
      boxShadow: '0 10px 28px rgba(214,140,175,.14)',
    }

    function KeyRow({ site }) {
      const [value, setValue] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const post = (body) => {
        setBusy(true)
        api('/dsh-relay-keeper/credential', { method: 'POST', body: JSON.stringify(body) })
          .then((next) => { state = next; emit(); setValue('') })
          .catch(() => {}).finally(() => setBusy(false))
      }
      return h('div', {
        style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 12, flexWrap: 'wrap' },
        onClick: (e) => e.stopPropagation(),
      },
      h('span', { style: { fontSize: 13, color: site.hasCredential ? '#0a4d32' : '#93a69a', whiteSpace: 'nowrap' } },
        site.hasCredential ? `✓ ${t.keySaved}` : t.keyNone),
      h('input', {
        type: 'password', autoComplete: 'off', value, placeholder: t.apiKey,
        style: { ...inputStyle, padding: '7px 12px', fontSize: 13 },
        onChange: (e) => setValue(e.target.value),
      }),
      h('button', {
        style: { ...btnGhost, padding: '7px 14px', fontSize: 13, whiteSpace: 'nowrap' },
        disabled: busy || !value.trim(),
        onClick: () => post({ id: site.id, key: value }),
      }, t.saveKey),
      site.hasCredential ? h('button', {
        style: { ...btnGhost, padding: '7px 14px', fontSize: 13, whiteSpace: 'nowrap' },
        disabled: busy,
        onClick: () => post({ id: site.id, clear: true }),
      }, t.clearKey) : null)
    }


    function Sparkline({ points }) {
      const pts = (points ?? []).filter((x) => Number.isFinite(x.amount))
      if (pts.length < 2) return null
      const vals = pts.map((x) => x.amount)
      const min = Math.min(...vals); const max = Math.max(...vals)
      const span = max - min || 1
      const coords = pts.map((x, i) =>
        `${(i / (pts.length - 1)) * 100},${26 - ((x.amount - min) / span) * 22}`).join(' ')
      return h('svg', { viewBox: '0 0 100 30', style: { width: '100%', height: 30, display: 'block' }, preserveAspectRatio: 'none' },
        h('polyline', { points: coords, fill: 'none', stroke: '#0dbd7a', strokeWidth: 2 }))
    }

    function AccountRow({ site }) {
      const [open, setOpen] = React.useState(false)
      const [token, setToken] = React.useState('')
      const [userId, setUserId] = React.useState(site.accountUserId ?? '')
      const [username, setUsername] = React.useState('')
      const [password, setPassword] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const post = (path, body) => {
        setBusy(true); setError('')
        api(path, { method: 'POST', body: JSON.stringify(body) })
          .then((next) => { state = next; emit(); setToken(''); setPassword('') })
          .catch((err) => setError(err.message)).finally(() => setBusy(false))
      }
      return h('div', { style: { marginTop: 10 }, onClick: (e) => e.stopPropagation() },
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
          h('span', { style: { fontSize: 13, color: site.hasAccountCredential ? '#0a4d32' : '#93a69a' } },
            site.hasAccountCredential ? `✓ ${t.accountSaved}${site.username ? ` · ${site.username}` : ''}` : t.accountToken),
          h('button', { style: { ...btnGhost, padding: '4px 12px', fontSize: 13 }, onClick: () => setOpen(!open) },
            open ? '▾' : '▸'),
          site.hasAccountCredential ? h('button', {
            style: { ...btnGhost, padding: '4px 12px', fontSize: 13 }, disabled: busy,
            onClick: () => post('/dsh-relay-keeper/account', { id: site.id, clear: true }),
          }, t.clearAccount) : null),
        open ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 } },
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
            h('input', { type: 'password', autoComplete: 'off', value: token, placeholder: t.accountToken,
              style: { ...inputStyle, padding: '7px 12px', fontSize: 13, flex: 2 },
              onChange: (e) => setToken(e.target.value) }),
            h('input', { value: userId, placeholder: t.accountUserId,
              style: { ...inputStyle, padding: '7px 12px', fontSize: 13, flex: 1 },
              onChange: (e) => setUserId(e.target.value) }),
            h('button', { style: { ...btnGhost, padding: '7px 14px', fontSize: 13 }, disabled: busy || !token.trim(),
              onClick: () => post('/dsh-relay-keeper/account', { id: site.id, token, userId }) }, t.saveAccount)),
          h('div', { style: { fontSize: 13, color: '#7d8f85' } }, t.loginTitle),
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
            h('input', { value: username, placeholder: t.username, autoComplete: 'off',
              style: { ...inputStyle, padding: '7px 12px', fontSize: 13, flex: 1 },
              onChange: (e) => setUsername(e.target.value) }),
            h('input', { type: 'password', value: password, placeholder: t.password, autoComplete: 'off',
              style: { ...inputStyle, padding: '7px 12px', fontSize: 13, flex: 1 },
              onChange: (e) => setPassword(e.target.value) }),
            h('button', { style: { ...btnGhost, padding: '7px 14px', fontSize: 13 },
              disabled: busy || !username.trim() || !password,
              onClick: () => post('/dsh-relay-keeper/login', { id: site.id, username, password }) }, t.login)),
          error ? h('div', { style: { color: '#dc2626', fontSize: 13 } }, error) : null) : null)
    }

    function ImportPanel() {
      const [content, setContent] = React.useState('')
      const [password, setPassword] = React.useState('')
      const [preview, setPreview] = React.useState(null)
      const [selected, setSelected] = React.useState({})
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const [report, setReport] = React.useState(null)
      const onFile = (e) => {
        const file = e.target.files?.[0]
        if (!file) return
        file.text().then(setContent).catch(() => setError('read failed'))
      }
      const runPreview = () => {
        setBusy(true); setError(''); setReport(null)
        api('/dsh-relay-keeper/import/preview', {
          method: 'POST', body: JSON.stringify({ content, password: password || undefined }),
        }).then((next) => {
          setPreview(next)
          const sel = {}
          for (const entry of next.entries) sel[entry.index] = !entry.duplicate
          setSelected(sel)
        }).catch((err) => setError(err.message)).finally(() => setBusy(false))
      }
      const runConfirm = () => {
        setBusy(true); setError('')
        const indexes = Object.entries(selected).filter(([, v]) => v).map(([k]) => Number(k))
        api('/dsh-relay-keeper/import/confirm', {
          method: 'POST', body: JSON.stringify({ importId: preview.importId, indexes }),
        }).then((next) => {
          state = next; emit(); setReport(next.report); setPreview(null); setContent(''); setPassword('')
        }).catch((err) => setError(err.message)).finally(() => setBusy(false))
      }
      return h('div', { style: card },
        h('h3', { style: { margin: '0 0 6px', fontSize: 18 } }, `🧺 ${t.importTitle}`),
        h('div', { style: { fontSize: 13, color: '#7d8f85', marginBottom: 12 } }, t.importHint),
        h('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' } },
          h('input', { type: 'file', accept: '.json,application/json', onChange: onFile }),
          h('input', { type: 'password', autoComplete: 'off', value: password, placeholder: t.importPassword,
            style: { ...inputStyle, width: 220, padding: '8px 12px', fontSize: 13 },
            onChange: (e) => setPassword(e.target.value) }),
          h('button', { style: btnPrimary, disabled: busy || !content.trim(), onClick: runPreview }, t.importPreview)),
        h('textarea', { value: content, rows: 3, placeholder: '{ "version": "4.0", ... }',
          style: { ...inputStyle, marginTop: 10, fontFamily: 'ui-monospace, monospace', fontSize: 12 },
          onChange: (e) => setContent(e.target.value) }),
        error ? h('div', { style: { color: '#dc2626', marginTop: 10, fontSize: 14 } }, error) : null,
        report ? h('div', { style: { color: '#0a4d32', marginTop: 10, fontSize: 14 } },
          `✓ ${report.imported} · skip ${report.skipped}`,
          (report.warnings ?? []).map((w, i) => h('div', { key: i, style: { color: '#92600a' } }, w))) : null,
        preview ? h('div', { style: { marginTop: 14 } },
          (preview.warnings ?? []).map((w, i) =>
            h('div', { key: `w${i}`, style: { color: '#92600a', fontSize: 13 } }, w)),
          preview.entries.map((entry) => h('label', {
            key: entry.index,
            style: { display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', borderTop: '1px solid #eef3f0', fontSize: 14 },
          },
          h('input', { type: 'checkbox', checked: selected[entry.index] === true,
            onChange: (e) => setSelected((s) => ({ ...s, [entry.index]: e.target.checked })) }),
          h('b', null, entry.name),
          h('span', { style: { color: '#7d8f85' } }, entry.origin),
          h('span', { style: { color: '#5c6f63' } }, entry.panelHint ?? entry.siteTypeRaw ?? ''),
          entry.hasAccessToken ? h('span', null, '🔑') : null,
          entry.hasApiKey ? h('span', null, 'sk-') : null,
          entry.duplicate ? h('span', { style: { color: '#92600a' } }, 'duplicate') : null)),
          h('button', { style: { ...btnPrimary, marginTop: 12 }, disabled: busy, onClick: runConfirm },
            t.importConfirm)) : null)
    }

    function TrendChart({ byDay }) {
      const days = byDay ?? []
      if (!days.length) return null
      const max = Math.max(1, ...days.map((d) => d.total ?? 0))
      const W = 700; const H = 180; const bw = W / days.length
      const seg = (x, yBase, value, color) => {
        const height = (value / max) * (H - 30)
        return h('rect', { x: x + 3, y: yBase - height, width: bw - 6, height, fill: color, rx: 2 })
      }
      return h('div', { style: card },
        h('h3', { style: { marginTop: 0 } }, `📈 ${t.trend14}`),
        h('svg', { viewBox: `0 0 ${W} ${H}`, style: { width: '100%', display: 'block' } },
          days.map((d, i) => {
            const x = i * bw
            let y = H - 22
            const parts = []
            for (const [value, color] of [[d.cacheRead ?? 0, '#a7e8c8'], [d.input ?? 0, '#ff9ec0'], [d.output ?? 0, '#ffc38a']]) {
              if (value > 0) { parts.push(seg(x, y, value, color)); y -= (value / max) * (H - 30) }
            }
            return h('g', { key: d.date },
              h('title', null, `${d.date} · ${fmtTokens(d.total)}`),
              parts,
              h('text', { x: x + bw / 2, y: H - 6, fontSize: 10, fill: '#93a69a', textAnchor: 'middle' },
                d.date.slice(5)))
          })),
        h('div', { style: { display: 'flex', gap: 16, fontSize: 13, color: '#7d8f85' } },
          h('span', null, '■ ', t.cache), h('span', null, '■ ', t.input), h('span', null, '■ ', t.output)))
    }

    function KpiRow({ sites }) {
      const { usage: u } = useStore()
      React.useEffect(() => { if (!usage) void loadUsage() }, [])
      const byCurrency = {}
      let alerts = 0
      for (const site of sites) {
        const b = site.status?.balance
        if (b && Number.isFinite(b.amount)) byCurrency[b.currency] = (byCurrency[b.currency] ?? 0) + b.amount
        if (['low', 'critical', 'exhausted'].includes(site.status?.level)) alerts += 1
      }
      const balanceText = Object.entries(byCurrency)
        .map(([cur, amount]) => fmtMoney(amount, cur)).join(' + ') || '—'
      const kpi = (emoji, label, value, sub, tint) => h('div', {
        style: { ...card, padding: '16px 20px', background: `linear-gradient(150deg, ${C.cardBg}, ${tint})` },
      },
        h('div', { style: { fontSize: 13, color: C.sub, fontWeight: 800 } }, `${emoji} ${label}`),
        h('div', { style: { fontSize: 29, fontWeight: 800, margin: '2px 0', color: C.ink } }, value),
        h('div', { style: { fontSize: 13, color: C.sub } }, sub))
      const todayBucket = u?.periods?.today?.today
      return h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14 } },
        kpi('👛', t.totalBalance, balanceText, `${sites.length} sites`, '#fff0f5'),
        kpi('💸', t.todayCost, todayBucket?.pricedCalls ? fmtCost(todayBucket.cost, todayBucket.costCurrency) : '—',
          u ? `${t.todayTokens} ${fmtTokens(u.today.total)} · ${u.today.calls} ${t.calls}` : '', '#fff7ec'),
        kpi('🌙', t.monthTokens, u?.month ? fmtTokens(u.month.total) : '—',
          u?.month ? `${t.calls} ${u.month.calls}` : '', '#f1edff'),
        kpi('🎯', t.cacheHit, u?.today.cacheHitRate !== undefined ? `${Math.round(u.today.cacheHitRate * 100)}%` : '—',
          `${t.alertSites} ${alerts}`, '#e9f9f1'))
    }

    function SiteCard({ site }) {
      const status = site.status ?? { level: 'unknown', windows: [] }
      const style = LEVEL_STYLE[status.level] ?? LEVEL_STYLE.unknown
      const tightest = [...(status.windows ?? [])].sort((a, b) => (a.remainingPct ?? 101) - (b.remainingPct ?? 101))[0]
      return h('div', {
        style: { ...card, borderColor: status.level === 'ok' || status.level === 'unknown' ? '#e4ece7' : style.border },
        onClick: () => { currentSiteId = site.id; emit() },
      },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 12 } },
        h('div', {
          style: {
            width: 48, height: 48, borderRadius: '50%', display: 'grid', placeItems: 'center',
            fontSize: 25, background: `linear-gradient(145deg, ${style.bg}, #fff7ec)`,
            border: `2px solid ${style.border}`,
          },
        }, PANEL_EMOJI[site.panel] ?? '🧸'),
        h('div', null,
          h('div', { style: { fontWeight: 800, fontSize: 17, display: 'flex', gap: 8, alignItems: 'center', whiteSpace: 'nowrap' } },
            site.name, badge(site)),
          h('div', { style: { fontSize: 13, color: '#93a69a' } }, site.origin)),
        h('div', { style: { marginLeft: 'auto', textAlign: 'right' } },
          h('div', { style: { fontSize: 25, fontWeight: 800 } },
            status.balance ? fmtMoney(status.balance.amount, status.balance.currency) : '—'),
          h('div', { style: { fontSize: 12, color: '#93a69a' } }, t.balance))),
      tightest ? h('div', { style: { marginTop: 14 } },
        bar(tightest.remainingPct, tightest.level),
        h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 13, color: '#7d8f85', marginTop: 7 } },
          h('span', null, `${tightest.label} ${t.remaining} ${tightest.remainingPct?.toFixed(1) ?? '—'}%`),
          h('span', null, tightest.resetsAt ? `${t.resets} ${new Date(tightest.resetsAt).toLocaleString()}` : ''))) : null,
      h('div', { style: { display: 'flex', justifyContent: 'space-between', marginTop: 12, fontSize: 13, color: '#7d8f85' } },
        h('span', null, `${t.checkin}：${status.checkin?.state === 'done' ? t.checkinDone
          : status.checkin?.state === 'pending' ? t.checkinPending : t.checkinUnknown}`),
        h('button', {
          style: { ...btnGhost, padding: '4px 12px', fontSize: 13 },
          onClick: (e) => {
            e.stopPropagation()
            void api('/dsh-relay-keeper/sites', {
              method: 'POST', body: JSON.stringify({ action: 'remove', id: site.id }),
            }).then((next) => { state = next; emit() }).catch(() => {})
          },
        }, t.remove)),
      site.daysLeft !== undefined ? h('div', { style: { fontSize: 13, color: '#7d8f85', marginTop: 8 } },
        `${t.daysLeft} ${site.daysLeft} ${t.days}`) : null,
      site.snapshot?.lastError && !status.balance
        ? h('div', { style: { fontSize: 13, color: '#b45309', marginTop: 8 } }, site.snapshot.lastError) : null,
      h(Sparkline, { points: site.history }),
      (site.snapshot?.announcements ?? []).slice(0, 2).map((a, i) => h('div', {
        key: i, style: { fontSize: 13, color: '#5c6f63', marginTop: 8, borderLeft: '3px solid #bdeeda', paddingLeft: 10 },
      }, `${t.announcements}：${a.title ?? a.content ?? ''}`)),
      h(KeyRow, { site }),
      h(AccountRow, { site }))
    }

    function AddSite() {
      const [url, setUrl] = React.useState('')
      const [detected, setDetected] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const [form, setForm] = React.useState({ name: '', providerRoute: '', credentialRef: '', allowLocal: false, panelOverride: '', apiKey: '', accountToken: '', accountUserId: '', username: '', accountPassword: '' })
      const runDetect = () => {
        setBusy(true); setError('')
        api('/dsh-relay-keeper/detect', {
          method: 'POST', body: JSON.stringify({ url, allowLocal: form.allowLocal }),
        }).then(setDetected).catch((err) => setError(err.message)).finally(() => setBusy(false))
      }
      const save = () => {
        setBusy(true); setError('')
        const { apiKey, accountToken, accountUserId, username, accountPassword, ...rest } = form
        api('/dsh-relay-keeper/sites', {
          method: 'POST', body: JSON.stringify({ url, ...rest }),
        }).then(async (next) => {
          state = next; emit()
          const site = detected?.origin ? next.sites.find((s) => s.origin === detected.origin) : null
          const failures = []
          if (site) {
            // Secrets go straight to the dsh credential store, keyed by site id.
            // Account login is available right here in the add form, not only
            // on the saved site card. Password is exchanged host-side for a
            // session token and never persisted.
            const steps = []
            if (apiKey.trim()) steps.push(['/dsh-relay-keeper/credential', { id: site.id, key: apiKey }])
            if (accountToken.trim()) steps.push(['/dsh-relay-keeper/account', { id: site.id, token: accountToken, userId: accountUserId }])
            else if (username.trim() && accountPassword) steps.push(['/dsh-relay-keeper/login', { id: site.id, username, password: accountPassword }])
            for (const [path, body] of steps) {
              try {
                state = await api(path, { method: 'POST', body: JSON.stringify(body) })
                emit()
              } catch (err) { failures.push(err.message) }
            }
          }
          setForm((f) => ({ ...f, apiKey: '', accountToken: '', accountPassword: '' }))
          setDetected(null); setUrl('')
          if (failures.length) setError(t.accountFailed + failures.join('; '))
        }).catch((err) => setError(err.message)).finally(() => setBusy(false))
      }
      const set = (key) => (e) => setForm((f) => ({
        ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value,
      }))
      return h('div', { style: card },
        h('h3', { style: { margin: '0 0 14px', fontSize: 18 } }, `➕ ${t.add}`),
        h('div', { style: { display: 'flex', gap: 10 } },
          h('input', { style: inputStyle, value: url, placeholder: t.urlPh, onChange: (e) => {
            const v = e.target.value; setUrl(v)
            // Public sites must never carry the local/LAN exception: if the
            // typed host is not loopback/private, force the box unchecked.
            try {
              const host = new URL(v.includes('://') ? v : `https://${v}`).hostname
              const local = host === 'localhost' || host.endsWith('.local') ||
                /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|\[::1\])/.test(host)
              if (!local) setForm((f) => (f.allowLocal ? { ...f, allowLocal: false } : f))
            } catch { /* incomplete URL */ }
          } }),
          h('button', { style: btnPrimary, disabled: busy || !url, onClick: runDetect },
            busy ? t.detecting : t.detect)),
        h('label', { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 10, fontSize: 14 } },
          h('input', { type: 'checkbox', checked: form.allowLocal, onChange: set('allowLocal') }), t.allowLocal),
        error ? h('div', { style: { color: '#dc2626', marginTop: 10 } }, error) : null,
        detected ? h('div', {
          style: {
            marginTop: 16, border: `2px dashed ${C.line}`, background: 'linear-gradient(150deg,#fff5f9,#f2fbf5)',
            borderRadius: 24, padding: 18, color: '#43303c',
          },
        },
        h('div', { style: { fontSize: 17, fontWeight: 800 } },
          `${detected.panelLabel} · ${t.confidence} ${detected.confidence}`),
        h('div', { style: { fontSize: 13, color: '#3d6b55', margin: '4px 0 10px' } },
          [detected.siteName, detected.version && `v${detected.version}`, detected.apiBaseUrl]
            .filter(Boolean).join(' · ')),
        h('div', { style: { fontWeight: 700, marginBottom: 6 } }, t.evidence),
        (detected.evidence ?? []).map((ev, i) => h('div', { key: i, style: { fontSize: 14, marginTop: 4 } },
          h('span', { style: { color: ev.ok ? '#079e66' : '#c0564b', fontWeight: 800 } }, ev.ok ? '✓ ' : '✗ '),
          ev.text)),
        h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 14 } },
          h('input', { style: inputStyle, placeholder: t.name, value: form.name, onChange: set('name') }),
          h('input', { style: inputStyle, placeholder: t.route, value: form.providerRoute, onChange: set('providerRoute') }),
          h('input', { style: inputStyle, placeholder: t.credRef, value: form.credentialRef, onChange: set('credentialRef') }),
          h('input', {
            style: inputStyle, type: 'password', autoComplete: 'off',
            placeholder: t.apiKey, value: form.apiKey, onChange: set('apiKey'),
          }),
          h('select', { style: inputStyle, value: form.panelOverride, onChange: set('panelOverride') },
            h('option', { value: '' }, `${t.autoPanel}（${detected.panelLabel}）`),
            Object.entries(state?.panels ?? {}).map(([id, meta]) =>
              h('option', { key: id, value: id }, `${t.manualPanel}：${meta.label}`)))),
        h('div', { style: { marginTop: 16, borderTop: '1px solid #d8efe2', paddingTop: 14 } },
          h('div', { style: { fontWeight: 800, fontSize: 15 } }, t.accountOptional),
          h('div', { style: { fontSize: 13, color: '#5c6f63', margin: '4px 0 10px' } }, t.accountHint),
          h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 } },
            h('input', { style: inputStyle, type: 'password', autoComplete: 'off', placeholder: t.accountToken, value: form.accountToken, onChange: set('accountToken') }),
            h('input', { style: inputStyle, placeholder: t.accountUserId, value: form.accountUserId, onChange: set('accountUserId') }),
            h('input', { style: inputStyle, autoComplete: 'off', placeholder: t.username, value: form.username, onChange: set('username') }),
            h('input', { style: inputStyle, type: 'password', autoComplete: 'off', placeholder: t.password, value: form.accountPassword, onChange: set('accountPassword') }))),
        h('button', { style: { ...btnPrimary, width: '100%', marginTop: 14, padding: 13 }, disabled: busy, onClick: save }, t.save)) : null)
    }

    function PriceEditor({ model }) {
      const [open, setOpen] = React.useState(false)
      const existing = state?.settings?.modelPrices?.[model] ?? usage?.modelPrices?.[model] ?? {}
      const [form, setForm] = React.useState({
        input: existing.input ?? '', output: existing.output ?? '', cacheRead: existing.cacheRead ?? '',
      })
      const save = () => {
        const prices = { ...(state?.settings?.modelPrices ?? {}) }
        const entry = {}
        for (const key of ['input', 'output', 'cacheRead']) {
          const v = Number(form[key])
          if (form[key] !== '' && Number.isFinite(v) && v >= 0) entry[key] = v
        }
        if (entry.input === undefined && entry.output === undefined) delete prices[model]
        else prices[model] = { ...entry, currency: 'USD' }
        api('/dsh-relay-keeper/settings', {
          method: 'POST', body: JSON.stringify({ modelPrices: prices }),
        }).then((next) => { state = next; emit(); setOpen(false); void loadUsage() }).catch(() => {})
      }
      if (!open) return h('button', {
        style: { ...btnGhost, padding: '3px 12px', fontSize: 12 },
        onClick: () => setOpen(true),
      }, `✎ ${t.setPrice}`)
      const field = (key, ph) => h('input', {
        value: form[key], placeholder: ph, inputMode: 'decimal',
        style: { ...inputStyle, width: 110, padding: '6px 12px', fontSize: 13 },
        onChange: (e) => setForm((f) => ({ ...f, [key]: e.target.value })),
      })
      return h('span', { style: { display: 'inline-flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
        field('input', t.inputPrice), field('cacheRead', t.cachePrice), field('output', t.outputPrice),
        h('button', { style: { ...btnPrimary, padding: '6px 16px', fontSize: 13 }, onClick: save }, t.save))
    }

    function UsagePage() {
      const { usage: u, state: s } = useStore()
      const [budgetInput, setBudgetInput] = React.useState('')
      const [period, setPeriod] = React.useState('today')
      React.useEffect(() => { void loadUsage() }, [])
      if (!u) return h('div', { style: card }, `🐱 ${t.loading}`)
      const view = u.periods?.[period] ?? u
      const periodBucket = period === 'today' ? view.today
        : period === 'month' ? view.month : view.range
      const kpi = (emoji, label, value, sub, tint) => h('div', {
        style: { ...card, background: `linear-gradient(150deg, ${C.cardBg}, ${tint})` },
      },
      h('div', { style: { fontSize: 14, color: C.sub, fontWeight: 800 } }, `${emoji} ${label}`),
      h('div', { style: { fontSize: 34, fontWeight: 800, margin: '4px 0', color: C.ink } }, value),
      h('div', { style: { fontSize: 13, color: C.sub } }, sub))
      const costText = (bucket) => bucket?.pricedCalls
        ? fmtCost(bucket.cost, bucket.costCurrency) : '—'
      const siteName = (id) => (s?.sites ?? []).find((x) => x.id === id)?.name ?? id
      const budget = s?.settings?.budgetMonthlyTokens
      const monthTotal = u.month?.total ?? 0
      const budgetPct = budget ? Math.min(100, (monthTotal / budget) * 100) : undefined
      const modelRows = [...(view.byModel ?? [])]
        .sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0) || b.total - a.total)
      const totalCost = modelRows.reduce((sum, r) => sum + (r.cost ?? 0), 0)
      const rankEmoji = ['🥇', '🥈', '🥉']
      const gridCols = 'minmax(150px,2.2fr) .8fr 1.4fr .9fr 1fr'
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 16, fontFamily: C.font } },
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 14 } },
          kpi('💸', t.todayCost, costText(u.periods?.today?.today),
            `${t.todayTokens} ${fmtTokens(u.today.total)} · ${u.today.calls} ${t.calls}`, '#fff0f5'),
          kpi('🗓️', t.weekCost, costText(u.periods?.week?.range),
            `${fmtTokens(u.periods?.week?.range?.total)} tok`, '#fff7ec'),
          kpi('🌙', t.monthCost, costText(u.periods?.month?.range),
            u.month ? `${t.monthTokens} ${fmtTokens(u.month.total)}` : '', '#f1edff'),
          kpi('🎯', t.cacheHit, u.today.cacheHitRate !== undefined ? `${Math.round(u.today.cacheHitRate * 100)}%` : '—',
            `${t.cache} ${fmtTokens(u.today.cacheRead)}`, '#e9f9f1')),
        h('div', { style: card },
          h('div', { style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' } },
            h('b', null, `🐷 ${t.budget}`),
            budget ? h('span', null, `${fmtTokens(monthTotal)} / ${fmtTokens(budget)} (${budgetPct.toFixed(1)}%)`) : null,
            h('input', { value: budgetInput, placeholder: t.budgetPh, inputMode: 'numeric',
              style: { ...inputStyle, width: 220, padding: '7px 14px', fontSize: 13, borderRadius: 999 },
              onChange: (e) => setBudgetInput(e.target.value) }),
            h('button', { style: { ...btnGhost, padding: '7px 16px', fontSize: 13 },
              onClick: () => api('/dsh-relay-keeper/settings', {
                method: 'POST',
                body: JSON.stringify({ budgetMonthlyTokens: budgetInput.trim() ? Number(budgetInput) : null }),
              }).then((next) => { state = next; emit() }).catch(() => {}) }, t.save)),
          budget ? h('div', { style: { marginTop: 12 } },
            bar(budgetPct, budgetPct >= 100 ? 'exhausted' : budgetPct >= 80 ? 'low' : 'ok')) : null),
        h(TrendChart, { byDay: u.byDay }),
        h('div', { style: card },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 } },
            h('h3', { style: { margin: 0 } }, `🧾 ${t.byModel}`),
            h('span', { style: { display: 'flex', gap: 6, marginLeft: 'auto' } },
              [['today', t.periodToday], ['week', t.periodWeek], ['month', t.periodMonth]].map(([id, label]) =>
                h('button', {
                  key: id, onClick: () => setPeriod(id),
                  style: {
                    border: 0, cursor: 'pointer', borderRadius: 999, padding: '6px 18px', fontSize: 14,
                    fontWeight: 800, fontFamily: C.font,
                    background: period === id ? `linear-gradient(135deg, ${C.pink}, ${C.peach})` : C.softBg,
                    color: period === id ? '#fff' : C.sub,
                  },
                }, label)))),
          h('div', { style: { fontSize: 12.5, color: C.faint, marginBottom: 8 } },
            `${t.priceHint}${periodBucket && periodBucket.calls > periodBucket.pricedCalls
              ? ` · ${periodBucket.calls - periodBucket.pricedCalls} ${t.unpriced}` : ''}`),
          h('div', { style: { overflowX: 'auto' } },
            h('div', { style: { minWidth: 640 } },
              h('div', { style: { display: 'grid', gridTemplateColumns: gridCols, gap: 10, fontSize: 13, color: C.faint, paddingBottom: 6, fontWeight: 700 } },
                h('span', null, t.currentModel), h('span', null, t.calls),
                h('span', null, `${t.input} / ${t.cache} / ${t.output}`),
                h('span', null, t.costShare), h('span', { style: { textAlign: 'right' } }, t.estCost)),
              modelRows.map((row, i) => {
                const share = totalCost > 0 ? ((row.cost ?? 0) / totalCost) * 100 : 0
                return h('div', {
                  key: row.model,
                  style: { padding: '11px 0', borderTop: `1.5px dashed ${C.line}`, fontVariantNumeric: 'tabular-nums' },
                },
                h('div', { style: { display: 'grid', gridTemplateColumns: gridCols, gap: 10, alignItems: 'center' } },
                  h('span', { style: { minWidth: 0 } },
                    h('b', { style: { wordBreak: 'break-all' } }, `${rankEmoji[i] ?? '🐾'} ${row.model}`),
                    h('span', { style: { display: 'block', fontSize: 12, color: C.sub } },
                      priceText(priceOf(row.model)))),
                  h('span', null, String(row.calls)),
                  h('span', { style: { fontSize: 13.5 } },
                    `${fmtTokens(row.input)} / ${fmtTokens(row.cacheRead)} / ${fmtTokens(row.output)}`),
                  h('span', null,
                    h('span', { style: { display: 'block', height: 9, borderRadius: 99, background: C.softBg, overflow: 'hidden' } },
                      h('span', { style: { display: 'block', height: '100%', width: `${share}%`, borderRadius: 99, background: `linear-gradient(90deg, ${C.pink}, ${C.peach})` } })),
                    h('span', { style: { fontSize: 12, color: C.sub } }, `${share.toFixed(1)}%`)),
                  h('span', { style: { textAlign: 'right', fontWeight: 800, fontSize: 17 } },
                    row.pricedCalls ? fmtCost(row.cost, row.costCurrency) : '—')),
                h('div', { style: { marginTop: 6 } }, h(PriceEditor, { model: row.model })))
              }),
              modelRows.length ? null : h('div', { style: { color: C.sub, padding: '14px 0' } }, '🐱 —')))),
        h('div', { style: card },
          h('h3', { style: { marginTop: 0 } }, `🏠 ${t.bySite}`),
          [...(view.bySite ?? [])].sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0)).map((row) =>
            h('div', {
              key: row.siteId,
              style: { display: 'flex', justifyContent: 'space-between', gap: 12, padding: '10px 0', borderTop: `1.5px dashed ${C.line}`, flexWrap: 'wrap' },
            },
            h('b', null, siteName(row.siteId)),
            h('span', { style: { color: C.sub, fontSize: 13.5 } },
              `${fmtTokens(row.total)} tok · ${row.calls} ${t.calls}`),
            h('b', null, row.pricedCalls ? fmtCost(row.cost, row.costCurrency) : '—')))),
        h('div', { style: card },
          h('h3', { style: { marginTop: 0 } }, `💬 ${t.sessions}`),
          (view.bySession ?? []).slice(0, 10).map((row) => h('div', {
            key: row.sessionId,
            style: { display: 'flex', justifyContent: 'space-between', gap: 12, padding: '9px 0', borderTop: `1.5px dashed ${C.line}`, flexWrap: 'wrap' },
          },
          h('span', { style: { fontFamily: 'ui-monospace, monospace', fontSize: 13 } },
            `${String(row.sessionId).slice(0, 18)}${row.model ? ` · ${row.model}` : ''}`),
          h('span', null, `${fmtTokens(row.total)} tok${row.pricedCalls ? ` · ${fmtCost(row.cost, row.costCurrency)}` : ''}`)))))
    }

    function Diagnostics() {
      const { state: s } = useStore()
      const capWord = {
        supported: t.capSupported, 'no-permission': t.capNoPerm,
        unsupported: t.capUnsupported, unknown: t.capUnknown, unverified: t.capUnverified,
      }
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
        (s?.sites ?? []).map((site) => h('div', { key: site.id, style: card },
          h('div', { style: { display: 'flex', gap: 10, alignItems: 'center' } },
            h('b', { style: { fontSize: 16 } }, site.name), badge(site),
            h('span', { style: { color: '#93a69a', fontSize: 13 } }, site.origin)),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 } },
            Object.entries(site.capabilities ?? {}).map(([cap, value]) => h('span', {
              key: cap,
              style: {
                fontSize: 13, borderRadius: 999, padding: '4px 12px',
                background: value === 'supported' ? '#e5f7ee' : '#eef3f0',
                color: value === 'supported' ? '#0a4d32' : '#5c6f63',
              },
            }, `${cap}: ${capWord[value] ?? value}`))),
          (site.evidence ?? []).map((ev, i) => h('div', { key: i, style: { fontSize: 13, marginTop: 6, color: '#5c6f63' } },
            ev.ok ? '✓ ' : '✗ ', ev.text)),
          site.snapshot?.lastError
            ? h('div', { style: { color: '#dc2626', fontSize: 13, marginTop: 8 } }, site.snapshot.lastError) : null)))
    }

    function Dashboard() {
      const { state: s } = useStore()
      const [tab, setTab] = React.useState('overview')
      React.useEffect(() => {
        const timer = setInterval(() => {
          if (document.hidden) return
          void api('/dsh-relay-keeper/refresh', { method: 'POST', body: '{}' })
            .then((next) => { state = next; emit() }).catch(() => {})
        }, 60000)
        return () => clearInterval(timer)
      }, [])
      if (!s) return h('div', { style: { padding: 24 } }, t.loading)
      const tabs = [['overview', t.overview], ['usage', t.usage], ['diagnostics', t.diagnostics]]
      return h('div', { style: { padding: '22px 26px', maxWidth: 980, display: 'flex', flexDirection: 'column', gap: 16, fontFamily: C.font, color: C.ink } },
        h('div', {
          style: {
            borderRadius: 30, padding: '22px 26px', color: '#5b3348',
            background: 'linear-gradient(120deg, #ffe3ee, #fff3e2 55%, #e2f8ec)',
            border: `2px solid ${C.line}`, position: 'relative', overflow: 'hidden',
          },
        },
          h('div', { style: { fontSize: 40, position: 'absolute', right: 22, top: 14, opacity: 0.9 } }, '🐱'),
          h('div', { style: { fontSize: 15, position: 'absolute', right: 84, bottom: 12, opacity: 0.55 } }, '🐾 🐾'),
          h('h2', { style: { margin: 0, fontSize: 27, fontWeight: 800 } }, `🎀 ${t.title}`),
          h('p', { style: { margin: '5px 0 0', opacity: 0.75, fontWeight: 600 } }, t.sub)),
        h('div', { style: { display: 'flex', gap: 6 } },
          tabs.map(([id, label]) => h('button', {
            key: id, onClick: () => setTab(id),
            style: {
              border: 0, cursor: 'pointer', borderRadius: 999, padding: '9px 22px', fontSize: 15,
              fontWeight: 800, fontFamily: C.font,
              background: tab === id ? `linear-gradient(135deg, ${C.pink}, ${C.peach})` : C.softBg,
              color: tab === id ? '#fff' : C.sub,
              boxShadow: tab === id ? '0 6px 16px rgba(242,82,138,.30)' : 'none',
            },
          }, label)),
          h('label', {
            style: { display: 'flex', gap: 7, alignItems: 'center', marginLeft: 'auto', fontSize: 14 },
          },
          h('input', {
            type: 'checkbox', checked: s.settings?.capsuleEnabled !== false,
            onChange: (e) => api('/dsh-relay-keeper/settings', {
              method: 'POST', body: JSON.stringify({ capsuleEnabled: e.target.checked }),
            }).then((next) => { state = next; emit() }).catch(() => {}),
          }), t.capsule),
          h('button', {
            style: btnGhost,
            onClick: () => api('/dsh-relay-keeper/refresh', { method: 'POST', body: '{"force":true}' })
              .then((next) => { state = next; emit() }).catch(() => {}),
          }, t.refresh)),
        tab === 'overview' ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
          h(KpiRow, { sites: s.sites }),
          s.sites.length
            ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', gap: 14 } },
              s.sites.map((site) => h(SiteCard, { key: site.id, site })))
            : h('div', { style: card }, t.noSites),
          h(AddSite),
          h(ImportPanel)) : null,
        tab === 'usage' ? h(UsagePage) : null,
        tab === 'diagnostics' ? h(Diagnostics) : null)
    }

    function SidebarCard() {
      const { state: s } = useStore()
      const site = currentSite()
      if (!s || !site) return null
      const status = site.status ?? { level: 'unknown' }
      return h('div', {
        style: {
          background: 'linear-gradient(150deg,#ff9ec0,#ffb26b)', color: '#fff',
          borderRadius: 24, padding: 16, margin: 8, fontFamily: C.font, boxShadow: '0 10px 24px rgba(242,82,138,.30)',
        },
      },
      h('div', { style: { fontSize: 13, opacity: 0.9, fontWeight: 700 } }, `🐱 ${t.nav}`),
      h('div', { style: { fontSize: 26, fontWeight: 800 } },
        status.balance ? fmtMoney(status.balance.amount, status.balance.currency)
          : status.tightestPct !== undefined ? `${Math.round(status.tightestPct)}%` : '—'),
      h('div', { style: { fontSize: 13, opacity: 0.85 } }, site.name))
    }

    // Per-session usage strip under the composer, fed by the host's
    // tokenUsage projection (provider-reported totals; zero extra
    // inference cost). Hidden until the projection carries a value.
    function ComposerDock(props) {
      const usage = typeof props?.useProjection === 'function'
        ? props.useProjection('tokenUsage') : undefined
      if (!usage) return null
      const input = usage.uncachedInputTokens ?? 0
      const cache = usage.cacheReadTokens ?? 0
      const output = usage.outputTokens ?? 0
      const total = input + cache + (usage.cacheWriteTokens ?? 0) + output
      if (!total) return null
      const hitRate = input + cache > 0 ? Math.round((cache / (input + cache)) * 100) : null
      return h('div', {
        style: {
          display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12.5,
          color: C.sub, padding: '4px 10px', fontFamily: C.font,
        },
      },
      h('span', null, `🐾 ${t.sessionUsage} `, h('b', { style: { color: C.ink } }, fmtTokens(total))),
      h('span', null, `${t.input} ${fmtTokens(input + cache)}`),
      h('span', null, `${t.output} ${fmtTokens(output)}`),
      hitRate !== null ? h('span', null, `${t.cacheHit} ${hitRate}%`) : null)
    }

    function NavIcon(props) {
      const size = (props && props.size) || 16
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      h('circle', { cx: 12, cy: 12, r: 9 }),
      h('path', { d: 'M12 7v5l3 3' }))
    }

    function apply(ctx) {
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section', id: 'relay-keeper', order: 46, label: () => t.nav,
      }, () => h(Dashboard)))
      try {
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon', id: 'relay-keeper',
        }, (props) => h(NavIcon, props)))
      } catch { /* optional slot */ }
      try {
        ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
          name: 'conversation.input.right', id: 'relay-keeper-capsule', order: 1002,
          // Resolve the per-session model directory so the popover can
          // really switch models via directory.select(). Guarded: when
          // the service is absent the popover degrades to a read-only
          // imported-model list.
          inject: (sessionId) => {
            try {
              const directories = ctx.get?.('modelDirectories', false) ?? ctx.modelDirectories
              return { directory: directories?.directoryFor?.(sessionId) }
            } catch { return {} }
          },
        }, (props) => h(Capsule, props)))
      } catch { /* optional slot */ }
      try {
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock', id: 'relay-keeper-usage', order: 1002,
        }, (props) => h(ComposerDock, props)))
      } catch { /* optional slot */ }
      try {
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action', id: 'relay-keeper-card',
        }, () => h(SidebarCard)))
      } catch { /* optional slot */ }
    }

    exports.apply = apply
    exports.inject = inject
    exports.name = name
    return module.exports
  },
})
