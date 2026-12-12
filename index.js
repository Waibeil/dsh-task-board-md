/**
 * Host half of dsh-task-board-md.
 *
 * - GET /task-board-md/data      → PM/state/TASKS.md 原文
 * - GET /task-board-md/file?path → 工作区内文本文件（产出预览，白名单扩展名 + 大小限制）
 * - GET /task-board-md/sessions  → 任务号 → 出现在哪些会话（按出现次数排序，缓存 2 分钟）
 * - GET /task-board-md/model-status → 主机/备机模型状态（附主机 batch 进度）
 *
 * Read-only; no prompt/tool contributions.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { spawnSync } from 'node:child_process'

export const inject = ['webServer', 'connection']

const WORKSPACE = 'C:\\Users\\Yann\\Documents\\deepseek-harness\\default-workspace'
const TASKS = process.env.TASK_BOARD_TASKS || path.join(WORKSPACE, 'PM', 'state', 'TASKS.md')
const SESSIONS = path.join(os.homedir(), '.dsh', 'sessions')
const PROJCACHE = path.join(os.homedir(), '.dsh', 'storages', 'session_projcache', 'sessions')
const TEXT_EXT = new Set(['.md', '.txt', '.json', '.js', '.mjs', '.cjs', '.yml', '.yaml', '.csv'])
const MAX_FILE = 400 * 1024
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const TASK_ID = /\bT\d{1,3}[a-z]?\b/g
const SCAN_TTL = 120 * 1000

let scanCache = { at: 0, map: null }

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

/**
 * 把散落在四个象限里的「已完成」任务行搬到 `## 已完成` 区。
 * - 只动状态列含「已完成」的行（不含 待审 / 处理中 / 打回）
 * - 写盘前备份 TASKS.md.bak-<时间戳>，失败不改原文件
 * - 幂等：没有可搬的行就返回 moved: 0
 */
