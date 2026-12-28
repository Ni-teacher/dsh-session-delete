/**
 * dsh-session-delete — host half.
 *
 * The stock sidebar can archive a Session but never delete it. This plugin adds
 * the missing half, and does it in two layers:
 *
 *   1. the workspace registry (`ctx.get('workspaceRegistry')`) is asked to
 *      detach the Session and drop its archive/pin entries, so the running GUI
 *      re-renders from a registry push instead of a page reload;
 *   2. the Session files (`$DSH_HOME/sessions/<workspace>/<id>`, its projection
 *      cache, and anything else under that id) are MOVED into
 *      `$DSH_HOME/session-trash/`, never unlinked, so a delete stays reversible.
 *
 * When the registry service is absent (older host, or a schema that is not
 * version 2) the plugin falls back to editing `storages/workspace.json`
 * directly and reports `needsReload: true` to the client.
 *
 * Routes (all under `/dsh-session-delete`):
 *
 *   GET  /inspect?sessionId=      size, files, workspace, archive/pin flags
 *   GET  /list?sessionId=         every Session of that workspace with sizes
 *   GET  /stats                   per-workspace totals, cache and trash usage
 *   GET  /export?sessionId=       the raw Session log as a download
 *   POST /delete                  { sessionId }            → move to trash
 *   POST /delete-many             { sessionIds: [...] }    → batched delete
 *   POST /restore                 { trashId }              → move back, re-attach
 *   POST /purge-trash             { confirm: true }        → the only destructive path
 *
 * @module dsh-session-delete
 */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export const inject = ['webServer']

