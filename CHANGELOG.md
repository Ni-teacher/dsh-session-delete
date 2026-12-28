# Changelog

## 0.3.1 — 2026-12-29

- **接入 DSH 宿主准入校验**：路由注册显式声明 `auth: 'required'`；每个请求在处理前
  调用 `ctx.get('connection').admit({headers, method, url, socket, signal})`，
  只放行返回 `{peer}` 的请求；`401/403/503` 原样透传，`admit` 抛错回 503，
  未知裁决回 403（fail closed）。宿主没有 `connection` 服务时退回本地同源校验。
  目录站扫描器据此可以摘掉「HTTP 路由未做 DSH 权限校验」的提示句。
- 自测 33 → **43 项**：新增准入桩（放行 / 401 / 403 / 503 / 抛错 / 未知裁决）、
  `auth: 'required'` 断言与被拒请求无副作用断言。

## 0.3.0 — 2026-11-29

**P0（代码追平上一版文档承诺）**

- 删除改走宿主注册表：`ctx.get('workspaceRegistry')` 上 `detachSession` +
  `unpinSession` + `unarchiveSession`，侧栏由注册表推送刷新，**不再整页 reload**
- 注册表不可用或 `unit.version !== 2` 时降级为「只搬目录 + 文件级清洗」，
  校验后回写 `workspace.json`，并向客户端报 `needsReload`
- 确认框从 `window.confirm` 换成 `shell.overlay` 里的自绘对话框
- 双语：`ctx.locale.register('session-delete', { zh, en })`，跟随宿主语言
- 自测从 8 项扩到 **33 项**（注册表桩、批量、恢复、清空、导出、版本守卫）

**P1（新功能）**

- **撤销**：删除后底部提示条 9 秒内可「撤销」，走 `/restore` 把文件搬回并
  重新挂到工作区，归档/置顶状态按 manifest 复原
- **批量清理**：会话菜单新增「批量清理…」，列出本工作区全部会话的体积与
  修改时间，支持全选 / 选中 30 天前 / 多选删除
- **空间仪表**：同一面板显示 `sessions/`、投影缓存与 `session-trash` 占用
- **导出**：`/export` 把会话日志作为附件下载（删除前的备份手段）
- **清空回收站**：`/purge-trash` 需显式 `{confirm:true}`，是全插件唯一的
  真正删除路径
- **同步提示**：`$DSH_HOME` 落在 OneDrive/Dropbox/iCloud/坚果云等目录时，
  确认框额外提示「云端可能还有副本」

**其它**

- 菜单项 id 拆成 `delete-session`(900) / `cleanup-sessions`(910)
- 修正旧版在 `onClick` 里调 hook 的写法（`useMenuOpenState` 改为组件顶层调用）

## 0.2.0 — 2026-11-29

- 文档、LICENSE、图标、Release 打包与目录站收录准备（代码当时仍是 0.1.0 行为，
  已在 0.3.0 补齐）

## 0.1.0 — 2026-11-29

- 首个可用版本：侧栏 `⋯` 菜单新增「删除会话…」
- 会话目录与 projcache 移入 `$DSH_HOME/session-trash/<时间戳>_<id>/`，附 `manifest.json`
- 同源校验（cross-site 403）与 sessionId 格式白名单
- 自测 `test/route-selftest.mjs`，8 项断言全通过
