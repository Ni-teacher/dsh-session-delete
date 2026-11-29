/**
 * dsh-session-delete — client half.
 *
 * Registers one row in the sidebar Session "···" menu
 * (`sidebar.workspaces.session.menu.item`, order 900, i.e. below the stock
 * Pin/Rename/Fork/Archive/Copy-id rows). Clicking it asks for confirmation,
 * POSTs to the host route, then reloads the sidebar so the row disappears.
 *
 * Loaded through the DSH client module loader, so React and the slot service
 * come from the host bundle instead of a local node_modules tree.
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
    } catch { /* older host bundle: fall back to a plain menu button */ }

    const SLOT = 'sidebar.workspaces.session.menu.item'
    const ITEM_ID = 'delete-session'
    const ROUTE = '/dsh-session-delete/delete'
    const COLOR = '#e5484d'

    function label () {
      return '删除会话…'
    }

    function confirmText (title, bytes) {
      const size = typeof bytes === 'number' && bytes > 0
        ? `（占用 ${(bytes / 1024 / 1024).toFixed(2)} MB）`
        : ''
      return [
        `删除会话「${title || '(无标题)'}」？${size}`,
        '',
        '· 会话文件会移动到 ~/.dsh/session-trash/ 下的备份目录，可手工搬回',
        '· 同时从侧栏与归档/置顶名单里移除',
        '· 界面里没有撤销按钮，删除后需要重开应用才彻底消失',
        '',
        '确定删除吗？',
      ].join('\n')
    }

    function DeleteSessionMenuItem (props) {
      const { sessionId, displayTitle, useMenuOpenState } = props
      const closeMenu = typeof useMenuOpenState === 'function'
        ? () => {
            try {
              const [, setMenuOpen] = useMenuOpenState()
              setMenuOpen(false)
            } catch { /* menu already closed */ }
          }
        : () => {}

      const onClick = async () => {
        closeMenu()
        if (!sessionId) {
          window.alert('删除失败：拿不到会话 id')
          return
        }
        let bytes
        try {
          const info = await fetch(`/dsh-session-delete/inspect?sessionId=${encodeURIComponent(sessionId)}`, {
            headers: { accept: 'application/json' },
          }).then((r) => r.json())
          if (info && info.ok) bytes = info.bytes
        } catch { /* size is decoration only */ }
        if (!window.confirm(confirmText(displayTitle, bytes))) return
        try {
          const response = await fetch(ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId }),
          })
          const data = await response.json().catch(() => ({}))
          if (!response.ok || !data.ok) {
            window.alert(`删除失败：${(data && data.error) || response.status}`)
            return
          }
          window.location.reload()
        } catch (error) {
          window.alert(`删除失败：${String((error && error.message) || error)}`)
        }
      }

      const hint = '把会话文件移到 session-trash 备份并从列表移除'
      if (primitives && typeof primitives.MenuItemButton === 'function') {
        return React.createElement(
          primitives.MenuItemButton,
          { icon: null, onSelect: onClick, title: hint },
          label(),
        )
      }
      return React.createElement(
        'button',
        {
          type: 'button',
          role: 'menuitem',
          title: hint,
          style: { color: COLOR },
          onClick,
        },
        label(),
      )
    }

    function apply (ctx) {
      ctx.slots.inject(SLOT, () => ctx.slots.register(
        { name: SLOT, id: ITEM_ID, order: 900 },
        DeleteSessionMenuItem,
      ))
    }

    exports.apply = apply
    exports.inject = ['slots']
    return module.exports
  },
})
