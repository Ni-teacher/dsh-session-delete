/**
 * dsh-session-delete — host half.
 *
 * The stock sidebar can archive a Session but never delete it. This plugin adds
 * the missing half: a `/dsh-session-delete/delete` route that
 *   1. finds the Session on disk (`$DSH_HOME/sessions/<workspace>/<id>`),
 *   2. MOVES it (plus its projection-cache entry) into `$DSH_HOME/session-trash/`,
 *   3. removes the id from `$DSH_HOME/storages/workspace.json`
 *      (`global.archivedSessionIds`, `global.pinnedSessionIds`, every
 *      `tables.workspaces[*].sessionIds`).
 *
 * Nothing is unlinked: the Session lands in the trash directory and can be
 * restored by moving it back. The client half (lib/client.js) adds the menu
 * item that calls this route.
 *
 * @module dsh-session-delete
 */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export const inject = ['webServer']

const SESSION_ID_RE = /^(session-)?[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
const ROUTE_PREFIX = '/dsh-session-delete'

function dshHome () {
  const fromEnv = String(process.env.DSH_HOME || '').trim()
  if (fromEnv) return fromEnv
  return path.join(os.homedir(), '.dsh')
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

async function readBody (request, limit = 64 * 1024) {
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

function listSessionDirs (home, sessionId) {
  const root = path.join(home, 'sessions')
  const found = []
  let workspaces = []
  try {
    workspaces = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory())
  } catch {
    return found
  }
  for (const workspace of workspaces) {
    const candidate = path.join(root, workspace.name, sessionId)
    try {
      if (fs.statSync(candidate).isDirectory()) found.push(candidate)
    } catch { /* not in this workspace */ }
  }
  return found
}

function listCacheFiles (home, sessionId) {
  const dir = path.join(home, 'storages', 'session_projcache', 'sessions')
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter((entry) => entry.isFile() && entry.name.startsWith(sessionId) && entry.name.endsWith('.json'))
    .map((entry) => path.join(dir, entry.name))
    .concat(
      entries
        .filter((entry) => entry.isFile() && entry.name === `${sessionId.replace(/^session-/, '')}.json`)
        .map((entry) => path.join(dir, entry.name)),
    )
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
      let children = []
      try {
        children = fs.readdirSync(current)
      } catch {
        continue
      }
      for (const child of children) stack.push(path.join(current, child))
    } else {
      total += stat.size
    }
  }
  return total
}

function moveIntoTrash (home, sessionId, dirs, cacheFiles) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const trashDir = path.join(home, 'session-trash', `${stamp}_${sessionId}`)
  fs.mkdirSync(trashDir, { recursive: true })
  const moved = []
  for (const dir of dirs) {
    const workspace = path.basename(path.dirname(dir))
    const target = path.join(trashDir, workspace, path.basename(dir))
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.renameSync(dir, target)
    moved.push({ from: dir, to: target })
  }
  const cacheTrash = path.join(trashDir, '_projcache')
  for (const file of cacheFiles) {
    fs.mkdirSync(cacheTrash, { recursive: true })
    const target = path.join(cacheTrash, path.basename(file))
    fs.renameSync(file, target)
    moved.push({ from: file, to: target })
  }
  fs.writeFileSync(
    path.join(trashDir, 'manifest.json'),
    JSON.stringify({ sessionId, deletedAt: new Date().toISOString(), moved }, null, 2),
    'utf8',
  )
  return { trashDir, moved }
}

function readRegistry (home) {
  const file = path.join(home, 'storages', 'workspace.json')
  if (!fs.existsSync(file)) return { file, data: null }
  try {
    return { file, data: JSON.parse(fs.readFileSync(file, 'utf8')) }
  } catch (error) {
    return { file, data: null, error: String(error && error.message ? error.message : error) }
  }
}

function scrubRegistry (home, sessionId) {
  const { file, data, error } = readRegistry(home)
  if (!data) return { changed: false, file, error }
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
  // tables.<name>.<rowId> — rows carry their own sessionIds list.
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

function inspect (home, sessionId) {
  const dirs = listSessionDirs(home, sessionId)
  const cacheFiles = listCacheFiles(home, sessionId)
  const bytes = dirs.reduce((sum, dir) => sum + dirSize(dir), 0)
  return { found: dirs.length > 0, dirs, cacheFiles, bytes }
}

function registerRoutes (ctx) {
  const home = dshHome()
  const dispose = ctx.webServer.register({
    kind: 'prefix',
    path: ROUTE_PREFIX,
    handler: async (request, response) => {
      const url = new URL(request.url || '/', 'http://127.0.0.1')
      if (!sameOrigin(request)) {
        sendJson(response, 403, { ok: false, error: 'cross-origin request rejected' })
        return
      }
      const sessionId = String(url.searchParams.get('sessionId') || '')
      if (request.method === 'GET' && url.pathname === `${ROUTE_PREFIX}/inspect`) {
        if (!SESSION_ID_RE.test(sessionId)) {
          sendJson(response, 400, { ok: false, error: 'invalid sessionId' })
          return
        }
        try {
          const info = inspect(home, sessionId)
          sendJson(response, 200, { ok: true, sessionId, ...info })
        } catch (error) {
          sendJson(response, 500, { ok: false, error: String(error && error.message ? error.message : error) })
        }
        return
      }
      if (request.method === 'POST' && url.pathname === `${ROUTE_PREFIX}/delete`) {
        let body
        try {
          body = await readBody(request)
        } catch (error) {
          sendJson(response, 400, { ok: false, error: String(error && error.message ? error.message : error) })
          return
        }
        const target = String(body.sessionId || sessionId || '')
        if (!SESSION_ID_RE.test(target)) {
          sendJson(response, 400, { ok: false, error: 'invalid sessionId' })
          return
        }
        try {
          const info = inspect(home, target)
          if (!info.found) {
            // Nothing on disk: still scrub the registry so a stale row goes away.
            const scrubbed = scrubRegistry(home, target)
            sendJson(response, 200, { ok: true, sessionId: target, moved: [], trashDir: null, registry: scrubbed, note: 'no session directory found; registry scrubbed only' })
            return
          }
          const { trashDir, moved } = moveIntoTrash(home, target, info.dirs, info.cacheFiles)
          const registry = scrubRegistry(home, target)
          sendJson(response, 200, { ok: true, sessionId: target, moved, trashDir, registry, bytes: info.bytes })
        } catch (error) {
          sendJson(response, 500, { ok: false, error: String(error && error.message ? error.message : error) })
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
