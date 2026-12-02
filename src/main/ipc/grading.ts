/**
 * 1.7 批改卷分析的 IPC（设计稿第五节）。真名只在显示和导出到本机时出现，发给 AI 的内容只用学员代号。
 */
import { ipcMain, dialog } from 'electron'
import path from 'node:path'
import { z } from 'zod'
import { getDb } from '../db'
import { notifyDataChanged } from '../events'
import { isPathAllowed } from '../allowedPaths'
import { getMainWindow } from '../window'
import { isValidYmd } from '../../shared/grading'
import type { CourseHit, GradeItem, GradeResult, GradeReviewResult, OverviewResult } from '../../shared/grading'
import {
  getItem, getPaper, getResult, getStudent, kpInfoMap, kpRowsAll, kpRowsOfStudent, listPapers, listStudents, removeStudent, saveStudent, setHumanVerdict, updatePaperFields
} from '../grading/store'
import { cancelGrading, isGradingActive, removeGradingPaper, retryGrading, uploadGradeBatch, uploadGradePaper } from '../grading/queue'
import { cropItem, finishStatus, pageFile, readNameHint, refreshPaperTexts } from '../grading/pipeline'
import { computeKpStates, computeOverview } from '../grading/kp-state'
import { courseHitsFor } from '../grading/course-hit'
import { exportParentDocx, exportParentPng, exportRenewalDocx } from '../grading/export'

const Id = z.string().min(1).max(64)
const Verdict = z.enum(['right', 'wrong', 'half', 'unknown'])
const Date10 = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isValidYmd, '日期不存在')

const StudentSchema = z.object({
  id: Id.optional(), code: z.string().max(30).optional(), name: z.string().max(40).optional(),
  grade: z.number().int().min(1).max(12).nullable().optional(), school: z.string().max(60).optional(), note: z.string().max(500).optional()
})
const UploadSchema = z.object({
  studentId: Id, photos: z.array(z.string().min(1).max(4096)).min(1).max(6),
  title: z.string().max(80).optional(), examDate: Date10.optional(), subject: z.string().max(20).optional()
})
const BatchSchema = z.object({
  groups: z.array(z.object({
    studentId: Id.optional(), newStudentName: z.string().max(40).optional(), photos: z.array(z.string().min(1).max(4096)).min(1).max(6),
    title: z.string().max(80).optional(), examDate: Date10.optional()
  })).min(1).max(100),
  subject: z.string().max(20).optional()
})
const ReviewSchema = z.array(z.object({ itemId: z.number().int().positive(), verdict: Verdict })).min(1).max(500)
const PatchSchema = z.object({
  title: z.string().max(80).optional(), examDate: Date10.optional(), grade: z.number().int().min(1).max(12).nullable().optional(),
  semester: z.enum(['上', '下']).nullable().optional(), scoreWritten: z.string().max(20).nullable().optional(), fullScore: z.number().min(0).max(1000).nullable().optional()
})
const OverviewSchema = z.object({ studentIds: z.array(Id).max(500).optional(), from: Date10.optional(), to: Date10.optional() })

const ymd = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const addDays = (s: string, n: number): string => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return ymd(d) }
const daysBetween = (a: string, b: string): number => Math.round((new Date(`${b}T12:00:00`).getTime() - new Date(`${a}T12:00:00`).getTime()) / 86_400_000)
const safeName = (s: string): string => s.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40)

/** 学情总览：默认最近 90 天，和前 90 天比；取数时把「前一段」的行也带上，由 computeOverview 按范围长度分开算 */
export function buildOverview(req: { studentIds?: string[]; from?: string; to?: string }): OverviewResult {
  const to = req.to ?? ymd(new Date())
  const from = req.from ?? addDays(to, -90)
  if (from > to) throw new Error('开始日期不能晚于结束日期')
  const span = Math.max(1, daysBetween(from, to) + 1)
  const rows = kpRowsAll(req.studentIds, addDays(from, -span), to)
  const db = getDb()
  const subjects = (db.prepare('SELECT DISTINCT subject FROM grade_papers').all() as any[]).map(r => String(r.subject))
  // 知识点 → 机构课程：按卷子出现过的学科依次查，先查到的为准
  const courses = (kps: string[]): Map<string, CourseHit[]> => {
    const out = new Map<string, CourseHit[]>()
    for (const subject of subjects.length ? subjects : ['english']) {
      try { for (const [kp, hits] of courseHitsFor(db, kps, subject)) if (hits.length && !out.has(kp)) out.set(kp, hits) } catch (e) { console.warn(`[grading] 总览对应课程失败: ${(e as Error).message}`) }
    }
    return out
  }
  return computeOverview(rows, kpInfoMap(), { from, to }, courses)
}

async function pickSave(title: string, defaultName: string, ext: 'docx' | 'png'): Promise<string | null> {
  const win = getMainWindow()
  const opts: Electron.SaveDialogOptions = { title, defaultPath: defaultName, filters: [{ name: ext === 'docx' ? 'Word 文档' : 'PNG 图片', extensions: [ext] }] }
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
  if (r.canceled || !r.filePath) return null
  return r.filePath.toLowerCase().endsWith(`.${ext}`) ? r.filePath : `${r.filePath}.${ext}`
}

