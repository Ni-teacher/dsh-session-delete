/**
 * dsh-session-delete — client half.
 *
 * Three entry points, all rendered from the host bundle's slot ledger:
 *
 *   sidebar.workspaces.session.menu.item  → 「删除会话…」 (order 900)
 *   sidebar.workspaces.session.menu.item  → 「批量清理…」 (order 910)
 *   shell.overlay                         → confirm dialog, batch panel, undo toast
 *
 * Everything talks to the host routes in lib/index.js. A registry-backed delete
 * pushes a fresh workspace snapshot, so the row disappears without a reload;
 * the file-surgery fallback reports `needsReload` and this client then reloads.
 *
 * @module dsh-session-delete/client
 */

window.__ModuleLoader__.load({
  id: 'dsh-session-delete',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    let primitives = null
    try {
      primitives = require('@deepseek-ai/dsh-client-ui-primitives')
    } catch { /* older host bundle: plain menu buttons */ }

    const h = React.createElement
    const NS = 'session-delete'
    const MENU_SLOT = 'sidebar.workspaces.session.menu.item'
    const OVERLAY_SLOT = 'shell.overlay'
    const BASE = '/dsh-session-delete'
    const DANGER = '#e5484d'
    const TOAST_MS = 9000

    const DICT = {
      zh: {
        'menu.delete': '删除会话…',
        'menu.delete.hint': '把会话文件移到 session-trash 备份，并从列表里抹掉',
        'menu.batch': '批量清理…',
        'menu.batch.hint': '列出本工作区的会话占用，可多选删除、导出或清空回收站',
        'dialog.title': '删除会话',
        'dialog.body': '会话「{title}」占用 {size}。删除会把它的日志与投影缓存移到 session-trash 备份，并从侧栏、置顶、归档名单里同时移除。',
        'dialog.trash': '备份目录可手工搬回，界面里没有「撤销」按钮之外的恢复入口。',
        'dialog.sync': '注意：$DSH_HOME 看起来在 {marker} 同步目录里，云端可能还留着副本。',
        'dialog.delete': '删除',
        'dialog.cancel': '取消',
        'dialog.undo': '撤销',
        'batch.title': '会话占用',
        'batch.workspace': '工作区：{path}',
        'batch.empty': '这个工作区没有列出任何会话。',
        'batch.selectAll': '全选',
        'batch.selectOld': '选中 30 天前',
        'batch.delete': '删除选中（{count}）',
        'batch.export': '导出',
        'batch.purge': '清空回收站（{size}）',
        'batch.purge.confirm': '清空 session-trash？这一步是真正的删除，无法恢复。',
        'batch.confirmMany': '确定删除选中的 {count} 个会话吗？文件会移到 session-trash 备份。',
        'batch.close': '关闭',
        'toast.deleted': '已删除「{title}」',
        'toast.deletedMany': '已删除 {count} 个会话',
        'toast.purged': '回收站已清空，释放 {size}',
        'toast.exported': '已导出 {name}',
        'toast.failed': '操作失败：{error}',
        'msg.loading': '读取中…',
        'msg.cancel': '取消',
      },
      en: {
        'menu.delete': 'Delete session…',
        'menu.delete.hint': 'Move the session files into the session-trash backup and drop it from the list',
        'menu.batch': 'Clean up sessions…',
        'menu.batch.hint': 'List this workspace by size; delete several, export, or purge the trash',
        'dialog.title': 'Delete session',
        'dialog.body': 'Session "{title}" uses {size}. Deleting moves its log and projection cache into the session-trash backup and drops it from the sidebar, pin list and archive list.',
        'dialog.trash': 'The backup directory can be moved back by hand; the only in-app recovery is Undo.',
        'dialog.sync': 'Note: $DSH_HOME looks like it sits inside {marker}, so a copy may still exist in the cloud.',
        'dialog.delete': 'Delete',
        'dialog.cancel': 'Cancel',
        'dialog.undo': 'Undo',
        'batch.title': 'Session usage',
        'batch.workspace': 'Workspace: {path}',
        'batch.empty': 'No sessions are listed for this workspace.',
        'batch.selectAll': 'Select all',
        'batch.selectOld': 'Select older than 30 days',
        'batch.delete': 'Delete selected ({count})',
        'batch.export': 'Export',
        'batch.purge': 'Purge trash ({size})',
        'batch.purge.confirm': 'Purge session-trash? This really deletes the backups and cannot be undone.',
        'batch.confirmMany': 'Delete the {count} selected sessions? Their files move into the session-trash backup.',
        'batch.close': 'Close',
        'toast.deleted': 'Deleted "{title}"',
        'toast.deletedMany': 'Deleted {count} sessions',
        'toast.purged': 'Trash purged, {size} freed',
        'toast.exported': 'Exported {name}',
        'toast.failed': 'Failed: {error}',
        'msg.loading': 'Loading…',
        'msg.cancel': 'Cancel',
      },
    }

    function localLanguage () {
      try {
        return String(navigator.language || 'zh').toLowerCase().startsWith('en') ? 'en' : 'zh'
      } catch {
        return 'zh'
      }
    }

    function translate (dict, key, params) {
      let text = dict[key] || DICT.zh[key] || key
      if (params) {
        for (const [name, value] of Object.entries(params)) {
          text = text.split(`{${name}}`).join(String(value))
        }
      }
      return text
    }

    let t = (key, params) => translate(DICT[localLanguage()], key, params)

    /* ------------------------------------------------------------------ state */

    let state = { mode: null }
    const listeners = new Set()
    const subscribe = (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
    const snapshot = () => state
    const setState = (patch) => {
      state = { ...state, ...patch }
      for (const listener of listeners) {
        try {
          listener()
        } catch { /* one bad subscriber must not stop the others */ }
      }
    }
    const reset = () => setState({ mode: null, error: null, busy: false })

    function useStore () {
      if (typeof React.useSyncExternalStore === 'function') {
        return React.useSyncExternalStore(subscribe, snapshot, snapshot)
      }
      const [, force] = React.useState(0)
      React.useEffect(() => subscribe(() => force((value) => value + 1)), [])
      return snapshot()
    }

    /* ---------------------------------------------------------------- helpers */

    function formatBytes (bytes) {
      const value = Number(bytes) || 0
      if (value < 1024) return `${value} B`
      if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
      if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(2)} MB`
      return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`
    }

    function formatTime (ms) {
      const value = Number(ms) || 0
      if (value <= 0) return ''
      try {
        return new Date(value).toLocaleDateString()
      } catch {
        return ''
      }
    }

    async function api (path, init) {
      const response = await fetch(BASE + path, {
        headers: { accept: 'application/json', ...(init && init.body ? { 'content-type': 'application/json' } : {}) },
        ...init,
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || data.ok !== true) {
        throw new Error((data && data.error) || `HTTP ${response.status}`)
      }
      return data
    }

    function showToast (payload) {
      clearTimeout(showToast.timer)
      setState({ mode: 'toast', toast: payload })
      showToast.timer = setTimeout(() => {
        if (snapshot().mode === 'toast') reset()
      }, TOAST_MS)
    }

    async function openConfirm (sessionId, displayTitle) {
      setState({ mode: 'confirm', sessionId, displayTitle, bytes: null, syncHint: null, busy: false, error: null, loading: true })
      try {
        const info = await api(`/inspect?sessionId=${encodeURIComponent(sessionId)}`)
        setState({ bytes: info.bytes, syncHint: info.syncHint, found: info.found, loading: false })
      } catch (error) {
        setState({ loading: false, error: String(error.message || error) })
      }
    }

    async function deleteOne () {
      const current = snapshot()
      if (current.mode !== 'confirm' || current.busy) return
      setState({ busy: true, error: null })
      try {
        const result = await api('/delete', { method: 'POST', body: JSON.stringify({ sessionId: current.sessionId }) })
        if (result.needsReload) {
          reset()
          window.location.reload()
          return
        }
        showToast({ text: t('toast.deleted', { title: current.displayTitle || current.sessionId }), trashId: result.trashId })
      } catch (error) {
        setState({ busy: false, error: String(error.message || error) })
      }
    }

    async function undoDelete () {
      const current = snapshot()
      if (current.mode !== 'toast' || !current.toast || !current.toast.trashId) {
        reset()
        return
      }
      const trashId = current.toast.trashId
      reset()
      try {
        const result = await api('/restore', { method: 'POST', body: JSON.stringify({ trashId }) })
        if (result.needsReload) window.location.reload()
      } catch (error) {
        showToast({ text: t('toast.failed', { error: String(error.message || error) }) })
      }
    }

    async function openBatch (sessionId) {
      setState({ mode: 'batch', sessionId, loading: true, error: null, sessions: [], workspacePath: null, stats: null, selected: {} })
      try {
        const [list, stats] = await Promise.all([
          api(`/list?sessionId=${encodeURIComponent(sessionId)}`),
          api('/stats'),
        ])
        setState({
          loading: false,
          sessions: Array.isArray(list.sessions) ? list.sessions : [],
          workspacePath: list.workspacePath || null,
          workspaceMode: list.mode || 'unknown',
          stats,
        })
      } catch (error) {
        setState({ loading: false, error: String(error.message || error) })
      }
    }

    async function deleteSelected () {
      const current = snapshot()
      if (current.mode !== 'batch' || current.busy) return
      const ids = Object.keys(current.selected || {}).filter((id) => current.selected[id])
      if (ids.length === 0) return
      if (!window.confirm(t('batch.confirmMany', { count: ids.length }))) return
      setState({ busy: true, error: null })
      try {
        const result = await api('/delete-many', { method: 'POST', body: JSON.stringify({ sessionIds: ids }) })
        if (result.needsReload) {
          reset()
          window.location.reload()
          return
        }
        showToast({ text: t('toast.deletedMany', { count: result.deleted }) })
      } catch (error) {
        setState({ busy: false, error: String(error.message || error) })
      }
    }

    async function purgeTrash () {
      const current = snapshot()
      if (current.mode !== 'batch' || current.busy) return
      if (!window.confirm(t('batch.purge.confirm'))) return
      setState({ busy: true, error: null })
      try {
        const result = await api('/purge-trash', { method: 'POST', body: JSON.stringify({ confirm: true }) })
        const stats = await api('/stats').catch(() => null)
        setState({ busy: false, stats })
        showToast({ text: t('toast.purged', { size: formatBytes(result.freed) }) })
      } catch (error) {
        setState({ busy: false, error: String(error.message || error) })
      }
    }

    async function exportSession (sessionId) {
      const response = await fetch(`${BASE}/export?sessionId=${encodeURIComponent(sessionId)}`)
      if (!response.ok) {
        showToast({ text: t('toast.failed', { error: `HTTP ${response.status}` }) })
        return
      }
      const blob = await response.blob()
      const name = `${sessionId}.log`
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = name
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
      showToast({ text: t('toast.exported', { name }) })
    }

    /* ------------------------------------------------------------------- menu */

    function menuClose (hookResult) {
      try {
        if (hookResult && typeof hookResult[1] === 'function') hookResult[1](false)
      } catch { /* menu already closed */ }
    }

    function DeleteSessionMenuItem (props) {
      const { sessionId, displayTitle, useMenuOpenState } = props
      const menuState = typeof useMenuOpenState === 'function' ? useMenuOpenState() : null
      const onSelect = () => {
        menuClose(menuState)
        if (!sessionId) return
        openConfirm(sessionId, displayTitle)
      }
      if (primitives && typeof primitives.MenuItemButton === 'function') {
        return h(primitives.MenuItemButton, { icon: null, onSelect, title: t('menu.delete.hint') }, t('menu.delete'))
      }
      return h('button', {
        type: 'button',
        role: 'menuitem',
        title: t('menu.delete.hint'),
        style: { color: DANGER },
        onClick: onSelect,
      }, t('menu.delete'))
    }

    function BatchMenuItem (props) {
      const { sessionId, useMenuOpenState } = props
      const menuState = typeof useMenuOpenState === 'function' ? useMenuOpenState() : null
      const onSelect = () => {
        menuClose(menuState)
        if (!sessionId) return
        openBatch(sessionId)
      }
      if (primitives && typeof primitives.MenuItemButton === 'function') {
        return h(primitives.MenuItemButton, { icon: null, onSelect, title: t('menu.batch.hint') }, t('menu.batch'))
      }
      return h('button', {
        type: 'button',
        role: 'menuitem',
        title: t('menu.batch.hint'),
        onClick: onSelect,
      }, t('menu.batch'))
    }

    /* ---------------------------------------------------------------- overlay */

    const styles = {
      backdrop: {
        position: 'fixed',
        inset: 0,
        zIndex: 9998,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(6, 8, 12, 0.55)',
        backdropFilter: 'blur(2px)',
      },
      panel: {
        width: 'min(680px, calc(100vw - 48px))',
        maxHeight: 'min(76vh, 720px)',
        overflow: 'auto',
        borderRadius: 14,
        border: '1px solid rgba(255,255,255,0.10)',
        background: '#1c1f27',
        color: '#e8ecf4',
        boxShadow: '0 24px 64px rgba(0,0,0,0.55)',
        padding: '20px 22px',
        font: '13px/1.6 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
      },
      title: { fontSize: 15, fontWeight: 600, marginBottom: 10 },
      body: { color: '#c3c9d6', whiteSpace: 'pre-wrap', marginBottom: 12 },
      row: {
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '6px 0',
        borderBottom: '1px solid rgba(255,255,255,0.06)',
      },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12, color: '#9fb0c9' },
      danger: {
        border: 'none',
        borderRadius: 8,
        padding: '7px 14px',
        background: DANGER,
        color: '#fff',
        cursor: 'pointer',
        fontWeight: 600,
      },
      plain: {
        border: '1px solid rgba(255,255,255,0.16)',
        borderRadius: 8,
        padding: '7px 14px',
        background: 'transparent',
        color: '#e8ecf4',
        cursor: 'pointer',
      },
      footer: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 },
      error: { color: '#ff8f8f', marginTop: 10, whiteSpace: 'pre-wrap' },
      toast: {
        position: 'fixed',
        left: '50%',
        bottom: 28,
        transform: 'translateX(-50%)',
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '10px 16px',
        borderRadius: 10,
        background: '#1c1f27',
        color: '#e8ecf4',
        border: '1px solid rgba(255,255,255,0.12)',
        boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
        font: '13px/1.4 ui-sans-serif, system-ui, sans-serif',
      },
    }

    function ConfirmDialog ({ current }) {
      const size = current.loading ? t('msg.loading') : formatBytes(current.bytes)
      return h('div', { style: styles.backdrop, onClick: (event) => { if (event.target === event.currentTarget && !current.busy) reset() } },
        h('div', { style: styles.panel, role: 'dialog', 'aria-modal': 'true', 'aria-label': t('dialog.title') },
          h('div', { style: styles.title }, t('dialog.title')),
          h('div', { style: styles.body }, t('dialog.body', { title: current.displayTitle || current.sessionId, size })),
          h('div', { style: styles.body }, t('dialog.trash')),
          current.syncHint ? h('div', { style: { ...styles.body, color: '#f2b45a' } }, t('dialog.sync', { marker: current.syncHint })) : null,
          current.error ? h('div', { style: styles.error }, current.error) : null,
          h('div', { style: styles.footer },
            h('button', { type: 'button', style: styles.plain, disabled: current.busy, onClick: reset }, t('dialog.cancel')),
            h('button', { type: 'button', style: styles.danger, disabled: current.busy, onClick: deleteOne }, t('dialog.delete')))))
    }

    function BatchPanel ({ current }) {
      const sessions = current.sessions || []
      const selected = current.selected || {}
      const selectedCount = Object.keys(selected).filter((id) => selected[id]).length
      const toggle = (id) => setState({ selected: { ...selected, [id]: !selected[id] } })
      const selectAll = () => {
        const next = {}
        for (const session of sessions) next[session.sessionId] = true
        setState({ selected: next })
      }
      const selectOld = () => {
        const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000
        const next = { ...selected }
        for (const session of sessions) {
          if (Number(session.mtime) > 0 && Number(session.mtime) < cutoff) next[session.sessionId] = true
        }
        setState({ selected: next })
      }
      const trash = current.stats && current.stats.trash ? current.stats.trash : { bytes: 0, entries: 0 }
      return h('div', { style: styles.backdrop, onClick: (event) => { if (event.target === event.currentTarget && !current.busy) reset() } },
        h('div', { style: { ...styles.panel, width: 'min(780px, calc(100vw - 48px))' }, role: 'dialog', 'aria-modal': 'true', 'aria-label': t('batch.title') },
          h('div', { style: styles.title }, t('batch.title')),
          current.workspacePath ? h('div', { style: { ...styles.mono, marginBottom: 10 } }, t('batch.workspace', { path: current.workspacePath })) : null,
          current.loading ? h('div', { style: styles.body }, t('msg.loading')) : null,
          current.error ? h('div', { style: styles.error }, current.error) : null,
          sessions.length === 0 && !current.loading ? h('div', { style: styles.body }, t('batch.empty')) : null,
          sessions.map((session) => h('div', { key: session.sessionId, style: styles.row },
            h('input', {
              type: 'checkbox',
              checked: Boolean(selected[session.sessionId]),
              onChange: () => toggle(session.sessionId),
              'aria-label': session.sessionId,
            }),
            h('span', { style: { ...styles.mono, flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' } }, session.sessionId.replace(/^session-/, '').slice(0, 8)),
            h('span', { style: { ...styles.mono, width: 92, textAlign: 'right' } }, formatBytes(session.bytes)),
            h('span', { style: { ...styles.mono, width: 96, textAlign: 'right' } }, formatTime(session.mtime)),
            h('button', { type: 'button', style: { ...styles.plain, padding: '3px 10px', fontSize: 12 }, onClick: () => exportSession(session.sessionId) }, t('batch.export')))),
          h('div', { style: { ...styles.mono, marginTop: 12 } },
            `trash: ${trash.entries} · ${formatBytes(trash.bytes)}`),
          h('div', { style: styles.footer },
            h('button', { type: 'button', style: styles.plain, onClick: selectAll }, t('batch.selectAll')),
            h('button', { type: 'button', style: styles.plain, onClick: selectOld }, t('batch.selectOld')),
            h('button', { type: 'button', style: styles.plain, disabled: current.busy || trash.entries === 0, onClick: purgeTrash }, t('batch.purge', { size: formatBytes(trash.bytes) })),
            h('button', { type: 'button', style: styles.danger, disabled: current.busy || selectedCount === 0, onClick: deleteSelected }, t('batch.delete', { count: selectedCount })),
            h('button', { type: 'button', style: styles.plain, disabled: current.busy, onClick: reset }, t('batch.close')))))
    }

    function Toast ({ current }) {
      const toast = current.toast || {}
      return h('div', { style: styles.toast, role: 'status' },
        h('span', null, toast.text || ''),
        toast.trashId ? h('button', { type: 'button', style: { ...styles.plain, padding: '3px 10px', fontSize: 12 }, onClick: undoDelete }, t('dialog.undo')) : null)
    }

    function SessionDeleteOverlay () {
      const current = useStore()
      if (current.mode === 'confirm') return h(ConfirmDialog, { current })
      if (current.mode === 'batch') return h(BatchPanel, { current })
      if (current.mode === 'toast') return h(Toast, { current })
      return null
    }

    /* ------------------------------------------------------------------ apply */

    function apply (ctx) {
      try {
        if (ctx.locale && typeof ctx.locale.register === 'function') {
          ctx.effect(() => ctx.locale.register(NS, DICT), 'session-delete: dictionaries')
          t = ctx.locale.bind(NS)
        }
      } catch { /* locale service absent: keep the local table */ }

      ctx.slots.inject(MENU_SLOT, () => {
        const disposers = []
        disposers.push(ctx.slots.register({ name: MENU_SLOT, id: 'delete-session', order: 900, locale: NS }, DeleteSessionMenuItem))
        disposers.push(ctx.slots.register({ name: MENU_SLOT, id: 'cleanup-sessions', order: 910, locale: NS }, BatchMenuItem))
        return disposers
      })

      ctx.slots.inject(OVERLAY_SLOT, () => ctx.slots.register({ name: OVERLAY_SLOT, id: 'session-delete-overlay', locale: NS }, SessionDeleteOverlay))
    }

    exports.apply = apply
    exports.inject = ['slots']
    return module.exports
  },
})