const SESSION_ID_RE = /^(session-)?[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
const TRASH_ID_RE = /^[0-9A-Za-z._-]{1,140}$/
const ROUTE_PREFIX = '/dsh-session-delete'
const REGISTRY_VERSION = 2

function dshHome () {
  const fromEnv = String(process.env.DSH_HOME || '').trim()
  if (fromEnv) return fromEnv
  return path.join(os.homedir(), '.dsh')
}

function message (error) {
  return String(error && error.message ? error.message : error)
}

function sendJson (response, status, payload) {
  const body = JSON.stringify(payload)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  response.end(body)
}

async function readBody (request, limit = 256 * 1024) {
  const chunks = []
  let total = 0
  for await (const chunk of request) {
    total += chunk.length
    if (total > limit) throw new Error('request body too large')
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  return JSON.parse(raw)
}

/** Reject cross-site browser POSTs; the GUI is a same-origin page. */
function sameOrigin (request) {
  const site = String(request.headers['sec-fetch-site'] || '')
  if (site === 'cross-site') return false
  const origin = String(request.headers.origin || '')
  if (!origin) return true
  try {
    const originHost = new URL(origin).host
    const host = String(request.headers.host || '')
    return originHost === host
  } catch {
    return false
  }
}

/**
 * Host-side admission: ask the DSH connection service whether this HTTP
 * request may act on the user's machine. `connection.admit()` applies the
 * host's own Host/Origin trust fence and credential verification and answers
 * either `{ peer }` or `{ rejection: 401 | 403 | 503 }`.
 *
 * Returns 0 when admitted, the rejection status otherwise. On a host with no
 * connection service the local same-origin fence remains the only gate.
 */
async function admissionStatus (ctx, request) {
  let connection = null
  try {
    connection = ctx.get('connection')
  } catch { /* service absent on this host */ }
  if (!connection || typeof connection.admit !== 'function') {
    return sameOrigin(request) ? 0 : 403
  }
  const headers = request.headers || {}
  let href = 'http://127.0.0.1/'
  try {
    href = new URL(request.url || '/', `http://${String(headers.host || '127.0.0.1')}`).href
  } catch { /* keep the placeholder authority */ }
  const facts = {
    headers,
    method: request.method,
    url: href,
    socket: request.socket,
    signal: request.signal,
  }
  let verdict = null
  try {
    verdict = await connection.admit(facts)
  } catch {
    return 503
  }
  if (verdict && verdict.peer) return 0
  if (verdict && typeof verdict.rejection === 'number') return verdict.rejection
  return 403
}

function readdirSafe (dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

function dirSize (target) {
  let total = 0
  const stack = [target]
  while (stack.length) {
    const current = stack.pop()
    let stat
    try {
      stat = fs.lstatSync(current)
    } catch {
      continue
    }
    if (stat.isDirectory()) {
      for (const child of readdirSafe(current)) stack.push(path.join(current, child.name))
    } else {
      total += stat.size
    }
  }
  return total
}

function latestMtime (targets) {
  let newest = 0
  for (const target of targets) {
    const stack = [target]
    while (stack.length) {
      const current = stack.pop()
      let stat
      try {
        stat = fs.lstatSync(current)
      } catch {
        continue
      }
      if (stat.mtimeMs > newest) newest = stat.mtimeMs
      if (stat.isDirectory()) {
        for (const child of readdirSafe(current)) stack.push(path.join(current, child.name))
      }
    }
  }
  return newest
}

function sessionDirs (home, sessionId) {
  const root = path.join(home, 'sessions')
  const found = []
  for (const workspace of readdirSafe(root)) {
    if (!workspace.isDirectory()) continue
    const candidate = path.join(root, workspace.name, sessionId)
    try {
      if (fs.statSync(candidate).isDirectory()) found.push(candidate)
    } catch { /* not in this workspace */ }
  }
  return found
}

function cacheFiles (home, sessionId) {
  const dir = path.join(home, 'storages', 'session_projcache', 'sessions')
  const bare = sessionId.replace(/^session-/, '')
  const found = []
  for (const entry of readdirSafe(dir)) {
    if (!entry.isFile()) continue
    if (!entry.name.endsWith('.json')) continue
    if (entry.name.startsWith(sessionId) || entry.name === `${bare}.json`) found.push(path.join(dir, entry.name))
  }
  return found
}

function inspectSession (home, sessionId) {
  const dirs = sessionDirs(home, sessionId)
  const cache = cacheFiles(home, sessionId)
  const bytes = dirs.reduce((sum, dir) => sum + dirSize(dir), 0) +
    cache.reduce((sum, file) => {
      try {
        return sum + fs.statSync(file).size
      } catch {
        return sum
      }
    }, 0)
  return { dirs, cacheFiles: cache, bytes, mtime: latestMtime(dirs), found: dirs.length > 0 }
}

function readRegistry (home) {
  const file = path.join(home, 'storages', 'workspace.json')
  if (!fs.existsSync(file)) return { file, data: null }
  try {
    return { file, data: JSON.parse(fs.readFileSync(file, 'utf8')) }
  } catch (error) {
    return { file, data: null, error: message(error) }
  }
}

function registryVersion (home) {
  const { data } = readRegistry(home)
  const version = data && data.unit && typeof data.unit.version === 'number' ? data.unit.version : null
  return { data, version }
}

/** The host registry service, when this DSH build exposes it. */
function registryOf (ctx) {
  try {
    const service = ctx.get('workspaceRegistry')
    if (service && typeof service.list === 'function') return service
  } catch { /* service absent */ }
  return null
}

function findWorkspace (service, sessionId) {
  let entities = []
  try {
    entities = service.list()
  } catch {
    return null
  }
  for (const entity of entities) {
    let ids = []
    try {
      ids = Array.isArray(entity.sessionIds) ? entity.sessionIds : []
    } catch {
      ids = []
    }
    if (ids.includes(sessionId)) return entity
  }
  return null
}

function workspaceOfSession (ctx, home, sessionId) {
  const service = registryOf(ctx)
  if (service) {
    const entity = findWorkspace(service, sessionId)
    if (entity) return { workspaceId: entity.id, workspacePath: entity.path, ids: [...entity.sessionIds], mode: 'registry' }
  }
  const { data } = registryVersion(home)
  const tables = data && data.tables && data.tables.workspaces
  if (tables && typeof tables === 'object') {
    for (const [id, row] of Object.entries(tables)) {
      if (!row || !Array.isArray(row.sessionIds)) continue
      if (row.sessionIds.includes(sessionId)) {
        return { workspaceId: id, workspacePath: row.path, ids: [...row.sessionIds], mode: 'file' }
      }
    }
  }
  return null
}

/** Heuristic: is `$DSH_HOME` inside a directory a sync client would copy? */
function syncHint (home) {
  const haystack = home.toLowerCase()
  const markers = ['onedrive', 'dropbox', 'icloud', 'googledrive', 'nutstore', '坚果云', 'baidunetdisk', '百度网盘', 'webdav', 'syncthing', 'resilio']
  for (const marker of markers) {
    if (haystack.includes(marker)) return marker
  }
  return null
}

function scrubRegistryFile (home, sessionId) {
  const { file, data, error } = readRegistry(home)
  if (!data) return { changed: false, file, error }
  if (data.unit && typeof data.unit.version === 'number' && data.unit.version !== REGISTRY_VERSION) {
    return { changed: false, file, skipped: `registry schema version ${data.unit.version}` }
  }
  let changed = false
  const drop = (list) => {
    if (!Array.isArray(list)) return list
    const next = list.filter((id) => id !== sessionId)
    if (next.length !== list.length) changed = true
    return next
  }
  if (data.global && typeof data.global === 'object') {
    if (Array.isArray(data.global.archivedSessionIds)) data.global.archivedSessionIds = drop(data.global.archivedSessionIds)
    if (Array.isArray(data.global.pinnedSessionIds)) data.global.pinnedSessionIds = drop(data.global.pinnedSessionIds)
  }
  for (const table of Object.values(data.tables || {})) {
    if (!table || typeof table !== 'object') continue
    for (const row of Object.values(table)) {
      if (!row || typeof row !== 'object') continue
      if (Array.isArray(row.sessionIds)) row.sessionIds = drop(row.sessionIds)
    }
  }
  if (changed) {
    const tmp = `${file}.session-delete.tmp`
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
    fs.renameSync(tmp, file)
  }
  return { changed, file }
}

function moveIntoTrash (home, sessionId, dirs, cache, extra) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const trashId = `${stamp}_${sessionId}`
  const trashDir = path.join(home, 'session-trash', trashId)
  fs.mkdirSync(trashDir, { recursive: true })
  const moved = []
  for (const dir of dirs) {
    const workspace = path.basename(path.dirname(dir))
    const target = path.join(trashDir, workspace, path.basename(dir))
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.renameSync(dir, target)
    moved.push({ from: dir, to: target })
  }
  if (cache.length > 0) fs.mkdirSync(path.join(trashDir, '_projcache'), { recursive: true })
  for (const file of cache) {
    const target = path.join(trashDir, '_projcache', path.basename(file))
    fs.renameSync(file, target)
    moved.push({ from: file, to: target })
  }
  fs.writeFileSync(
    path.join(trashDir, 'manifest.json'),
    JSON.stringify({
      sessionId,
      deletedAt: new Date().toISOString(),
      workspaceId: extra.workspaceId ?? null,
      workspacePath: extra.workspacePath ?? null,
      archivedBefore: extra.archivedBefore === true,
      pinnedBefore: extra.pinnedBefore === true,
      moved,
    }, null, 2),
    'utf8',
  )
  return { trashId, trashDir, moved }
}

async function deleteSession (ctx, home, sessionId) {
  const info = inspectSession(home, sessionId)
  const { version } = registryVersion(home)
  const service = registryOf(ctx)
  const usable = Boolean(service) && (version === null || version === REGISTRY_VERSION)
  const entity = usable ? findWorkspace(service, sessionId) : null
  const archivedBefore = Boolean(usable && Array.isArray(service.archivedSessionIds) && service.archivedSessionIds.includes(sessionId))
  const pinnedBefore = Boolean(usable && Array.isArray(service.pinnedSessionIds) && service.pinnedSessionIds.includes(sessionId))
  const notes = []
  let registryMode = 'none'

  // Registry first, while the Session directory still exists: the accounting
  // getter filters ids by candidate membership, so detaching before the move
  // keeps the removal deliberate rather than incidental.
  if (usable && entity) {
    try {
      await entity.detachSession(sessionId)
      registryMode = 'registry'
    } catch (error) {
      notes.push(`registry detach failed: ${message(error)}`)
    }
    try {
      await service.unpinSession(sessionId)
    } catch (error) {
      notes.push(`registry unpin failed: ${message(error)}`)
    }
    try {
      await service.unarchiveSession(sessionId)
    } catch (error) {
      notes.push(`registry unarchive failed: ${message(error)}`)
    }
  }

  const hasFiles = info.found || info.cacheFiles.length > 0
  let trash = { trashId: null, trashDir: null, moved: [] }
  if (hasFiles) {
    try {
      trash = moveIntoTrash(home, sessionId, info.dirs, info.cacheFiles, {
        workspaceId: entity ? entity.id : null,
        workspacePath: entity ? entity.path : null,
        archivedBefore,
        pinnedBefore,
      })
    } catch (error) {
      if (registryMode === 'registry' && entity) {
        try {
          await entity.attachSession(sessionId)
        } catch { /* best effort rollback of the accounting change */ }
      }
      throw error
    }
  }

  if (registryMode !== 'registry') {
    const scrub = scrubRegistryFile(home, sessionId)
    registryMode = 'file'
    if (scrub.error) notes.push(`registry file: ${scrub.error}`)
    if (scrub.skipped) notes.push(`registry file untouched: ${scrub.skipped}`)
  }

  return {
    sessionId,
    found: hasFiles,
    bytes: info.bytes,
    movedCount: trash.moved.length,
    trashId: trash.trashId,
    trashDir: trash.trashDir,
    registryMode,
    needsReload: registryMode !== 'registry',
    archivedBefore,
    pinnedBefore,
    workspaceId: entity ? entity.id : null,
    workspacePath: entity ? entity.path : null,
    notes,
  }
}

async function restoreSession (ctx, home, trashId) {
  if (!TRASH_ID_RE.test(trashId)) throw new Error('invalid trashId')
  const trashRoot = path.resolve(path.join(home, 'session-trash'))
  const dir = path.resolve(trashRoot, trashId)
  if (dir !== trashRoot && !dir.startsWith(trashRoot + path.sep)) throw new Error('trashId escapes the trash directory')
  const manifestPath = path.join(dir, 'manifest.json')
  if (!fs.existsSync(manifestPath)) throw new Error('manifest.json missing; this trash entry cannot be restored automatically')
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  const sessionId = String(manifest.sessionId || '')
  if (!SESSION_ID_RE.test(sessionId)) throw new Error('manifest carries an unusable sessionId')

  const restored = []
  for (const item of manifest.moved || []) {
    if (!item || typeof item.from !== 'string' || typeof item.to !== 'string') continue
    fs.mkdirSync(path.dirname(item.from), { recursive: true })
    fs.renameSync(item.to, item.from)
    restored.push(item.from)
  }

  const service = registryOf(ctx)
  const notes = []
  let attached = false
  if (service && manifest.workspaceId) {
    let entity = null
    try {
      entity = service.get(manifest.workspaceId)
    } catch {
      entity = null
    }
    if (entity) {
      try {
        await entity.attachSession(sessionId)
        attached = true
      } catch (error) {
        notes.push(`registry re-attach failed: ${message(error)}`)
      }
      try {
        if (manifest.archivedBefore === true) {
          await service.archiveSession(sessionId, { stopActivity: true })
        } else if (manifest.pinnedBefore === true) {
          await service.pinSession(sessionId)
        }
      } catch (error) {
        notes.push(`registry state restore failed: ${message(error)}`)
      }
    } else {
      notes.push('workspace registration no longer exists; files restored only')
    }
  }

  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  } catch (error) {
    notes.push(`trash cleanup skipped: ${message(error)}`)
  }

  return {
    sessionId,
    restoredCount: restored.length,
    restored,
    attached,
    needsReload: !attached,
    notes,
  }
}

function listWorkspaceSessions (ctx, home, sessionId) {
  const sibling = workspaceOfSession(ctx, home, sessionId)
  const ids = sibling ? sibling.ids : [sessionId]
  const sessions = ids.map((id) => {
    const info = inspectSession(home, id)
    return {
      sessionId: id,
      bytes: info.bytes,
      mtime: info.mtime,
      isTarget: id === sessionId,
      present: info.found,
    }
  })
  return {
    workspaceId: sibling ? sibling.workspaceId : null,
    workspacePath: sibling ? sibling.workspacePath : null,
    mode: sibling ? sibling.mode : 'unknown',
    sessions,
  }
}

function trashEntries (home) {
  const root = path.join(home, 'session-trash')
  const entries = []
  for (const entry of readdirSafe(root)) {
    if (!entry.isDirectory()) continue
    const dir = path.join(root, entry.name)
    entries.push({ trashId: entry.name, bytes: dirSize(dir) })
  }
  return entries
}

function statsOf (home) {
  const root = path.join(home, 'sessions')
  const groups = []
  let totalBytes = 0
  let totalSessions = 0
  for (const workspace of readdirSafe(root)) {
    if (!workspace.isDirectory()) continue
    const dir = path.join(root, workspace.name)
    let bytes = 0
    let count = 0
    for (const session of readdirSafe(dir)) {
      if (!session.isDirectory()) continue
      bytes += dirSize(path.join(dir, session.name))
      count += 1
    }
    groups.push({ slug: workspace.name, sessions: count, bytes })
    totalBytes += bytes
    totalSessions += count
  }
  const trash = trashEntries(home)
  return {
    groups,
    totalBytes,
    totalSessions,
    trash: {
      entries: trash.length,
      bytes: trash.reduce((sum, entry) => sum + entry.bytes, 0),
      latest: trash.slice(-5),
    },
    cacheBytes: dirSize(path.join(home, 'storages', 'session_projcache', 'sessions')),
  }
}

function purgeTrash (home) {
  const root = path.join(home, 'session-trash')
  let freed = 0
  let removed = 0
  for (const entry of readdirSafe(root)) {
    const target = path.join(root, entry.name)
    const bytes = dirSize(target)
    try {
      fs.rmSync(target, { recursive: true, force: true, maxRetries: 3 })
      freed += bytes
      removed += 1
    } catch { /* a locked entry stays for the next run */ }
  }
  return { freed, removed }
}

/** The Session log to hand back as a download: the biggest readable file. */
function sessionLogFile (home, sessionId) {
  const dirs = sessionDirs(home, sessionId)
  let best = null
  for (const dir of dirs) {
    for (const entry of readdirSafe(dir)) {
      if (!entry.isFile()) continue
      const file = path.join(dir, entry.name)
      let stat
      try {
        stat = fs.statSync(file)
      } catch {
        continue
      }
      if (best === null || stat.size > best.size) best = { file, size: stat.size, name: entry.name }
    }
  }
  return best
}

function registerRoutes (ctx) {
  const home = dshHome()
  const dispose = ctx.webServer.register({
    kind: 'prefix',
    path: ROUTE_PREFIX,
    // The host's own route policy: a live, authenticated Peer is required.
    auth: 'required',
    handler: async (request, response) => {
      const url = new URL(request.url || '/', 'http://127.0.0.1')
      const status = await admissionStatus(ctx, request)
      if (status !== 0) {
        sendJson(response, status, { ok: false, error: status === 401 ? 'unauthorized' : status === 503 ? 'authentication unavailable' : 'request not admitted by DSH host' })
        return
      }
      const querySessionId = String(url.searchParams.get('sessionId') || '')
      const route = url.pathname.startsWith(ROUTE_PREFIX) ? url.pathname.slice(ROUTE_PREFIX.length) : url.pathname

      if (request.method === 'GET' && route === '/inspect') {
        if (!SESSION_ID_RE.test(querySessionId)) {
          sendJson(response, 400, { ok: false, error: 'invalid sessionId' })
          return
        }
        try {
          const info = inspectSession(home, querySessionId)
          const sibling = workspaceOfSession(ctx, home, querySessionId)
          const service = registryOf(ctx)
          sendJson(response, 200, {
            ok: true,
            sessionId: querySessionId,
            found: info.found,
            bytes: info.bytes,
            mtime: info.mtime,
            files: info.dirs.length,
            cacheFiles: info.cacheFiles.length,
            workspaceId: sibling ? sibling.workspaceId : null,
            workspacePath: sibling ? sibling.workspacePath : null,
            registryMode: sibling ? sibling.mode : 'none',
            archived: Boolean(service && service.archivedSessionIds && service.archivedSessionIds.includes(querySessionId)),
            pinned: Boolean(service && service.pinnedSessionIds && service.pinnedSessionIds.includes(querySessionId)),
            syncHint: syncHint(home),
          })
        } catch (error) {
          sendJson(response, 500, { ok: false, error: message(error) })
        }
        return
      }

      if (request.method === 'GET' && route === '/list') {
        if (!SESSION_ID_RE.test(querySessionId)) {
          sendJson(response, 400, { ok: false, error: 'invalid sessionId' })
          return
        }
        try {
          sendJson(response, 200, { ok: true, ...listWorkspaceSessions(ctx, home, querySessionId) })
        } catch (error) {
          sendJson(response, 500, { ok: false, error: message(error) })
        }
        return
      }

      if (request.method === 'GET' && route === '/stats') {
        try {
          sendJson(response, 200, { ok: true, ...statsOf(home) })
        } catch (error) {
          sendJson(response, 500, { ok: false, error: message(error) })
        }
        return
      }

      if (request.method === 'GET' && route === '/export') {
        if (!SESSION_ID_RE.test(querySessionId)) {
          sendJson(response, 400, { ok: false, error: 'invalid sessionId' })
          return
        }
        const log = sessionLogFile(home, querySessionId)
        if (!log) {
          sendJson(response, 404, { ok: false, error: 'no session log on disk' })
          return
        }
        response.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-disposition': `attachment; filename="${querySessionId}__${log.name}"`,
          'content-length': log.size,
          'cache-control': 'no-store',
        })
        fs.createReadStream(log.file).pipe(response)
        return
      }

      if (request.method === 'POST' && (route === '/delete' || route === '/delete-many' || route === '/restore' || route === '/purge-trash')) {
        let body
        try {
          body = await readBody(request)
        } catch (error) {
          sendJson(response, 400, { ok: false, error: message(error) })
          return
        }
        if (route === '/delete') {
          const target = String(body.sessionId || querySessionId || '')
          if (!SESSION_ID_RE.test(target)) {
            sendJson(response, 400, { ok: false, error: 'invalid sessionId' })
            return
          }
          try {
            sendJson(response, 200, { ok: true, ...(await deleteSession(ctx, home, target)) })
          } catch (error) {
            sendJson(response, 500, { ok: false, error: message(error) })
          }
          return
        }
        if (route === '/delete-many') {
          const ids = Array.isArray(body.sessionIds) ? body.sessionIds.map(String) : []
          const valid = ids.filter((id) => SESSION_ID_RE.test(id))
          if (valid.length === 0) {
            sendJson(response, 400, { ok: false, error: 'no valid sessionIds' })
            return
          }
          const results = []
          for (const id of valid) {
            try {
              results.push({ ok: true, ...(await deleteSession(ctx, home, id)) })
            } catch (error) {
              results.push({ ok: false, sessionId: id, error: message(error) })
            }
          }
          sendJson(response, 200, {
            ok: true,
            requested: ids.length,
            deleted: results.filter((item) => item.ok).length,
            failed: results.filter((item) => !item.ok).length,
            results,
            needsReload: results.some((item) => item.ok && item.needsReload),
          })
          return
        }
        if (route === '/restore') {
          const trashId = String(body.trashId || '')
          try {
            sendJson(response, 200, { ok: true, ...(await restoreSession(ctx, home, trashId)) })
          } catch (error) {
            sendJson(response, 500, { ok: false, error: message(error) })
          }
          return
        }
        if (body.confirm !== true) {
          sendJson(response, 400, { ok: false, error: 'purge-trash requires {"confirm": true}' })
          return
        }
        try {
          sendJson(response, 200, { ok: true, ...purgeTrash(home) })
        } catch (error) {
          sendJson(response, 500, { ok: false, error: message(error) })
        }
        return
      }

      sendJson(response, 404, { ok: false, error: 'unknown route', path: url.pathname })
    },
  })
  return dispose
}

export function apply (ctx) {
  ctx.effect(() => {
    const dispose = registerRoutes(ctx)
    return () => {
      try {
        if (typeof dispose === 'function') dispose()
        else if (dispose && typeof dispose.dispose === 'function') dispose.dispose()
      } catch { /* the fiber tears the route down anyway */ }
    }
  }, 'dsh-session-delete: routes')
}
