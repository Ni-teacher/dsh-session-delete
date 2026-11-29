# dsh-session-delete

**真正的「删除会话」——DSH 官方只有归档，这个插件补上另一半。**

A real *delete session* action for DeepSeek Harness. The stock sidebar can archive a Session but never delete it; this plugin adds one row to the session `⋯` menu that moves the session files into a trash backup and scrubs the workspace registry.

---

## 为什么需要它

官方客户端文档写得很清楚：

> **没有 Session 删除**：会话可以归档但绝不会被删除；已归档的行通过「已归档会话」视图筛选与搜索结果中的取消归档操作原位恢复，删除 Workspace 注册记录不会删除 Session。

归档只是把 id 写进 `archivedSessionIds`，**文件仍然明文躺在 `~/.dsh/sessions/`**，任何同步工具都会把它带走。想真的让一段对话离开磁盘，只能手工删目录——这个插件把这件事做成一次点击。

## 它做什么

侧栏任一会话行 → 悬停 → `⋯` → **删除会话…**（排在 置顶 / 重命名 / 分叉 / 归档 / 复制 ID 之后）

1. 确认框显示标题与占用大小
2. **只搬不删**：`$DSH_HOME/sessions/<工作区>/<session-id>/` 与 `storages/session_projcache/sessions/<session-id>.json` 一起移到
   `$DSH_HOME/session-trash/<时间戳>_<session-id>/`，并写一份 `manifest.json` 记录搬了什么、从哪搬的
3. 从 `storages/workspace.json` 抹掉这个 id：`global.archivedSessionIds`、`global.pinnedSessionIds`、`tables.workspaces.*.sessionIds`
4. 刷新侧栏，行消失

**恢复**：把 trash 里的会话目录搬回 `~/.dsh/sessions/<工作区>/`，把 `_projcache` 里的 json 搬回 `storages/session_projcache/sessions/`，重启 DSH。

## 安装

**从 Release 的 tgz（无需 npm、无需构建）**

```powershell
dsh plugin --profile desktop add https://github.com/Ni-teacher/dsh-session-delete/releases/latest/download/dsh-session-delete-0.2.0.tgz
```

**从本地包**

```powershell
dsh plugin --profile desktop add C:\path\to\dsh-session-delete-0.2.0.tgz
```

装完**完全退出 DSH 再打开**（含托盘），菜单项才会出现。

要求：DSH ≥ 0.2.1-rc.1（Windows / macOS / Linux）。

## 安全边界

- 只触碰三个路径：`sessions/`、`storages/session_projcache/`、`storages/workspace.json`
- **只 `rename`，从不 `unlink`**：任何一次删除都可以从 `session-trash` 手工恢复
- 不联网、不执行子进程、不读工作区文件
- HTTP 路由仅接受**同源 POST**（`sec-fetch-site: cross-site` 直接 403），sessionId 走格式白名单
- 注册表写回为「临时文件 + rename」，不会写出半个 JSON
- 宿主内部格式变化时降级：`workspace.json` 的 `unit.version` 不是 2 时只删目录、不动注册表

## 已知限制

- 删除**正在运行**的会话会让它在写入中途失去事件流，请先停会话
- `session-trash` 里的备份是明文，要彻底清干净需要再清一次
- 与官方「归档」语义不同：归档可撤销且文件仍在，删除是把文件搬走
- 上游将来若提供原生删除 API，本插件的菜单项会自动隐藏（feature-detect）

## 开发

```powershell
# 主机侧路由自测（用假 $DSH_HOME 跑全流程，8 项断言）
$env:DSH_DESKTOP_NODE_EXECUTABLE = 'C:\...\DeepSeek Harness.exe'
& '...\runtime\bin\node.cmd' test/route-selftest.mjs
```

结构：

```
lib/index.js   — Cordis 插件：注册 /dsh-session-delete/{inspect,delete}
lib/client.js  — 客户端：向 sidebar.workspaces.session.menu.item 注册菜单行
cordis.patch.yml — bundle patch：insert 一行 session-delete
test/route-selftest.mjs — 无依赖自测
assets/        — 市场卡片图标（180×180 位图）与生成脚本
```

## License

MIT
