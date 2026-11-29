/**
 * Standalone harness for dsh-session-delete's host route.
 * Builds a throwaway $DSH_HOME, mounts the plugin's route handler against a
 * stub webServer, and drives inspect + delete over fake request objects.
 *
 * Run:  node --check is not enough; execute with the bundled node shim.
 *   $env:DSH_DESKTOP_NODE_EXECUTABLE='...DeepSeek Harness.exe'
 *   & '...\runtime\bin\node.cmd' test/route-selftest.mjs
 */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '_home')
fs.rmSync(root, { recursive: true, force: true })

const sessionId = 'session-11111111-2222-3333-4444-555555555555'
const workspace = '--C-test--'
const sessionDir = path.join(root, 'sessions', workspace, sessionId)
fs.mkdirSync(sessionDir, { recursive: true })
fs.writeFileSync(path.join(sessionDir, 'session.v4.jsonl.zstd'), Buffer.alloc(2048, 1))
const cacheDir = path.join(root, 'storages', 'session_projcache', 'sessions')
fs.mkdirSync(cacheDir, { recursive: true })
fs.writeFileSync(path.join(cacheDir, `${sessionId}.json`), '{"cache":true}')
fs.writeFileSync(
  path.join(root, 'storages', 'workspace.json'),
  JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    global: { initialized: true, archivedSessionIds: [sessionId], pinnedSessionIds: [sessionId] },
    tables: { workspaces: { w1: { path: 'C:\\test', title: 'test', sessionIds: ['session-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', sessionId] } } },
  }, null, 2),
)

process.env.DSH_HOME = root

const plugin = await import(pathToFileURL(path.join(here, '..', 'lib', 'index.js')).href)

let captured = null
const ctx = {
  effect (fn) { return fn() },
  webServer: { register (config) { captured = config; return () => {} } },
}
plugin.apply(ctx)
if (!captured) throw new Error('route was not registered')

function fakeResponse () {
  return {
    status: 0,
    headers: null,
    body: '',
    writeHead (status, headers) { this.status = status; this.headers = headers },
    end (body) { this.body = body },
  }
}

function fakeRequest ({ method = 'GET', url, headers = {}, body }) {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
  return {
    method,
    url,
    headers,
    async * [Symbol.asyncIterator] () { for (const chunk of chunks) yield chunk },
  }
}

async function call (spec) {
  const response = fakeResponse()
  await captured.handler(fakeRequest(spec), response)
  return { status: response.status, json: response.body ? JSON.parse(response.body) : null }
}

const headers = { origin: 'http://127.0.0.1:65452', host: '127.0.0.1:65452' }

const inspected = await call({ url: `/dsh-session-delete/inspect?sessionId=${sessionId}`, headers })
console.log('inspect:', inspected.status, { found: inspected.json.found, bytes: inspected.json.bytes })

const blocked = await call({ method: 'POST', url: '/dsh-session-delete/delete', headers: { ...headers, 'sec-fetch-site': 'cross-site' }, body: { sessionId } })
console.log('cross-site rejected:', blocked.status, blocked.json.error)

const deleted = await call({ method: 'POST', url: '/dsh-session-delete/delete', headers, body: { sessionId } })
console.log('delete:', deleted.status, { moved: deleted.json.moved.length, trash: !!deleted.json.trashDir, registry: deleted.json.registry })

const trashDir = deleted.json.trashDir
const manifest = JSON.parse(fs.readFileSync(path.join(trashDir, 'manifest.json'), 'utf8'))
const registry = JSON.parse(fs.readFileSync(path.join(root, 'storages', 'workspace.json'), 'utf8'))
const cacheLeft = fs.readdirSync(cacheDir)

const checks = {
  sessionDirGone: !fs.existsSync(sessionDir),
  sessionInTrash: fs.existsSync(path.join(trashDir, workspace, sessionId, 'session.v4.jsonl.zstd')),
  cacheMoved: cacheLeft.length === 0 && fs.existsSync(path.join(trashDir, '_projcache', `${sessionId}.json`)),
  manifestMoved: manifest.moved.length === 2,
  archivedScrubbed: !registry.global.archivedSessionIds.includes(sessionId),
  pinnedScrubbed: !registry.global.pinnedSessionIds.includes(sessionId),
  workspaceScrubbed: !registry.tables.workspaces.w1.sessionIds.includes(sessionId),
  registryKeptOthers: registry.tables.workspaces.w1.sessionIds.length === 1,
}
console.log('checks:', checks)

const missing = await call({ method: 'POST', url: '/dsh-session-delete/delete', headers, body: { sessionId } })
console.log('second delete (idempotent):', missing.status, missing.json.ok, missing.json.note || '')

const failed = Object.entries(checks).filter(([, ok]) => !ok)
fs.rmSync(root, { recursive: true, force: true })
if (failed.length) {
  console.error('FAILED:', failed.map(([name]) => name).join(', '))
  process.exit(1)
}
console.log('ALL CHECKS PASSED')