export function registerGradingIpc(): void {
  ipcMain.handle('grading:students', async () => listStudents())

  ipcMain.handle('grading:studentSave', async (_e, raw: unknown) => {
    const s = saveStudent(StudentSchema.parse(raw))
    notifyDataChanged('students')
    return s
  })

  ipcMain.handle('grading:studentRemove', async (_e, rawId: unknown) => {
    const id = Id.parse(rawId)
    for (const p of listPapers(id)) cancelGrading(p.id)
    removeStudent(id)
    notifyDataChanged('students', 'grading')
    return true
  })

  ipcMain.handle('grading:upload', async (_e, raw: unknown) => {
    const paperId = await uploadGradePaper(UploadSchema.parse(raw))
    return { paperId }
  })

  ipcMain.handle('grading:uploadBatch', async (_e, raw: unknown) => uploadGradeBatch(BatchSchema.parse(raw)))

  ipcMain.handle('grading:nameHint', async (_e, rawPath: unknown) => {
    const p = z.string().min(1).max(4096).parse(rawPath)
    if (!path.isAbsolute(p) || !isPathAllowed(p)) return { nameHint: '' }
    return { nameHint: await readNameHint(p) }
  })

  ipcMain.handle('grading:papers', async (_e, rawStudentId?: unknown) => listPapers(rawStudentId == null ? undefined : Id.parse(rawStudentId)))

  ipcMain.handle('grading:result', async (_e, rawId: unknown): Promise<GradeResult> => getResult(Id.parse(rawId)))

  /** 老师点完「看一眼」：定下对错，重算统计，只重写总结 / 话术 / 薄弱知识点，不重新读图 */
  ipcMain.handle('grading:review', async (_e, raw: unknown): Promise<GradeReviewResult> => {
    const reqs = ReviewSchema.parse(raw)
    const paperIds = new Set<string>()
    for (const r of reqs) {
      const it = getItem(r.itemId)
      if (!it) throw new Error('有一道题找不到了，请刷新后再试')
      if (isGradingActive(it.paperId)) throw new Error('这份卷子还在处理中，处理完再看一眼')
      const p = getPaper(it.paperId)
      if (!p || (p.status !== 'review' && p.status !== 'done')) throw new Error('这份卷子还没处理完（或处理失败了），现在不能看一眼')
      paperIds.add(it.paperId)
    }
    for (const r of reqs) setHumanVerdict(r.itemId, r.verdict)
    notifyDataChanged('grading')
    let textsUpdated = true
    for (const pid of paperIds) {
      try { await refreshPaperTexts(pid, new AbortController().signal) } catch (e) {
        // 文字没重写成功不影响老师点的结果：对错已经保存，状态照常更新，界面提示「话术没来得及更新」
        textsUpdated = false
        console.warn(`[grading] 重写总结失败: ${(e as Error).message}`)
        finishStatus(pid)
      }
    }
    notifyDataChanged('grading')
    return { ...getResult([...paperIds][0]), textsUpdated }
  })

  ipcMain.handle('grading:paperUpdate', async (_e, rawId: unknown, rawPatch: unknown) => {
    const id = Id.parse(rawId)
    if (!getPaper(id)) throw new Error('找不到这份卷子')
    updatePaperFields(id, PatchSchema.parse(rawPatch))
    notifyDataChanged('grading')
    return getPaper(id)
  })

  ipcMain.handle('grading:paperRemove', async (_e, rawId: unknown) => {
    removeGradingPaper(Id.parse(rawId))
    return true
  })

  ipcMain.handle('grading:retry', async (_e, rawId: unknown, rawOpts?: unknown) => {
    const opts = z.object({ reread: z.boolean().optional() }).parse(rawOpts ?? {})
    retryGrading(Id.parse(rawId), opts)
    return true
  })

  ipcMain.handle('grading:kpStates', async (_e, rawId: unknown) => {
    const id = Id.parse(rawId)
    if (!getStudent(id)) throw new Error('找不到这个学员')
    return computeKpStates(kpRowsOfStudent(id), kpInfoMap())
  })

  ipcMain.handle('grading:pageImage', async (_e, rawId: unknown, rawPhoto: unknown, rawPage: unknown) => {
    const id = Id.parse(rawId), photo = z.number().int().min(0).max(5).parse(rawPhoto), page = z.number().int().min(0).max(1).parse(rawPage)
    const f = pageFile(id, photo, page)
    if (!f) return null
    return `ewb://grading/${id}/page-${photo}-${page}.png`
  })

  ipcMain.handle('grading:crop', async (_e, rawId: unknown) => {
    const it = getItem(z.number().int().positive().parse(rawId))
    return it ? cropItem(it) : null
  })

  ipcMain.handle('grading:exportParent', async (_e, rawId: unknown, rawFormat: unknown) => {
    const id = Id.parse(rawId)
    const format = z.enum(['docx', 'png']).parse(rawFormat)
    const r = getResult(id)
    const who = safeName(r.student.name || r.student.code)
    const file = await pickSave('导出家长版', `${who}-家长版-${r.paper.examDate}.${format}`, format)
    if (!file) return { saved: false }
    if (format === 'docx') await exportParentDocx(r, file)
    else await exportParentPng(r, file)
    return { saved: true, path: file }
  })

  ipcMain.handle('grading:renewalReport', async (_e, rawId: unknown) => {
    const id = Id.parse(rawId)
    const student = getStudent(id)
    if (!student) throw new Error('找不到这个学员')
    const done = listPapers(id).filter(p => p.status === 'done' || p.status === 'review').sort((a, b) => a.examDate.localeCompare(b.examDate))
    if (!done.length) throw new Error('这个学员还没有处理完的卷子')
    const file = await pickSave('导出续报报告', `${safeName(student.name || student.code)}-续报报告.docx`, 'docx')
    if (!file) return { saved: false }
    await exportRenewalDocx(student, done.map(p => getResult(p.id)), computeKpStates(kpRowsOfStudent(id), kpInfoMap()), file)
    return { saved: true, path: file }
  })

  ipcMain.handle('grading:overview', async (_e, raw?: unknown) => buildOverview(OverviewSchema.parse(raw ?? {})))
}