function tidyCompleted() {
  const text = fs.readFileSync(TASKS, 'utf8')
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const movable = []
  const kept = []
  let section = ''
  for (const line of lines) {
    const head = line.match(/^##\s+(.+?)\s*$/)
    if (head) { section = head[1]; kept.push(line); continue }
    const isRow = /^\|\s*\*\*T\d/.test(line)
    if (isRow && section && !/已完成|持续项|定时/.test(section)) {
      const cells = line.split('|')
      const state = String(cells[4] || '').trim()
      if (/已完成/.test(state) && !/待审|处理中|打回/.test(state)) { movable.push(line); continue }
    }
    kept.push(line)
  }
  if (!movable.length) return { moved: 0, backup: null }

  // 找「已完成」区；没有就新建在文件末尾
  let start = kept.findIndex((l) => /^##\s/.test(l) && /已完成/.test(l))
  if (start < 0) {
    kept.push('', '## 已完成', '', '| # | 任务标题 | 任务详情 | 状态 |', '|---|---|---|---|')
    start = kept.length - 5
  }
  // 插到该区表头分隔线之后（新的在上）
  let insertAt = start + 1
  for (let i = start + 1; i < kept.length; i++) {
    if (/^##\s/.test(kept[i])) break
    if (/^\|\s*:?-{3,}/.test(kept[i])) { insertAt = i + 1; break }
  }
  kept.splice(insertAt, 0, ...movable)

  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  const backup = TASKS + '.bak-' + stamp
  fs.copyFileSync(TASKS, backup)
  fs.writeFileSync(TASKS, kept.join(eol))
  return { moved: movable.length, backup: path.basename(backup), ids: movable.map((l) => (l.match(/\*\*(T\d+[a-z]?)\*\*/) || [])[1]).filter(Boolean) }
}

function decodeFrames(buf) {
  const starts = []
  let i = 0
  while ((i = buf.indexOf(MAGIC, i)) !== -1) { starts.push(i); i += 4 }
  const parts = []
  for (let k = 0; k < starts.length; k++) {
    const s = starts[k]
    const e = k + 1 < starts.length ? starts[k + 1] : buf.length
    try { parts.push(zlib.zstdDecompressSync(buf.subarray(s, e)).toString('utf8')) } catch { /* skip frame */ }
  }
  return parts.join('')
}

function readWorkspaceFile(rel) {
  const normalized = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '')
  if (!normalized || normalized.includes('..')) throw new Error('invalid path')
  const abs = path.resolve(WORKSPACE, normalized)
  if (abs !== WORKSPACE && !abs.startsWith(WORKSPACE + path.sep)) throw new Error('outside workspace')
  if (!TEXT_EXT.has(path.extname(abs).toLowerCase())) throw new Error('unsupported file type')
  const stat = fs.statSync(abs)
  if (!stat.isFile()) throw new Error('not a file')
  if (stat.size > MAX_FILE) throw new Error('file too large')
  return { path: normalized, content: fs.readFileSync(abs, 'utf8'), mtimeMs: stat.mtimeMs, size: stat.size }
}

function readTitles() {
  const out = []
  let files = []
  try { files = fs.readdirSync(PROJCACHE).filter((n) => n.endsWith('.json')) } catch { return out }
  for (const f of files) {
    try {
      const full = path.join(PROJCACHE, f)
      const j = JSON.parse(fs.readFileSync(full, 'utf8'))
      const title = j && j.record && j.record.rows && j.record.rows.title && j.record.rows.title.val
      if (title) out.push({ id: f.replace(/\.json$/, ''), title: String(title), mtime: fs.statSync(full).mtimeMs })
    } catch { /* skip */ }
  }
  out.sort((a, b) => b.mtime - a.mtime)
  return out
}

function buildSessionMap() {
  const map = new Map() // taskId -> Map(sessionId -> { title, mtime, count })
  let workspaces = []
  try { workspaces = fs.readdirSync(SESSIONS, { withFileTypes: true }).filter((d) => d.isDirectory()) } catch { return {} }

  for (const ws of workspaces) {
    const wsDir = path.join(SESSIONS, ws.name)
    let sessions = []
    try { sessions = fs.readdirSync(wsDir, { withFileTypes: true }).filter((d) => d.isDirectory()) } catch { continue }
    for (const sd of sessions) {
      const dir = path.join(wsDir, sd.name)
      let file = null
      let stat = null
      try {
        file = fs.readdirSync(dir).find((n) => n.endsWith('.jsonl.zstd'))
        if (file) stat = fs.statSync(path.join(dir, file))
      } catch { continue }
      if (!file) continue
      let raw = ''
      try { raw = decodeFrames(fs.readFileSync(path.join(dir, file))) } catch { continue }
      if (!raw) continue

      let title = ''
      let firstUser = ''
      for (const line of raw.split('\n')) {
        if (!line) continue
        let o = null
        try { o = JSON.parse(line) } catch { continue }
        if (o.type === 'session/title' && o.title) title = String(o.title)
        if (o.type === 'user/message' && !firstUser) {
          const blocks = (o.data && o.data.content) || []
          const text = blocks.filter((b) => b && b.type === 'text').map((b) => b.text).join(' ').trim()
          if (text && !text.startsWith('<system-reminder>') && !text.startsWith('Current runtime context')) firstUser = text
        }
      }
      const label = (title || firstUser || sd.name).replace(/\s+/g, ' ').slice(0, 24)

      const counts = new Map()
      for (const m of raw.matchAll(TASK_ID)) counts.set(m[0], (counts.get(m[0]) || 0) + 1)
      for (const [taskId, count] of counts) {
        if (!map.has(taskId)) map.set(taskId, new Map())
        const per = map.get(taskId)
        const prev = per.get(sd.name)
        per.set(sd.name, { id: sd.name, title: label, mtime: stat.mtimeMs, count: (prev ? prev.count : 0) + count, workspace: ws.name })
      }
    }
  }

  const out = {}
  for (const [taskId, per] of map) {
    out[taskId] = [...per.values()].sort((a, b) => b.count - a.count || b.mtime - a.mtime).slice(0, 3)
  }
  return out
}

function sessionMap() {
  const now = Date.now()
  if (scanCache.map && now - scanCache.at < SCAN_TTL) return scanCache.map
  const map = buildSessionMap()
  scanCache = { at: now, map }
  return map
}

// 主机 batch 进度：tmp/host-progress.json（含 next）+ tmp/host-batch-out.jsonl（行数 = 已处理块数），
// host-progress 的 mtime 当 lastRunAt。文件缺失 / 解析失败一律 {ran:false}，不抛错。
function readHostBatch() {
  try {
    const progressFile = path.join(WORKSPACE, 'tmp', 'host-progress.json')
    const outFile = path.join(WORKSPACE, 'tmp', 'host-batch-out.jsonl')
    const progress = JSON.parse(fs.readFileSync(progressFile, 'utf8'))
    const stat = fs.statSync(progressFile)
    const lines = fs.readFileSync(outFile, 'utf8').split(/\r?\n/).filter((line) => line.trim())
    const next = progress && typeof progress.next === 'number' ? progress.next : null
    return { ran: true, processed: lines.length, next, lastRunAt: new Date(stat.mtime).toISOString() }
  } catch {
    return { ran: false, processed: 0, next: null, lastRunAt: null }
  }
}

let modelStatusCache = { at: 0, value: null }
function readModelStatus() {
  const now = Date.now()
  const hostBatch = readHostBatch()
  const attach = (value) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) return Object.assign({}, value, { hostBatch })
    return { hostBatch }
  }
  if (modelStatusCache.value && now - modelStatusCache.at < 5000) return attach(modelStatusCache.value)
  try {
    const r = spawnSync(process.execPath, [path.join(WORKSPACE, 'tools', 'spare-model-status.mjs')], { cwd: WORKSPACE, encoding: 'utf8', timeout: 8000 })
    const value = JSON.parse(String(r.stdout || '').trim().split('\n').pop() || '{}')
    modelStatusCache = { at: now, value }
    return attach(value)
  } catch {
    return attach({ ts: new Date().toISOString(), host: { alive: false, busy: false }, spare: { alive: false, busy: false, queueMinutes: 0, running: [] }, error: 'probe-failed' })
  }
}

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/task-board-md',
    handler: async (req, res) => {
      try {
        try {
          if (ctx.connection && typeof ctx.connection.requestRejection === 'function') {
            const rejection = ctx.connection.requestRejection(req)
            if (rejection) { send(res, 403, { ok: false, error: { code: 'forbidden' } }); return }
          }
        } catch { /* best-effort */ }

        const url = new URL(req.url || '/', 'http://localhost')
        if (url.pathname === '/task-board-md/data') {
          const stat = fs.statSync(TASKS)
          send(res, 200, { ok: true, value: { content: fs.readFileSync(TASKS, 'utf8'), mtimeMs: stat.mtimeMs, size: stat.size } })
          return
        }
        if (url.pathname === '/task-board-md/file') {
          send(res, 200, { ok: true, value: readWorkspaceFile(url.searchParams.get('path')) })
          return
        }
        if (url.pathname === '/task-board-md/model-status') {
          send(res, 200, { ok: true, value: readModelStatus() })
          return
        }
        if (url.pathname === '/task-board-md/sessions') {
          const wantScan = url.searchParams.get('scan') === '1'
          if (!wantScan) { send(res, 200, { ok: true, value: { titles: readTitles() } }); return }
          send(res, 200, { ok: true, value: { titles: readTitles(), byTask: sessionMap() } })
          return
        }
        if (url.pathname === '/task-board-md/tidy' && req.method === 'POST') {
          send(res, 200, { ok: true, value: tidyCompleted() })
          return
        }
        send(res, 404, { ok: false, error: { code: 'not-found' } })
      } catch (error) {
        send(res, 500, { ok: false, error: { code: 'read-failed', message: String((error && error.message) || error) } })
      }
    },
  }))
}

export { tidyCompleted }
