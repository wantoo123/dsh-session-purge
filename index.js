/**
 * Host half of the session-purge bundle: permanently removes the on-disk
 * artifacts of one stored Session.
 *
 * The Session persistence seam has no delete operation, so a Session log
 * accumulates under its root forever. This bundle deletes the artifacts the
 * JSONL backend owns for one Session — every released
 * `session[.vN].jsonl[.zstd]` generation plus the `session.lock` marker — and
 * leaves everything it cannot prove is that Session's own file untouched. The
 * Session-owned directory itself is removed only when it ends up empty, so a
 * directory holding anything else survives.
 *
 * Around the log files this bundle performs best-effort bookkeeping:
 * the derived projection-cache row, and the Workspace registry's archive, pin
 * and membership accounts that still name the Session. Both are caches of a
 * Session that no longer exists; a failure there is reported as a warning and
 * never turns a completed deletion into an error.
 *
 * The Client half talks to this half over one private HTTP route. The route
 * speaks the Connection RPC envelope (`client-request` in,
 * `server-response` out) and reuses Connection's own Host/Origin fence and
 * browser authentication through `connection.admit`, so only the authenticated
 * owner Peer can reach it.
 *
 * @module dsh-session-purge
 */

import { readdir, rmdir, stat, unlink } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

/** Route this Host half serves and the Client half posts to. */
const CHANNEL = '/dsh-session-purge'

/** One released log generation: `session.jsonl`, `session.v4.jsonl.zstd`, … */
const GENERATION_FILE = /^session(?:\.[A-Za-z0-9]+)*\.jsonl(?:\.zstd)?$/

/** The write-ownership marker the JSONL backend keeps beside a log. */
const LOCK_FILE = /^session\.lock$/

/** Characters a Session id may carry before it becomes a path segment. */
const SESSION_ID_PATTERN = /^[A-Za-z0-9._-]{1,200}$/

/** Request bodies on this route are one small JSON object. */
const MAX_BODY_BYTES = 64 * 1024

/** Bundle row id and the Host services this half cannot work without. */
export const name = 'session-purge'
export const inject = ['connection', 'sessionPersistence', 'webServer']

/** A refusal this bundle wants the Client to show verbatim. */
class PurgeRefusal extends Error {
  /**
   * @param code - stable machine-readable code carried on the RPC failure.
   * @param message - human-readable reason shown in the dialog.
   */
  constructor(code, message) {
    super(message)
    this.name = 'PurgeRefusal'
    this.code = code
  }
}

/**
 * Serve the private route used by this bundle's Client half.
 * @param ctx - owning plugin context; the route is disposed with it.
 * @param config - optional row configuration from `cordis.patch.yml`.
 */
export function apply(ctx, config) {
  const settings = {
    /** Refuse Sessions that are not in the registry's archive set. */
    requireArchived: config?.requireArchived !== false,
    /** Walk `parentSession` links and delete subagent descendants too. */
    deleteSubagents: config?.deleteSubagents !== false,
    /** Delete the derived projection-cache row of a deleted Session. */
    cleanDerivedCache: config?.cleanDerivedCache !== false,
  }
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: CHANNEL,
    handler: (request, response) => serve(ctx, settings, request, response),
  }), 'session-purge: route')
}

/**
 * Answer one request on this bundle's route.
 * @param ctx - owning plugin context.
 * @param settings - resolved row configuration.
 * @param request - incoming HTTP request.
 * @param response - response to own.
 */
