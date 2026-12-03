/**
 * 批改卷自己的队列：一次跑一份，和试卷解析队列互不阻塞。
 * 上传时把照片复制进 <数据目录>/grading/<paperId>/src-<n>.<后缀>，然后排队；启动时把上次被中断的卷子标成失败，老师点「重试」就能重跑。
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Notification } from 'electron'
import { getDb } from '../db'
import { getMainWindow } from '../window'
import type { JobProgress } from '../types'
import { notifyDataChanged, sendProgress } from '../events'
import { isPathAllowed } from '../allowedPaths'
import { refreshPower, registerBusySource } from '../power'
import { log, shortId } from '../log'
import type { GradeBatchReq, GradeRetryOpts, GradeUploadReq } from '../../shared/grading'
import { summarizeErrors } from './strips'
import { createPendingRemovals } from './pending-remove'
import { GradeCancelled, GradeError, runGradePaper } from './pipeline'
import { clearAnalysis, createPaper, getPaper, getPaperRow, getStudent, gradingDir, removePaper, removeStudent, replaceItems, rmPaperFiles, saveStudent, setPaperStatus } from './store'

const PHOTO_EXT = ['.jpg', '.jpeg', '.png', '.heic', '.webp']
const MAX_PHOTOS = 6
const MAX_PHOTO_BYTES = 60 * 1024 * 1024

const waiting: string[] = []
let current: { id: string; abort: AbortController } | null = null
let running = false

registerBusySource(() => current !== null || waiting.length > 0)

/** 每份在处理的卷子最近一条进度（界面刚打开、还没收到新事件时用它补上） */
const lastProgress = new Map<string, JobProgress>()
export function progressSnapshot(): JobProgress[] { return [...lastProgress.values()] }
function trackProgress(p: JobProgress): void { lastProgress.set(p.paperId, p); sendProgress(p) }

let doneSeq = 0
/** 还没被垃圾桶清掉的系统通知：模块级留着引用，不然对象被回收后点击收不到 */
const liveNotifications = new Set<Notification>()
/** 批完：窗口不在前台时发系统通知（通知只在本机显示，可以写学员名），在前台时只给界面发事件、由界面弹应用内提示 */
function announceDone(paperId: string): void {
  try {
    const p = getPaper(paperId)
    if (!p || (p.status !== 'done' && p.status !== 'review')) return
    if (pendingRemovals.isPending(paperId)) return   // 老师刚点了删除、还在可撤销的几秒里：不弹「批完了」
    const st = getStudent(p.studentId)
    const who = st ? (st.name.trim() || st.code) : ''
    const wrong = p.counts.wrong + p.counts.half
    const title = p.title || '卷子'
    const body = `${who}的《${title}》批完了：错 ${wrong} 题${p.counts.pending ? `，${p.counts.pending} 题拿不准` : ''}`
    const win = getMainWindow()
    const foreground = !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.isFocused()
    let notified = false
    if (!foreground && notifyEnabled() && Notification.isSupported()) {
      const n = new Notification({ title: '批改完成', body, silent: false })
      liveNotifications.add(n)
      const drop = (): void => { liveNotifications.delete(n) }
      n.on('close', drop)
      n.on('failed', drop)
      n.on('click', () => {
        drop()
        const w = getMainWindow()
        if (!w || w.isDestroyed()) return
        if (w.isMinimized()) w.restore()
        w.show(); w.focus()
        w.webContents.send('grading:open', { studentId: p.studentId, paperId })
      })
      n.show()
      notified = true
    }
    getMainWindow()?.webContents.send('grading:done', { seq: ++doneSeq, paperId, studentId: p.studentId, who, title, wrong, pending: p.counts.pending, notified })
  } catch (e) { console.warn(`[grading] 批完提醒失败: ${(e as Error).message}`) }
}

/** 「批完提醒」开关（settings 表 grading_prefs.notify，默认开） */
export function readPrefs(): { notify: boolean; lastTitle: string; lastStudentId: string } {
  try {
    const row = getDb().prepare("SELECT value_json FROM settings WHERE key = 'grading_prefs'").get() as { value_json: string } | undefined
    const v = row ? JSON.parse(row.value_json) : {}
    return { notify: v.notify !== false, lastTitle: typeof v.lastTitle === 'string' ? v.lastTitle : '', lastStudentId: typeof v.lastStudentId === 'string' ? v.lastStudentId : '' }
  } catch { return { notify: true, lastTitle: '', lastStudentId: '' } }
}
export function writePrefs(patch: Partial<{ notify: boolean; lastTitle: string; lastStudentId: string }>): void {
  const next = { ...readPrefs(), ...patch }
  getDb().prepare('INSERT OR REPLACE INTO settings (key, value_json) VALUES (?, ?)').run('grading_prefs', JSON.stringify(next))
}
const notifyEnabled = (): boolean => readPrefs().notify

