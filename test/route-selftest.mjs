/**
 * Self-test for dsh-session-delete's host routes.
 *
 * Runs the real handler against a fake `$DSH_HOME` and a stub workspace
 * registry, so the delete/restore/batch/purge paths are exercised without
 * touching a live DSH installation.
 *
 *   node test/route-selftest.mjs
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const HOME = path.join(HERE, '_home')
const PLUGIN = path.join(HERE, '..', 'lib', 'index.js')

const ID1 = 'session-11111111-1111-4111-8111-111111111111'
const ID2 = 'session-22222222-2222-4222-8222-222222222222'
const ROW = 'row-1'

let failures = 0
function check (label, condition, detail) {
  if (condition) {
    console.log(`  ok   ${label}`)
    return
  }
  failures += 1
  console.log(`  FAIL ${label}${detail === undefined ? '' : ` → ${String(detail)}`}`)
}

function reset () {
  fs.rmSync(HOME, { recursive: true, force: true })
  fs.mkdirSync(path.join(HOME, 'sessions', 'ws-a'), { recursive: true })
  fs.mkdirSync(path.join(HOME, 'storages', 'session_projcache', 'sessions'), { recursive: true })
  for (const id of [ID1, ID2]) {
    const dir = path.join(HOME, 'sessions', 'ws-a', id)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), Buffer.alloc(4096, 7))
  }
  fs.writeFileSync(path.join(HOME, 'storages', 'session_projcache', 'sessions', `${ID1}.json`), '{"title":"one"}')
  fs.writeFileSync(path.join(HOME, 'storages', 'workspace.json'), JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    global: { archivedSessionIds: [ID1], pinnedSessionIds: [ID1] },
    tables: { workspaces: { [ROW]: { path: 'C:\\ws-a', title: 'ws-a', sessionIds: [ID1, ID2] } } },
  }, null, 2))
}

function makeRegistry () {
  const entity = {
    id: ROW,
    path: 'C:\\ws-a',
    sessionIds: [ID1, ID2],
    async detachSession (sessionId) {
      entity.sessionIds = entity.sessionIds.filter((id) => id !== sessionId)
    },
    async attachSession (sessionId) {
      if (!entity.sessionIds.includes(sessionId)) entity.sessionIds.push(sessionId)
    },
  }
  const registry = {
    archivedSessionIds: [ID1],
    pinnedSessionIds: [ID1],
    list: () => [entity],
    get: (id) => (id === ROW ? entity : undefined),
    async unarchiveSession (sessionId) {
      registry.archivedSessionIds = registry.archivedSessionIds.filter((id) => id !== sessionId)
    },
    async unpinSession (sessionId) {
      registry.pinnedSessionIds = registry.pinnedSessionIds.filter((id) => id !== sessionId)
    },
    async pinSession (sessionId) {
      registry.pinnedSessionIds = [sessionId, ...registry.pinnedSessionIds]
    },
    async archiveSession (sessionId) {
      registry.archivedSessionIds = [...registry.archivedSessionIds, sessionId]
    },
    entity,
  }
  return registry
}

function makeContext (registry, connection) {
  let handler = null
  let routeOptions = null
  const ctx = {
    webServer: {
      register (options) {
        handler = options.handler
        routeOptions = options
        return () => {}
      },
    },
    effect (fn) {
      fn()
      return () => {}
    },
    get (name) {
      if (name === 'workspaceRegistry') {
        if (registry === null) throw new Error('no registry')
        return registry
      }
      if (name === 'connection') {
        if (connection === undefined) throw new Error('no connection service')
        return connection
      }
      return undefined
    },
    handler: () => handler,
    routeOptions: () => routeOptions,
  }
  return ctx
}

function makeRequest (method, url, body, headers = {}) {
  const stream = {
    method,
    url,
    headers: { host: '127.0.0.1:65452', ...headers },
    async * [Symbol.asyncIterator] () {
      if (body !== undefined) yield Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
    },
  }
  return stream
}

function makeResponse () {
  const chunks = []
  let resolveDone = () => {}
  const response = new Writable({
    write (chunk, _encoding, callback) {
      chunks.push(Buffer.from(chunk))
      callback()
    },
  })
  response.statusCode = 0
  response.headers = {}
  response.done = new Promise((resolve) => { resolveDone = resolve })
  response.writeHead = (status, headers) => {
    response.statusCode = status
    response.headers = headers || {}
    return response
  }
  response.on('finish', () => {
    response.raw = Buffer.concat(chunks)
    response.body = response.raw.toString('utf8')
    resolveDone()
  })
  return response
}

async function call (ctx, method, url, body, headers) {
  const handler = ctx.handler()
  const response = makeResponse()
  await handler(makeRequest(method, url, body, headers), response)
  await response.done
  let json = null
  try {
    json = JSON.parse(response.body)
  } catch { /* export route sends bytes */ }
  return { status: response.statusCode, json, headers: response.headers, raw: response.raw }
}