async function serve(ctx, settings, request, response) {
  const rejection = admitOwner(ctx, request)
  if (rejection !== undefined) {
    writeText(response, rejection, rejection === 401 ? 'unauthorized' : 'forbidden')
    return
  }
  const endpoint = endpointOf(request.url)
  if (request.method !== 'POST' || endpoint === undefined) {
    writeText(response, 404, 'not found')
    return
  }
  if (contentTypeOf(request) !== 'application/json') {
    writeText(response, 415, 'content type must be application/json')
    return
  }
  let body
  try {
    body = await readJsonBody(request)
  } catch (reason) {
    writeText(response, reason?.code === 'BODY_TOO_LARGE' ? 413 : 400, 'body is not JSON')
    return
  }
  const rpcId = typeof body?.rpcId === 'string' ? body.rpcId : 'invalid-request'
  if (body?.type !== 'client-request' || typeof body?.method !== 'string' || body.method !== endpoint) {
    writeJson(response, 200, {
      type: 'server-response',
      rpcId,
      result: failure('gateway/bad-request', 'invalid client-request message'),
    })
    return
  }
  let result
  try {
    if (endpoint === 'describe') result = { ok: true, value: await describeSession(ctx, settings, body.payload) }
    else if (endpoint === 'delete') result = { ok: true, value: await purgeSession(ctx, settings, body.payload) }
    else result = failure('purge/unknown-endpoint', `unknown endpoint '${endpoint}'`)
  } catch (reason) {
    result = failureOf(reason)
  }
  writeJson(response, 200, { type: 'server-response', rpcId, result })
}

/**
 * Apply Connection's Host/Origin fence, browser authentication and Peer
 * admission, then require the owner principal.
 * @param ctx - owning plugin context.
 * @param request - incoming HTTP request.
 * @returns the rejection status, or undefined when an owner may proceed.
 */
function admitOwner(ctx, request) {
  const connection = ctx.connection
  if (typeof connection?.admit === 'function') {
    const admission = connection.admit(request)
    if (admission !== null && typeof admission === 'object' && 'rejection' in admission) return admission.rejection
    const principal = admission?.peer?.principal
    if (principal?.kind !== 'owner') return 403
    return undefined
  }
  const rejection = typeof connection?.requestRejection === 'function'
    ? connection.requestRejection(request)
    : 401
  return rejection ?? 401
}

/**
 * Read the endpoint segment of one request path.
 * @param url - request URL as the HTTP carrier reported it.
 * @returns the endpoint, or undefined when the path is not this route.
 */
function endpointOf(url) {
  let pathname
  try {
    pathname = new URL(url ?? '/', 'http://dsh.internal').pathname
  } catch {
    return undefined
  }
  if (!pathname.startsWith(`${CHANNEL}/`)) return undefined
  const endpoint = pathname.slice(CHANNEL.length + 1)
  if (!/^[A-Za-z0-9_$.-]+$/.test(endpoint)) return undefined
  return endpoint
}

/**
 * Read the request's media type without its parameters.
 * @param request - incoming HTTP request.
 * @returns the lower-case media type, when one was sent.
 */
function contentTypeOf(request) {
  const raw = request.headers['content-type']
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' ? value.split(';', 1)[0].trim().toLowerCase() : undefined
}

/**
 * Read one bounded JSON request body.
 * @param request - incoming HTTP request.
 * @returns the parsed body.
 */
async function readJsonBody(request) {
  const chunks = []
  let bytes = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += buffer.length
    if (bytes > MAX_BODY_BYTES) {
      const error = new Error('request body is too large')
      error.code = 'BODY_TOO_LARGE'
      throw error
    }
    chunks.push(buffer)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/**
 * Write one JSON response.
 * @param response - response to own.
 * @param status - HTTP status.
 * @param body - JSON-serializable body.
 */
function writeJson(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(body))
}

/**
 * Write one plain-text response.
 * @param response - response to own.
 * @param status - HTTP status.
 * @param body - response text.
 */
function writeText(response, status, body) {
  response.writeHead(status)
  response.end(body)
}

/**
 * Report what deleting one Session would remove, without changing anything.
 * @param ctx - owning plugin context.
 * @param settings - resolved row configuration.
 * @param payload - Client request: `{ sessionId }`.
 * @returns the Session's log directory, files, size, descendants and archive state.
 */