export function isGradingActive(paperId: string): boolean {
  return current?.id === paperId || waiting.includes(paperId)
}

async function drain(): Promise<void> {
  if (running) return
  running = true
  try {
    while (waiting.length > 0) {
      const id = waiting.shift()!
      if (!getPaperRow(id)) continue
      const abort = new AbortController()
      current = { id, abort }
      notifyDataChanged('grading')
      refreshPower()
      const t0 = Date.now()
      log.info('grading', '开始处理批改卷', { paper: shortId(id) })
      try {
        await runGradePaper(id, { signal: abort.signal, onProgress: trackProgress })
        lastProgress.delete(id)
        announceDone(id)
        log.info('grading', '批改卷处理完成', { paper: shortId(id), ms: Date.now() - t0 })
      } catch (e) {
        if (getPaperRow(id)) {
          if (e instanceof GradeCancelled) setPaperStatus(id, 'failed', '已取消，可以点「重试」重新处理')
          else if (e instanceof GradeError) setPaperStatus(id, 'failed', e.message)
          else setPaperStatus(id, 'failed', `处理时出了问题，可以点「重试」再来一次（${String((e as Error).message ?? e).slice(0, 120)}）`)
        }
        log.warn('grading', '批改卷处理失败', { paper: shortId(id), ms: Date.now() - t0 })
        console.warn(`[grading] 处理失败 ${shortId(id)}: ${(e as Error).message}`)
      }
      lastProgress.delete(id)
      current = null
      notifyDataChanged('grading')
      refreshPower()
    }
  } finally {
    running = false
    current = null
    refreshPower()
  }
}

export function enqueueGrading(paperId: string): void {
  if (isGradingActive(paperId)) return
  lastProgress.delete(paperId)   // 重试时别把上一轮的旧进度补给刚打开的界面
  setPaperStatus(paperId, 'queued', '排队中')
  waiting.push(paperId)
  notifyDataChanged('grading')
  void drain()
}

/** 取消：排队中的直接移出，正在跑的中止。返回有没有找到 */
export function cancelGrading(paperId: string): boolean {
  const i = waiting.indexOf(paperId)
  if (i >= 0) {
    waiting.splice(i, 1)
    // 没跑就被移出队列：状态不能还停在「排队中」，写成失败 + 白话原因，老师可以点重试
    if (getPaperRow(paperId)) setPaperStatus(paperId, 'failed', '已取消，可以点「重试」重新处理')
    notifyDataChanged('grading')
    return true
  }
  if (current?.id === paperId) { current.abort.abort(); return true }
  return false
}

/** 删卷子：先让正在跑的停下，再删库和中间图 */
export function removeGradingPaper(paperId: string): void {
  cancelGrading(paperId)
  removePaper(paperId)
  notifyDataChanged('grading')
}

/** 删除延迟 8 秒（给界面「撤销」留时间）：主进程记着，应用退出前没到点的会立刻删掉 */
export const pendingRemovals = createPendingRemovals({
  remove: id => { if (getPaperRow(id)) removeGradingPaper(id) },
  cancel: id => cancelGrading(id),
  requeue: id => { if (getPaperRow(id) && !isGradingActive(id)) retryGrading(id) },
  onError: e => console.warn(`[grading] 延迟删除失败: ${(e as Error).message}`)
})
export const flushPendingRemovals = (): number => pendingRemovals.flushAll()

/** 重试 / 重新分析：处理中的不能重来 */
export function retryGrading(paperId: string, opts: GradeRetryOpts = {}): void {
  if (!getPaperRow(paperId)) throw new Error('找不到这份卷子')
  if (isGradingActive(paperId)) throw new Error('这份卷子正在处理中')
  // 重新读照片：清掉读出的题（含老师点过的对错）、分析结果和上次每组的读图结果，整份重来
  if (opts.reread) {
    replaceItems(paperId, [])
    clearAnalysis(paperId)
    try { fs.rmSync(path.join(gradingDir(paperId), 'reads'), { recursive: true, force: true }) } catch { /* 没有就算了 */ }
  }
  enqueueGrading(paperId)
}