async function main () {
  process.env.DSH_HOME = HOME
  reset()
  const registry = makeRegistry()
  const ctx = makeContext(registry)
  const plugin = await import(pathToFileURL(PLUGIN).href)
  plugin.apply(ctx)

  console.log('inspect')
  {
    const result = await call(ctx, 'GET', `/dsh-session-delete/inspect?sessionId=${ID1}`)
    check('200 + ok', result.status === 200 && result.json && result.json.ok === true, result.status)
    check('reports bytes', result.json && result.json.bytes > 0, result.json && result.json.bytes)
    check('reports workspace', result.json && result.json.workspaceId === ROW, result.json && result.json.workspaceId)
    check('reports archived flag', result.json && result.json.archived === true)
  }

  console.log('guards')
  {
    const crossSite = await call(ctx, 'GET', `/dsh-session-delete/inspect?sessionId=${ID1}`, undefined, { 'sec-fetch-site': 'cross-site', origin: 'https://evil.test' })
    check('cross-site rejected', crossSite.status === 403, crossSite.status)
    const badId = await call(ctx, 'GET', '/dsh-session-delete/inspect?sessionId=../../etc/passwd')
    check('invalid sessionId rejected', badId.status === 400, badId.status)
  }

  console.log('host admission')
  {
    let seenFacts = null
    const allowCtx = makeContext(registry, {
      admit: async (facts) => {
        seenFacts = facts
        return { peer: { id: 'peer-test' } }
      },
    })
    plugin.apply(allowCtx)
    const allowed = await call(allowCtx, 'GET', `/dsh-session-delete/inspect?sessionId=${ID1}`)
    check('admitted peer reaches the route', allowed.status === 200 && allowed.json.ok === true, allowed.status)
    check('facts carry method + url', Boolean(seenFacts && seenFacts.method === 'GET' && String(seenFacts.url).startsWith('http://127.0.0.1:65452/dsh-session-delete/inspect')), seenFacts && seenFacts.url)
    check('route registers auth: required', allowCtx.routeOptions().auth === 'required', allowCtx.routeOptions().auth)

    for (const code of [401, 403, 503]) {
      const rejectCtx = makeContext(registry, { admit: async () => ({ rejection: code }) })
      plugin.apply(rejectCtx)
      const denied = await call(rejectCtx, 'POST', '/dsh-session-delete/delete', { sessionId: ID1 })
      check(`rejection ${code} is enforced`, denied.status === code && denied.json.ok === false, denied.status)
    }
    check('rejected call had no side effect', fs.existsSync(path.join(HOME, 'sessions', 'ws-a', ID1)))

    const brokenCtx = makeContext(registry, { admit: async () => { throw new Error('boom') } })
    plugin.apply(brokenCtx)
    const broken = await call(brokenCtx, 'GET', '/dsh-session-delete/stats')
    check('admit throwing fails closed with 503', broken.status === 503, broken.status)

    const oddCtx = makeContext(registry, { admit: async () => ({}) })
    plugin.apply(oddCtx)
    const odd = await call(oddCtx, 'GET', '/dsh-session-delete/stats')
    check('unknown verdict fails closed', odd.status === 403, odd.status)
  }

  console.log('delete (registry path)')
  let trashId = null
  {
    const result = await call(ctx, 'POST', '/dsh-session-delete/delete', { sessionId: ID1 })
    check('200 + ok', result.status === 200 && result.json.ok === true, result.status)
    check('registry mode', result.json.registryMode === 'registry', result.json.registryMode)
    check('no reload needed', result.json.needsReload === false, result.json.needsReload)
    check('directory moved away', !fs.existsSync(path.join(HOME, 'sessions', 'ws-a', ID1)))
    check('cache moved away', !fs.existsSync(path.join(HOME, 'storages', 'session_projcache', 'sessions', `${ID1}.json`)))
    check('detached from workspace', !registry.entity.sessionIds.includes(ID1), registry.entity.sessionIds.join(','))
    check('dropped from archive + pin', registry.archivedSessionIds.length === 0 && registry.pinnedSessionIds.length === 0)
    trashId = result.json.trashId
    const manifestPath = path.join(HOME, 'session-trash', trashId, 'manifest.json')
    check('manifest written', fs.existsSync(manifestPath))
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    check('manifest keeps workspace + flags', manifest.workspaceId === ROW && manifest.archivedBefore === true)
  }

  console.log('restore')
  {
    const result = await call(ctx, 'POST', '/dsh-session-delete/restore', { trashId })
    check('200 + ok', result.status === 200 && result.json.ok === true, result.status)
    check('files back on disk', fs.existsSync(path.join(HOME, 'sessions', 'ws-a', ID1, 'session.v4.jsonl.zstd')))
    check('re-attached to workspace', registry.entity.sessionIds.includes(ID1), registry.entity.sessionIds.join(','))
    check('archive flag restored', registry.archivedSessionIds.includes(ID1))
    check('trash entry consumed', !fs.existsSync(path.join(HOME, 'session-trash', trashId)))
  }

  console.log('list + stats + export')
  {
    const listed = await call(ctx, 'GET', `/dsh-session-delete/list?sessionId=${ID2}`)
    check('lists siblings', listed.json && Array.isArray(listed.json.sessions) && listed.json.sessions.length === 2, listed.json && listed.json.sessions && listed.json.sessions.length)
    const stats = await call(ctx, 'GET', '/dsh-session-delete/stats')
    check('stats totals', stats.json && stats.json.totalSessions === 2 && stats.json.totalBytes > 0, JSON.stringify(stats.json && { s: stats.json.totalSessions, b: stats.json.totalBytes }))
    const exported = await call(ctx, 'GET', `/dsh-session-delete/export?sessionId=${ID2}`)
    check('export streams the log', exported.status === 200 && exported.raw.length === 4096, exported.raw && exported.raw.length)
    check('export sets a filename', String(exported.headers['content-disposition'] || '').includes(ID2))
  }

  console.log('delete-many + purge')
  {
    const batch = await call(ctx, 'POST', '/dsh-session-delete/delete-many', { sessionIds: [ID1, ID2] })
    check('deleted both', batch.json && batch.json.deleted === 2, JSON.stringify(batch.json && { d: batch.json.deleted, f: batch.json.failed }))
    const refused = await call(ctx, 'POST', '/dsh-session-delete/purge-trash', {})
    check('purge needs confirmation', refused.status === 400, refused.status)
    const purged = await call(ctx, 'POST', '/dsh-session-delete/purge-trash', { confirm: true })
    check('purge frees space', purged.json && purged.json.removed >= 1 && purged.json.freed > 0, JSON.stringify(purged.json))
    check('trash emptied', fs.readdirSync(path.join(HOME, 'session-trash')).length === 0)
  }

  console.log('fallbacks')
  {
    reset()
    const noRegistry = makeContext(null)
    plugin.apply(noRegistry)
    const result = await call(noRegistry, 'POST', '/dsh-session-delete/delete', { sessionId: ID1 })
    check('file mode without registry', result.json && result.json.registryMode === 'file', result.json && result.json.registryMode)
    check('asks for a reload in file mode', result.json && result.json.needsReload === true)
    const file = JSON.parse(fs.readFileSync(path.join(HOME, 'storages', 'workspace.json'), 'utf8'))
    check('registry file scrubbed', !file.tables.workspaces[ROW].sessionIds.includes(ID1))
    check('global sets scrubbed', file.global.archivedSessionIds.length === 0 && file.global.pinnedSessionIds.length === 0)

    reset()
    fs.writeFileSync(path.join(HOME, 'storages', 'workspace.json'), JSON.stringify({
      unit: { name: 'workspace', version: 3 },
      global: { archivedSessionIds: [ID1], pinnedSessionIds: [] },
      tables: { workspaces: { [ROW]: { path: 'C:\\ws-a', title: 'ws-a', sessionIds: [ID1] } } },
    }, null, 2))
    const guardedCtx = makeContext(null)
    plugin.apply(guardedCtx)
    const guarded = await call(guardedCtx, 'POST', '/dsh-session-delete/delete', { sessionId: ID1 })
    check('version guard degrades safely', guarded.json && guarded.json.registryMode === 'file' && guarded.json.notes.some((note) => note.includes('registry file untouched')), JSON.stringify(guarded.json && guarded.json.notes))
    const kept = JSON.parse(fs.readFileSync(path.join(HOME, 'storages', 'workspace.json'), 'utf8'))
    check('unknown schema left untouched', kept.tables.workspaces[ROW].sessionIds.includes(ID1))
  }

  fs.rmSync(HOME, { recursive: true, force: true })
  console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