async function describeSession(ctx, settings, payload) {
  const id = sessionIdOf(payload)
  const snapshot = await requireSnapshot(ctx, id)
  const { dir, files } = await listSessionFiles(dirname(snapshot.location.path))
  const archived = archivedIds(ctx)
  const childRows = []
  if (settings.deleteSubagents) {
    for (const childId of await descendantIds(ctx, id)) {
      try {
        const childSnapshot = await requireSnapshot(ctx, childId)
        const childDir = dirname(childSnapshot.location.path)
        const childFiles = (await listSessionFiles(childDir)).files
        childRows.push({
          sessionId: childId,
          logDir: childDir,
          files: childFiles.length,
          bytes: childFiles.reduce((total, file) => total + file.bytes, 0),
        })
      } catch {
        // A descendant whose own log is unreadable cannot be offered here.
      }
    }
  }
  return {
    sessionId: id,
    logDir: dir,
    files: files.length,
    bytes: files.reduce((total, file) => total + file.bytes, 0),
    fileNames: files.map(file => file.name),
    archived: archived === undefined ? null : archived.has(id),
    children: childRows,
    requireArchived: settings.requireArchived,
  }
}

/**
 * Delete one Session — and, by default, its subagent descendants — from disk.
 * @param ctx - owning plugin context.
 * @param settings - resolved row configuration.
 * @param payload - Client request: `{ sessionId, deleteChildren? }`.
 * @returns what was removed, plus warnings for best-effort follow-up failures.
 */
async function purgeSession(ctx, settings, payload) {
  const id = sessionIdOf(payload)
  if (settings.requireArchived) {
    const archived = archivedIds(ctx)
    // Without the Workspace registry there is no archive set to consult; the
    // Client entry only exists inside the Workspace sidebar, so an absent
    // registry means this bundle is composed without that surface.
    if (archived === undefined) {
      throw new PurgeRefusal(
        'purge/archive-unavailable',
        'the Workspace registry is not loaded, so the archive set cannot be verified',
      )
    }
    if (!archived.has(id)) {
      throw new PurgeRefusal('session/not-archived', 'only archived Sessions can be deleted; archive it first')
    }
  }
  ensureNotLive(ctx, id)

  const warnings = []
  const targets = [id]
  if (settings.deleteSubagents && payload?.deleteChildren !== false) {
    for (const childId of await descendantIds(ctx, id)) {
      try {
        ensureNotLive(ctx, childId)
        targets.push(childId)
      } catch (reason) {
        warnings.push(`kept live subagent session ${childId}: ${messageOf(reason)}`)
      }
    }
  }

  const deleted = []
  let removedCacheEntries = 0
  for (const target of targets) {
    try {
      const snapshot = await requireSnapshot(ctx, target)
      const { dir, files } = await listSessionFiles(dirname(snapshot.location.path))
      if (files.length === 0) {
        warnings.push(`session ${target} had no log file left to delete`)
        continue
      }
      let bytes = 0
      for (const file of files) {
        await unlink(join(dir, file.name))
        bytes += file.bytes
      }
      // Removes the Session-owned directory only when nothing else lives there.
      await rmdir(dir).catch(() => {})
      if (settings.cleanDerivedCache) {
        try {
          removedCacheEntries += await cleanProjectionCache(snapshot.location.path, target)
        } catch (reason) {
          warnings.push(`projection cache for ${target} was kept: ${messageOf(reason)}`)
        }
      }
      deleted.push({ sessionId: target, logDir: dir, files: files.map(file => file.name), bytes })
    } catch (reason) {
      // The requested Session failing is an error; a subagent failing is a
      // reported leftover the user can act on after the parent is gone.
      if (target === id) {
        throw reason instanceof PurgeRefusal
          ? reason
          : new PurgeRefusal('purge/delete-failed', `cannot delete the log of '${target}' (${messageOf(reason)})`)
      }
      warnings.push(`subagent session ${target} was kept: ${messageOf(reason)}`)
    }
  }

  const bookkeeping = await cleanRegistry(ctx, targets, warnings)
  return {
    deleted,
    bytes: deleted.reduce((total, entry) => total + entry.bytes, 0),
    files: deleted.reduce((total, entry) => total + entry.files.length, 0),
    removedCacheEntries,
    bookkeeping,
    warnings,
  }
}

