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
    const inject = ['slots']
    const zh = typeof navigator !== 'undefined' && /^zh/i.test(navigator.language || '')
    const t = zh ? {
      nav: '中转站管家', title: '中转站管家', sub: '九种面板自动识别 · 余额额度 · Token 记账',
      add: '添加站点', urlPh: '粘贴任意网址：面板页 / 登录页 / 用量页 / 推理地址',
      detect: '识别', detecting: '识别中…', save: '保存并同步', name: '名称（可空）',
      route: '绑定 provider 路由（可空）', credRef: '凭据引用名（可空，Key 存 dsh 凭据库）',
      allowLocal: '本机/内网面板（显式例外）', evidence: '识别证据', confidence: '置信度',
      balance: '账户余额', todayUsed: '今日已用', refresh: '立即刷新', open: '打开站点',
      overview: '总览', usage: 'Token 用量', diagnostics: '诊断', noSites: '还没有站点，填个网址试试',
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
      sessionUsage: '本会话', matched: '当前模型所在站',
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
      sessionUsage: 'This session', matched: 'Current model site',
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

    const LEVEL_STYLE = {
      ok: { fg: '#0a4d32', bg: '#e5f7ee', border: '#7fe3b6', solid: '#0dbd7a', icon: '✓' },
      low: { fg: '#92600a', bg: '#fef6e0', border: '#f6d9a0', solid: '#f5a623', icon: '!' },
      critical: { fg: '#991b1b', bg: '#feecea', border: '#f5c6c0', solid: '#ef4444', icon: '!' },
      exhausted: { fg: '#991b1b', bg: '#feecea', border: '#f5c6c0', solid: '#dc2626', icon: '✕' },
      unknown: { fg: '#5c6f63', bg: '#eef3f0', border: '#d7e0da', solid: '#98a69d', icon: '?' },
    }
    const PANEL_COLOR = {
      'new-api': ['#e7efff', '#2f6fed'], 'one-api': ['#e7efff', '#2f6fed'],
      veloera: ['#e7efff', '#2f6fed'], 'super-api': ['#e7efff', '#2f6fed'],
      voapi: ['#e7efff', '#2f6fed'], 'one-hub': ['#e0f2fe', '#0284c7'],
      'done-hub': ['#e0f2fe', '#0284c7'], sub2api: ['#efeaff', '#6a4ae0'],
      anyrouter: ['#fff1e5', '#ea580c'], custom: ['#eef1ef', '#68766e'],
    }
    const fmtMoney = (amount, currency) => {
      if (!Number.isFinite(amount)) return '—'
      const sym = currency === 'CNY' ? '¥' : currency === 'USD' ? '$' : ''
      return `${sym}${amount.toFixed(2)}${sym ? '' : ` ${currency ?? ''}`}`
    }
    const fmtTokens = (n) => {
      if (!Number.isFinite(n)) return '—'
      if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`
      if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`
      return String(Math.round(n))
    }
    const badge = (site) => {
      const [bg, fg] = PANEL_COLOR[site.panel] ?? PANEL_COLOR.custom
      return h('span', {
        style: { background: bg, color: fg, fontSize: 12, fontWeight: 700, borderRadius: 999, padding: '3px 10px' },
      }, site.panelLabel ?? site.panel ?? '—')
    }
    const bar = (pct, level) => h('div', {
      style: { height: 10, borderRadius: 99, background: '#e6ede9', overflow: 'hidden' },
    }, h('div', {
      style: {
        height: '100%', borderRadius: 99,
        width: `${Math.max(0, Math.min(100, pct ?? 0))}%`,
        background: LEVEL_STYLE[level]?.solid ?? '#98a69d',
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
      React.useEffect(() => {
        if (!open) return undefined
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
      const site = currentSite(selection)
      if (!site) return null
      const status = site.status ?? { level: 'unknown', windows: [] }
      const style = LEVEL_STYLE[status.level] ?? LEVEL_STYLE.unknown
      const label = status.balance
        ? fmtMoney(status.balance.amount, status.balance.currency)
        : status.tightestPct !== undefined ? `${Math.round(status.tightestPct)}%` : t.unknown
      const popover = open
        ? h(Popover, { site, status, anchor, close: () => setOpen(false) }) : null
      return h('span', { style: { position: 'relative', display: 'inline-flex' } },
        h('button', {
          onClick: (e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            setAnchor({ right: window.innerWidth - rect.right, bottom: window.innerHeight - rect.top + 10 })
            setOpen(!open)
          },
          title: `${site.name} · ${site.panelLabel ?? ''}`,
          style: {
            display: 'inline-flex', alignItems: 'center', gap: 7, cursor: 'pointer',
            background: style.bg, border: `1.5px solid ${style.border}`, color: style.fg,
            fontWeight: 800, fontSize: 14, borderRadius: 999, padding: '5px 14px 5px 7px',
          },
        },
        h('span', {
          style: {
            width: 20, height: 20, borderRadius: '50%', background: style.solid, color: '#fff',
            display: 'grid', placeItems: 'center', fontSize: 13,
          },
        }, style.icon),
        label),
        popover && ReactDOM?.createPortal
          ? ReactDOM.createPortal(popover, document.body) : popover)
    }

    function Popover({ site, status, anchor, close }) {
      const style = LEVEL_STYLE[status.level] ?? LEVEL_STYLE.unknown
      const word = { ok: '额度充足', low: '额度偏低', critical: '额度告急', exhausted: '已用完', unknown: t.unknown }[status.level]
      return h('div', {
        style: {
          position: 'fixed',
          right: `clamp(8px, ${Math.max(8, anchor?.right ?? 16)}px, calc(100vw - min(420px, calc(100vw - 16px)) - 8px))`,
          bottom: Math.max(8, anchor?.bottom ?? 80),
          width: 'min(420px, calc(100vw - 16px))', boxSizing: 'border-box', zIndex: 1000,
          background: 'var(--dsw-alias-bg-base, #fff)', color: 'inherit',
          border: '1px solid #e2eae5', borderRadius: 22, padding: 20,
          boxShadow: '0 24px 60px rgba(10,60,40,.18)',
        },
      },
      h('div', { style: { display: 'flex', gap: 10, alignItems: 'center' } },
        h('b', { style: { fontSize: 18 } }, site.name), badge(site),
        h('button', { onClick: close, style: { marginLeft: 'auto', border: 0, background: 'none', cursor: 'pointer', fontSize: 16 } }, '✕')),
      h('div', { style: { color: '#84958a', fontSize: 13, margin: '3px 0 14px' } }, site.origin),
      h('div', {
        style: {
          background: style.bg, border: `1px solid ${style.border}`, borderRadius: 16,
          padding: '14px 16px', display: 'flex', gap: 12, alignItems: 'center',
        },
      },
      h('span', {
        style: {
          width: 42, height: 42, borderRadius: '50%', background: style.solid, color: '#fff',
          display: 'grid', placeItems: 'center', fontSize: 22, fontWeight: 800,
        },
      }, style.icon),
      h('div', null,
        h('div', { style: { fontSize: 19, fontWeight: 800, color: style.fg } }, word),
        h('div', { style: { fontSize: 14, opacity: 0.8 } },
          status.balance ? `${t.balance} ${fmtMoney(status.balance.amount, status.balance.currency)}` : (site.hasCredential ? t.unknown : t.keyNone),
          status.stale ? ` · ${t.stale}` : ''))),
      (status.windows ?? []).map((w) => h('div', { key: w.label, style: { marginTop: 16 } },
        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 7 } },
          h('span', { style: { fontWeight: 700, fontSize: 15 } }, w.label),
          h('span', { style: { fontSize: 22, fontWeight: 800 } },
            w.remainingPct !== undefined ? `${w.remainingPct.toFixed(1)}%` : '—',
            h('small', { style: { fontSize: 12, color: '#93a69a' } }, ` ${t.remaining}`))),
        bar(w.remainingPct, w.level),
        h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 13, color: '#84958a', marginTop: 6 } },
          h('span', null, w.used !== undefined ? `${t.todayUsed} ${fmtMoney(w.used, w.unit)}` : ''),
          h('span', null, w.resetsAt ? `${t.resets} ${new Date(w.resetsAt).toLocaleString()}` : '')))),
      h('div', { style: { marginTop: 14, fontSize: 14 } },
        `${t.checkin}：${status.checkin?.state === 'done' ? t.checkinDone
          : status.checkin?.state === 'pending' ? t.checkinPending : t.checkinUnknown}`),
      h('div', {
        style: {
          marginTop: 16, paddingTop: 14, borderTop: '1px solid #edf2ef',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        },
      },
      h('span', { style: { fontSize: 13, color: '#93a69a' } },
        status.fetchedAt ? `${t.updated} ${new Date(status.fetchedAt).toLocaleTimeString()}` : ''),
      h('span', null,
        h('a', { href: site.origin, target: '_blank', rel: 'noreferrer', style: { marginRight: 10 } }, t.open),
        h('button', {
          style: btnPrimary,
          onClick: () => api('/dsh-relay-keeper/refresh', {
            method: 'POST', body: JSON.stringify({ id: site.id, force: true }),
          }).then((next) => { state = next; emit() }).catch(() => {}),
        }, t.refresh))))
    }

    const btnPrimary = {
      border: 0, cursor: 'pointer', fontWeight: 700, borderRadius: 12, whiteSpace: 'nowrap',
      background: '#079e66', color: '#fff', padding: '9px 18px', fontSize: 14,
    }
    const btnGhost = {
      border: '1px solid #dce7df', cursor: 'pointer', fontWeight: 600, borderRadius: 12,
      background: 'transparent', color: 'inherit', padding: '9px 16px', fontSize: 14,
    }
    const inputStyle = {
      width: '100%', boxSizing: 'border-box', fontSize: 15, border: '1.5px solid #dce7df',
      borderRadius: 13, padding: '11px 14px', background: 'transparent', color: 'inherit',
    }
    const card = {
      border: '1px solid #e4ece7', borderRadius: 20, padding: '18px 20px',
      background: 'var(--dsw-alias-bg-base, #fff)',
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

    function SiteCard({ site }) {
      const status = site.status ?? { level: 'unknown', windows: [] }
      const style = LEVEL_STYLE[status.level] ?? LEVEL_STYLE.unknown
      const tightest = (status.windows ?? [])[0]
      return h('div', {
        style: { ...card, borderColor: status.level === 'ok' || status.level === 'unknown' ? '#e4ece7' : style.border },
        onClick: () => { currentSiteId = site.id; emit() },
      },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 12 } },
        h('div', {
          style: {
            width: 42, height: 42, borderRadius: 13, display: 'grid', placeItems: 'center',
            color: '#fff', fontWeight: 800, fontSize: 18, background: style.solid,
          },
        }, (site.name || '?').slice(0, 1)),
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
      h(KeyRow, { site }))
    }

    function AddSite() {
      const [url, setUrl] = React.useState('')
      const [detected, setDetected] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const [form, setForm] = React.useState({ name: '', providerRoute: '', credentialRef: '', allowLocal: false, panelOverride: '', apiKey: '' })
      const runDetect = () => {
        setBusy(true); setError('')
        api('/dsh-relay-keeper/detect', {
          method: 'POST', body: JSON.stringify({ url, allowLocal: form.allowLocal }),
        }).then(setDetected).catch((err) => setError(err.message)).finally(() => setBusy(false))
      }
      const save = () => {
        setBusy(true); setError('')
        const { apiKey, ...rest } = form
        api('/dsh-relay-keeper/sites', {
          method: 'POST', body: JSON.stringify({ url, ...rest }),
        }).then(async (next) => {
          state = next; emit()
          // Key goes straight to the dsh credential store, keyed by site id.
          if (apiKey.trim() && detected?.origin) {
            const site = next.sites.find((s) => s.origin === detected.origin)
            if (site) {
              state = await api('/dsh-relay-keeper/credential', {
                method: 'POST', body: JSON.stringify({ id: site.id, key: apiKey }),
              })
              emit()
            }
          }
          setForm((f) => ({ ...f, apiKey: '' }))
          setDetected(null); setUrl('')
        }).catch((err) => setError(err.message)).finally(() => setBusy(false))
      }
      const set = (key) => (e) => setForm((f) => ({
        ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value,
      }))
      return h('div', { style: card },
        h('h3', { style: { margin: '0 0 14px', fontSize: 18 } }, t.add),
        h('div', { style: { display: 'flex', gap: 10 } },
          h('input', { style: inputStyle, value: url, placeholder: t.urlPh, onChange: (e) => setUrl(e.target.value) }),
          h('button', { style: btnPrimary, disabled: busy || !url, onClick: runDetect },
            busy ? t.detecting : t.detect)),
        h('label', { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 10, fontSize: 14 } },
          h('input', { type: 'checkbox', checked: form.allowLocal, onChange: set('allowLocal') }), t.allowLocal),
        error ? h('div', { style: { color: '#dc2626', marginTop: 10 } }, error) : null,
        detected ? h('div', {
          style: {
            marginTop: 16, border: '1.5px solid #bdeeda', background: '#f4fcf7',
            borderRadius: 16, padding: 16, color: '#14201a',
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
        h('button', { style: { ...btnPrimary, width: '100%', marginTop: 14, padding: 13 }, disabled: busy, onClick: save }, t.save)) : null)
    }

    function UsagePage() {
      const { usage: u } = useStore()
      React.useEffect(() => { if (!usage) void loadUsage() }, [])
      if (!u) return h('div', { style: card }, t.loading)
      const kpi = (label, value, sub) => h('div', { style: card },
        h('div', { style: { fontSize: 14, color: '#7d8f85', fontWeight: 700 } }, label),
        h('div', { style: { fontSize: 36, fontWeight: 800, margin: '4px 0' } }, value),
        h('div', { style: { fontSize: 14, color: '#7d8f85' } }, sub))
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 16 } },
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 14 } },
          kpi(t.todayTokens, fmtTokens(u.today.total),
            `${t.input} ${fmtTokens(u.today.input + u.today.cacheRead)} · ${t.output} ${fmtTokens(u.today.output)}`),
          kpi(t.cacheHit, u.today.cacheHitRate !== undefined ? `${Math.round(u.today.cacheHitRate * 100)}%` : '—',
            `${t.cache} ${fmtTokens(u.today.cacheRead)}`),
          kpi(t.calls, String(u.today.calls), u.today.missing ? `${u.today.missing} missing usage` : ''),
          kpi(`${u.rangeDays}d`, fmtTokens(u.range.total), `${u.range.calls} ${t.calls}`)),
        h('div', { style: card },
          h('h3', { style: { marginTop: 0 } }, t.byModel),
          (u.byModel ?? []).map((row) => h('div', {
            key: row.model,
            style: { display: 'flex', justifyContent: 'space-between', padding: '9px 0', borderTop: '1px solid #eef3f0' },
          },
          h('b', null, row.model),
          h('span', null, `${fmtTokens(row.total)} · ${row.calls} ${t.calls}`)))),
        h('div', { style: card },
          h('h3', { style: { marginTop: 0 } }, t.sessions),
          (u.bySession ?? []).slice(0, 10).map((row) => h('div', {
            key: row.sessionId,
            style: { display: 'flex', justifyContent: 'space-between', padding: '9px 0', borderTop: '1px solid #eef3f0' },
          },
          h('span', { style: { fontFamily: 'ui-monospace, monospace', fontSize: 13 } }, String(row.sessionId).slice(0, 18)),
          h('span', null, fmtTokens(row.total))))))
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
      return h('div', { style: { padding: '22px 26px', maxWidth: 980, display: 'flex', flexDirection: 'column', gap: 16 } },
        h('div', null,
          h('h2', { style: { margin: 0, fontSize: 24 } }, t.title),
          h('p', { style: { margin: '4px 0 0', opacity: 0.65 } }, t.sub)),
        h('div', { style: { display: 'flex', gap: 6 } },
          tabs.map(([id, label]) => h('button', {
            key: id, onClick: () => setTab(id),
            style: {
              border: 0, cursor: 'pointer', borderRadius: 999, padding: '8px 20px', fontSize: 15,
              fontWeight: tab === id ? 700 : 500,
              background: tab === id ? '#14201a' : '#eef3f0', color: tab === id ? '#fff' : '#5c6f63',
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
          s.sites.length
            ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', gap: 14 } },
              s.sites.map((site) => h(SiteCard, { key: site.id, site })))
            : h('div', { style: card }, t.noSites),
          h(AddSite)) : null,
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
          background: 'linear-gradient(150deg,#0c3b2a,#0a5c3d)', color: '#eafff4',
          borderRadius: 16, padding: 14, margin: 8,
        },
      },
      h('div', { style: { fontSize: 13, opacity: 0.8 } }, t.nav),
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
          color: '#5c6f63', padding: '4px 10px',
        },
      },
      h('span', null, `${t.sessionUsage} `, h('b', { style: { color: '#14201a' } }, fmtTokens(total))),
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
