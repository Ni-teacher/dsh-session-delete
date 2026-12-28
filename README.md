# dsh-session-delete

**真正的「删除会话」——DSH 官方只有归档，这个插件补上另一半。**

Delete DSH sessions for real: the stock sidebar can archive a Session but never delete it, which leaves the log plaintext on disk. This plugin detaches the Session through the workspace registry, moves its files into a recoverable trash backup, and adds batch cleanup, undo, usage stats and export.

---

## 为什么需要它

官方客户端文档写得很清楚：

> **没有 Session 删除**：会话可以归档但绝不会被删除；已归档的行通过「已归档会话」视图筛选与搜索结果中的取消归档操作原位恢复，删除 Workspace 注册记录不会删除 Session。

归档只是把 id 写进 `archivedSessionIds`，**文件仍然明文躺在 `~/.dsh/sessions/`**，任何同步工具都会把它带走。想真的让一段对话离开磁盘，只能手工删目录——这个插件把这件事做成一次点击，并且做得可撤销。

## 功能

| 功能 | 入口 |
|---|---|
| **删除会话** | 侧栏会话行 → `⋯` → 删除会话…（确认框显示体积、备份路径、同步提示） |
| **撤销** | 删除后底部提示条 9 秒内点「撤销」，走 `/restore` 把文件搬回并重新挂到工作区 |
| **批量清理** | `⋯` → 批量清理…：列出本工作区全部会话的体积与修改时间，全选 / 选中 30 天前 / 多选删除 |
| **空间仪表** | 同一个面板显示 `sessions/`、投影缓存与 `session-trash` 的占用 |
| **导出** | 面板里每行「导出」，把会话日志作为附件下载 |
| **清空回收站** | 面板里「清空回收站」，需二次确认——这是全插件唯一的真正删除路径 |
| **双语菜单** | 跟随宿主语言（`ctx.locale`），中文 / English |

删除按这个顺序发生：

1. 注册表先摘：`workspaceRegistry` 上 `detachSession` + `unpinSession` + `unarchiveSession`，
   GUI 由注册表推送刷新，**不需要整页 reload**
2. 再搬文件：`$DSH_HOME/sessions/<工作区>/<session-id>/` 与
   `storages/session_projcache/sessions/<session-id>.json` 一起移到
   `$DSH_HOME/session-trash/<时间戳>_<session-id>/`，写一份 `manifest.json`
   记录搬了什么、从哪搬的、删之前的归档/置顶状态
3. 注册表不可用时降级：文件级清洗 `storages/workspace.json` 里的
   `global.archivedSessionIds`、`global.pinnedSessionIds`、`tables.workspaces.*.sessionIds`

## 路由

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/dsh-session-delete/inspect?sessionId=` | 体积、文件数、所属工作区、归档/置顶标记、同步提示 |
| GET | `/dsh-session-delete/list?sessionId=` | 同工作区会话列表（体积 / 修改时间） |
| GET | `/dsh-session-delete/stats` | 按工作区汇总、缓存与回收站占用 |
| GET | `/dsh-session-delete/export?sessionId=` | 会话日志下载 |
| POST | `/dsh-session-delete/delete` | `{sessionId}` |
| POST | `/dsh-session-delete/delete-many` | `{sessionIds:[…]}` |
| POST | `/dsh-session-delete/restore` | `{trashId}` |
| POST | `/dsh-session-delete/purge-trash` | `{confirm:true}` |

## 安装

```powershell
dsh plugin --profile desktop add https://github.com/Ni-teacher/dsh-session-delete/releases/latest/download/dsh-session-delete-0.3.1.tgz
```

装完**完全退出 DSH 再打开**（含托盘），菜单项才会出现。

要求：DSH ≥ 0.2.1-rc.1（Windows / macOS / Linux）。

## 安全边界

- 删除路径**只 `rename`，从不 `unlink`**；唯一的破坏性操作是显式确认的「清空回收站」
- 只触碰：`sessions/`、`storages/session_projcache/`、`storages/workspace.json`、
  以及自己创建的 `session-trash/`
- 不联网、不执行子进程、不读工作区里的项目文件
- **接入宿主准入校验**：每条路由注册时声明 `auth: 'required'`，处理前再向 `ctx.get('connection').admit(facts)` 要一个裁决——请求必须同时通过宿主自己的 Host/Origin 信任围栏和凭据校验（返回 `{peer}` 才放行；`401/403/503` 原样回给调用方；`admit` 抛错回 503，未知裁决回 403）。宿主没有 connection 服务时才退回本地同源校验
- 本地同源校验仍然保留：`sec-fetch-site: cross-site` 直接 403，`Origin` 的 host 必须等于 `Host`
- sessionId 与 trashId 走格式白名单，trashId 还做了一次目录穿越检查
- 注册表写回为「临时文件 + rename」，不会写出半个 JSON
- 版本守卫：`workspace.json` 的 `unit.version` 不是 2 时**不动注册表**，只搬目录

## 已知限制

- 删除**正在运行**的会话会让它在写入中途失去事件流，请先停会话
- `session-trash` 里的备份是明文，想彻底清干净要点「清空回收站」
- 「删除进系统回收站」没做：宿主里带执行子进程的插件会被目录站标成更重的能力标签，这一条刻意留在插件之外
- 上游将来若提供原生删除 API，注册表摘除那段会自然变成它的补充

## 开发

```powershell
# 43 项断言：注册表桩 + 宿主准入桩 + 假 $DSH_HOME，跑 delete/restore/batch/purge/export/降级/拒入
node test/route-selftest.mjs
```

结构：

```
lib/index.js   — Cordis 插件：8 条路由，注册表优先、文件级降级
lib/client.js  — 客户端：两个菜单项 + shell.overlay（确认框 / 批量面板 / 撤销提示条）
cordis.patch.yml — bundle patch：insert 一行 session-delete
test/route-selftest.mjs — 无依赖自测（43 断言）
assets/        — 市场卡片图标（180×180 位图）与生成脚本
```

## License

MIT