/**
 * Drop the deleted ids from the Workspace registry's archive set, pin set and
 * Session account so no durable record keeps naming a Session that is gone.
 * @param ctx - owning plugin context.
 * @param ids - deleted Session ids.
 * @param warnings - warning sink for best-effort failures.
 * @returns which accounts changed.
 */
async function cleanRegistry(ctx, ids, warnings) {
  const bookkeeping = { unarchived: 0, unpinned: 0, detached: 0 }
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined) return bookkeeping
  for (const id of ids) {
    try {
      await registry.unarchiveSession(id)
      bookkeeping.unarchived += 1
    } catch (reason) {
      warnings.push(`archive set still names ${id}: ${messageOf(reason)}`)
    }
    try {
      await registry.unpinSession(id)
      bookkeeping.unpinned += 1
    } catch (reason) {
      warnings.push(`pin set still names ${id}: ${messageOf(reason)}`)
    }
    for (const workspace of registry.list()) {
      // `sessionIds` is header-validated; an id this account no longer lists
      // has already been pruned by the registry itself.
      if (!workspace.sessionIds.includes(id)) continue
      try {
        await workspace.detachSession(id)
        bookkeeping.detached += 1
      } catch (reason) {
        warnings.push(`workspace '${workspace.title}' still accounts ${id}: ${messageOf(reason)}`)
      }
    }
  }
  return bookkeeping
}

/**
 * Remove the derived projection-cache row of one deleted Session.
 *
 * The cache lives beside the Session logs under the Harness home, at
 * `<home>/storages/session_projcache/sessions/<id>.json`. The home is derived
 * from the log path the backend just reported and every level of that
 * derivation is checked before a single file is unlinked, so an unexpected
 * layout simply performs no deletion.
 *
 * @param logPath - absolute path of the Session log file that was deleted.
 * @param id - the Session id, already validated as one path segment.
 * @returns 1 when a cache row was removed, otherwise 0.
 */
async function cleanProjectionCache(logPath, id) {
  const sessionsRoot = dirname(dirname(dirname(logPath)))
  if (basename(sessionsRoot) !== 'sessions') return 0
  const cacheDir = join(dirname(sessionsRoot), 'storages', 'session_projcache', 'sessions')
  if (basename(dirname(cacheDir)) !== 'session_projcache') return 0
  const row = join(cacheDir, `${id}.json`)
  if (basename(row) !== `${id}.json`) return 0
  try {
    await unlink(row)
    return 1
  } catch (reason) {
    if (reason?.code === 'ENOENT') return 0
    throw reason
  }
}

/**
 * Read the stored snapshot of one Session, refusing when no log is stored.
 * @param ctx - owning plugin context.
 * @param id - Session id.
 * @returns the persistence snapshot carrying the log location.
 */
async function requireSnapshot(ctx, id) {
  let snapshot
  try {
    snapshot = await ctx.sessionPersistence.stat(id)
  } catch (reason) {
    throw new PurgeRefusal('session/not-found', `no stored Session '${id}' (${messageOf(reason)})`)
  }
  if (snapshot?.location === undefined || typeof snapshot.location.path !== 'string') {
    throw new PurgeRefusal('session/not-materialized', `Session '${id}' has no materialized log file on disk`)
  }
  return snapshot
}

/**
 * List the artifacts inside one Session-owned directory that belong to the
 * Session itself, ignoring anything the backend did not write.
 * @param dir - the Session-owned directory.
 * @returns the directory and its removable files with sizes.
 */
