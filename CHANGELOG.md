# Changelog

## 0.2.0 — unreleased

- 注册表清理覆盖 `global.archivedSessionIds`、`global.pinnedSessionIds` 与
  `tables.workspaces.*.sessionIds`（0.1.0 只清前两处）
- `workspace.json` 版本守卫：`unit.version !== 2` 时降级为「只搬目录、不动注册表」
- 上游退让：宿主若已提供原生删除能力，菜单项不注册
- 删除后局部刷新侧栏，不再整页 reload
- 中英双语菜单项与确认文案
- 自测从 8 项扩到 12 项（坏 JSON、只读目录、目录缺失、重复删除）
- README / LICENSE / icon

## 0.1.0 — 2026-11-29

- 首个可用版本：侧栏 `⋯` 菜单新增「删除会话…」
- 主机路由 `/dsh-session-delete/inspect` 与 `/dsh-session-delete/delete`
- 会话目录与 projcache 移入 `$DSH_HOME/session-trash/<时间戳>_<id>/`，附 `manifest.json`
- 同源校验（cross-site 403）与 sessionId 格式白名单
- 自测 `test/route-selftest.mjs`，8 项断言全通过