/** 启动时：上次被强杀 / 崩溃留下的处理中卷子标成失败，可以重试 */
export function recoverInterruptedGrading(): void {
  try {
    const r = getDb().prepare("UPDATE grade_papers SET status = 'failed', status_text = '上次处理被中断，请点「重试」' WHERE status IN ('queued', 'preparing', 'reading', 'analyzing')").run()
    if (r.changes > 0) console.log(`[grading] 已把 ${r.changes} 份中断的批改卷标记为失败`)
  } catch (e) {
    console.warn(`[grading] 恢复中断的批改卷失败: ${(e as Error).message}`)
  }
}

// ───────────────────────── 上传 ─────────────────────────

async function checkPhoto(p: string): Promise<string> {
  if (!path.isAbsolute(p)) throw new Error('照片路径无效')
  const ext = path.extname(p).toLowerCase()
  if (!PHOTO_EXT.includes(ext)) throw new Error(`不支持的照片类型：${ext || '（没有后缀）'}，请用 JPG、PNG 或 HEIC`)
  if (!isPathAllowed(p)) throw new Error('这张照片没有经过授权：请通过选择文件或拖进窗口的方式添加')
  const st = await fsp.stat(p).catch(() => null)
  if (!st || !st.isFile()) throw new Error('照片文件不存在')
  if (st.size > MAX_PHOTO_BYTES) throw new Error('照片太大了（超过 60 MB）')
  return ext
}

/** 一份卷子：复制照片、建记录、排队。返回 paperId */
export async function uploadGradePaper(req: GradeUploadReq): Promise<string> {
  const photos = req.photos ?? []
  if (photos.length < 1) throw new Error('请先选择照片')
  if (photos.length > MAX_PHOTOS) throw new Error(`一份卷子最多 ${MAX_PHOTOS} 张照片`)
  const exts: string[] = []
  for (const p of photos) exts.push(await checkPhoto(p))
  const id = createPaper({ studentId: req.studentId, subject: req.subject, title: req.title, examDate: req.examDate, photoCount: photos.length })
  try {
    const dir = gradingDir(id)
    await fsp.mkdir(dir, { recursive: true })
    for (const [i, p] of photos.entries()) await fsp.copyFile(p, path.join(dir, `src-${i}${exts[i]}`))
  } catch (e) {
    rmPaperFiles(id)
    getDb().prepare('DELETE FROM grade_papers WHERE id = ?').run(id)
    throw new Error(`复制照片失败：${(e as Error).message}`)
  }
  notifyDataChanged('grading', 'students')
  enqueueGrading(id)
  return id
}

/** 批量上传：一次多个学员、多份卷子。newStudentName 有值就当场建学员。某一组失败不影响别的组：返回成功的，失败的原因合在 errors 里 */
export async function uploadGradeBatch(req: GradeBatchReq): Promise<{ paperIds: string[]; errors: string[] }> {
  if (!req.groups?.length) throw new Error('请先添加要上传的卷子')
  const paperIds: string[] = []
  const errors: string[] = []
  for (const [k, g] of req.groups.entries()) {
    let createdStudent: string | null = null
    try {
      let studentId = g.studentId
      if (!studentId) {
        const name = (g.newStudentName ?? '').trim()
        if (!name) throw new Error('没有选学员，也没有填新学员的名字')
        studentId = saveStudent({ name }).id
        createdStudent = studentId
      }
      paperIds.push(await uploadGradePaper({ studentId, photos: g.photos, title: g.title, examDate: g.examDate, subject: req.subject }))
    } catch (e) {
      errors.push(`第 ${k + 1} 份：${(e as Error).message}`)
      // 这次刚建的新学员，上传没成功、名下没有卷子：删掉，免得留下一个空学员
      if (createdStudent) { const st = getStudent(createdStudent); if (st && st.paperCount === 0) removeStudent(createdStudent); notifyDataChanged('students') }
    }
  }
  if (!paperIds.length) throw new Error(summarizeErrors(errors) || '上传失败')
  return { paperIds, errors }
}

/** 给测试用：中间图目录是否存在 */
export const hasWorkDir = (paperId: string): boolean => fs.existsSync(gradingDir(paperId))