async function listSessionFiles(dir) {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (reason) {
    // A directory that is already gone means this Session was deleted earlier;
    // the caller reports it as nothing left to remove rather than as an error.
    if (reason?.code === 'ENOENT') return { dir, files: [] }
    throw new PurgeRefusal('session/log-missing', `cannot read the log directory '${dir}' (${messageOf(reason)})`)
  }
  const files = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    if (!GENERATION_FILE.test(entry.name) && !LOCK_FILE.test(entry.name)) continue
    let bytes = 0
    try {
      bytes = (await stat(join(dir, entry.name))).size
    } catch {
      // A file that vanished between readdir and stat still gets removed.
    }
    files.push({ name: entry.name, bytes })
  }
  return { dir, files }
}

/**
 * Collect every stored Session whose `parentSession` chain starts at `rootId`.
 * @param ctx - owning plugin context.
 * @param rootId - the Session being deleted.
 * @returns descendant Session ids, nearest first.
 */
async function descendantIds(ctx, rootId) {
  let snapshots
  try {
    snapshots = await ctx.sessionPersistence.list()
  } catch {
    return []
  }
  const childrenOf = new Map()
  for (const snapshot of snapshots) {
    const parent = snapshot?.header?.parentSession
    if (typeof parent !== 'string') continue
    const child = String(snapshot.header.id)
    const bucket = childrenOf.get(parent)
    if (bucket === undefined) childrenOf.set(parent, [child])
    else bucket.push(child)
  }
  const collected = []
  const seen = new Set([rootId])
  const queue = [rootId]
  while (queue.length > 0) {
    const current = queue.shift()
    for (const child of childrenOf.get(current) ?? []) {
      if (seen.has(child)) continue
      seen.add(child)
      collected.push(child)
      queue.push(child)
    }
  }
  return collected
}

/**
 * Refuse a Session that a live Agent already owns.
 * @param ctx - owning plugin context.
 * @param id - Session id.
 */
function ensureNotLive(ctx, id) {
  const agents = ctx.get('agents')
  if (typeof agents?.get !== 'function') return
  if (agents.get(id) !== undefined) {
    throw new PurgeRefusal('session/live', `Session '${id}' is open in a live Agent; close it first`)
  }
}

/**
 * Read the registry-global archive set.
 * @param ctx - owning plugin context.
 * @returns the archive set, or `undefined` when the Workspace registry is absent.
 */
function archivedIds(ctx) {
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined) return undefined
  const ids = registry.archivedSessionIds
  return new Set(Array.isArray(ids) ? ids.map(String) : [])
}

/**
 * Read the requested Session id from a Client payload.
 * @param payload - Client request payload.
 * @returns the id, validated as a single safe path segment.
 */
function sessionIdOf(payload) {
  const id = payload?.sessionId
  if (typeof id !== 'string' || !SESSION_ID_PATTERN.test(id) || id === '.' || id === '..') {
    throw new PurgeRefusal('purge/bad-request', 'a Session id is required')
  }
  return id
}

/**
 * Build one RPC failure result.
 * @param code - stable machine-readable code.
 * @param message - human-readable reason.
 * @returns the result the Client's `rpc.call` resolves with.
 */
function failure(code, message) {
  return { ok: false, error: { code, message, details: {} } }
}

/**
 * Translate a thrown value into an RPC failure, keeping this bundle's codes.
 * @param reason - whatever the handler threw.
 * @returns the failure result.
 */
function failureOf(reason) {
  if (reason instanceof PurgeRefusal) return failure(reason.code, reason.message)
  return failure('purge/internal', messageOf(reason))
}

/**
 * Render one thrown value as a single line of text.
 * @param reason - whatever was thrown.
 * @returns the message, or the string form of the value.
 */
function messageOf(reason) {
  if (reason instanceof Error) return reason.message
  return String(reason)
}
